// UU Remote terminal tool (a shell on the UU host, no desktop). Port of VallierDev/uu-remote-linux
// src/viewer/tools/{terminal,mod,cli}.rs (GPL-3.0). The TERM protocol runs directly between the browser
// and the host:
//   CONTROL_DATA_CHANNEL  echo handshake, check_env RPC (Message 21 RpcRequest case 28)
//   BINARY_DATA_CHANNEL   TERM frames (terminal/frames.js)
// Terminal bytes and the host password are never sent to the gateway or logged.
import { loadT } from './i18n.js';
import { echoMatches, echoRequest, echoRequestSeq, echoResponse } from './lib/wire.js';
import { openSession } from './lib/session.js';
import {
  binaryString, checkEnvRequest, closeFrame, isTermFrame, openFrame, parseCheckEnvResponse, parseExit, parseOpenResp, parseReply, resizeFrame, stdinFrames, TERM, TermDecoder, unlockFrame,
} from './terminal/frames.js';
import { askPassword } from './terminal/password-prompt.js';

const TOOL_TIMEOUT_MS = 30000; // tools/mod.rs TIMEOUT and tool_command "Tool connection timed out"
const CHECK_ENV_MS = 3000; // terminal.rs check_env: no answer = not implemented (official Windows host)
const HIGH_WATER = 1024 * 1024; // tools/mod.rs Rtc::send waits while buffered_amount > 1 MiB
const MAX_UNLOCK_ATTEMPTS = 3;

export async function mount(container, { device, wsUrl, publicMode = true, onStatus, onClose, createTerminal } = {}) {
  const tr = await loadT();
  const status = (t) => { try { onStatus && onStatus(t); } catch { /* ignore */ } };
  let disposed = false; let closed = false;
  let link = null; let control = null; let binary = null;
  let term = null; let session = null; let live = false; let opening = false;
  let echoed = false; let rpcId = 10; let unlockAttempts = 0; let unlockMessage = '';
  let readyTimer = null; let resizeTimer = null; let prompt = null;
  const decoder = new TermDecoder();
  const waiters = new Map(); // key -> {resolve, reject, timer}
  const sendQueue = [];
  const name = device && device.name ? device.name : tr('uu.device');

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    cleanup();
    if (!disposed && onClose) { try { onClose(reason); } catch { /* ignore */ } }
  };

  // ---- data channel I/O ----
  const flush = () => {
    while (binary && binary.readyState === 'open' && sendQueue.length && binary.bufferedAmount < HIGH_WATER) {
      const b = sendQueue.shift();
      try { binary.send(b); } catch { finish(tr('uu.sendFailed')); return; }
      if (b.wipe) b.fill(0);
    }
  };
  const sendTerm = (frame, wipe = false) => {
    if (!binary || binary.readyState !== 'open') return false;
    if (wipe) frame.wipe = true;
    sendQueue.push(frame); flush(); return true;
  };
  const sendControl = (arr) => { if (control && control.readyState === 'open') control.send(Uint8Array.from(arr)); };
  const wait = (key, ms) => new Promise((resolve, reject) => {
    if (waiters.has(key)) { reject(new Error('Terminal request already pending')); return; }
    const timer = setTimeout(() => { waiters.delete(key); reject(new Error('timeout')); }, ms);
    waiters.set(key, { resolve: (v) => { clearTimeout(timer); waiters.delete(key); resolve(v); }, reject, timer });
  });
  const settle = (key, v) => { const w = waiters.get(key); if (w) w.resolve(v); };

  function onBinaryMessage(data) {
    // tools/terminal.rs: RPC answers may arrive on BINARY next to TERM frames from the official Mac host.
    if (decoder.pending === 0 && !isTermFrame(data)) { onRpc(data); return; }
    let frames;
    try { frames = decoder.push(data); } catch (e) { finish(e.message === 'Invalid TERM header' ? tr('uu.invalidData') : e.message); return; }
    for (const f of frames) {
      switch (f.kind) {
        case TERM.STDOUT: if (live && f.session === session && term) term.write(f.payload); break;
        case TERM.EXIT:
          if (live && f.session === session) { const code = parseExit(f.payload); finish(code === 0 ? tr('uu.shellExited') : tr('uu.shellExitedCode', { code })); return; }
          break;
        case TERM.ERROR:
          if (waiters.has('unlock')) settle('unlock', f); // e.g. a host without UNLOCK_REQ: "unsupported frame"
          else if (opening && !live) settle('open', { kind: 'error', frame: f });
          else if (live && f.session === session) { finish(tr('uu.sessionFailed')); return; }
          break;
        case TERM.OPEN_RESP: settle('open', { kind: 'resp', frame: f }); break;
        case TERM.UNLOCK_RESP: settle('unlock', f); break;
        default: break; // LIST_RESP/KILL_RESP unused: one session per tab
      }
    }
  }
  function onRpc(data) {
    const r = parseCheckEnvResponse(data);
    if (r) settle(`rpc:${r.id}`, r);
  }

  // ---- terminal protocol (cli.rs terminal) ----
  async function checkEnv() {
    const id = rpcId++;
    const p = wait(`rpc:${id}`, CHECK_ENV_MS);
    sendControl(checkEnvRequest(id));
    let r;
    try { r = await p; } catch { return; } // no answer = not implemented; OPEN reports availability
    if (r.code !== 0n) throw new Error(tr('uu.notAvailable'));
  }

  async function openShell() {
    opening = true;
    for (;;) {
      if (closed) return;
      status(tr('uu.opening', { name }));
      const p = wait('open', TOOL_TIMEOUT_MS);
      sendTerm(openFrame(term ? term.cols : 80, term ? term.rows : 24, 0));
      let r;
      try { r = await p; } catch { throw new Error(tr('uu.openTimeout')); }
      if (closed) return;
      if (r.kind === 'resp') {
        const o = parseOpenResp(r.frame);
        if (o.ok) { session = o.session; break; }
        if (!(await unlock(o.message))) throw new Error(o.message ? tr('uu.openRejectedMsg', { msg: o.message }) : tr('uu.openRejected'));
      } else {
        const e = parseReply(r.frame.payload);
        if (!(await unlock(e.message))) throw new Error(e.message ? tr('uu.termErrorMsg', { msg: e.message }) : tr('uu.openFailed'));
      }
    }
    opening = false; live = true;
    status('');
    if (term) { term.setStatus(''); term.fit(); sendTerm(resizeFrame(session, term.cols, term.rows)); term.focus(); }
  }

  /** Host password: asked per session, sent once on BINARY as UNLOCK_REQ, never kept. */
  async function unlock(hostMessage) {
    if (unlockAttempts >= MAX_UNLOCK_ATTEMPTS || closed) return false;
    unlockAttempts++;
    status('');
    const note = unlockAttempts > 1 && unlockMessage ? unlockMessage : hostMessage ? tr('uu.hostAsked', { msg: hostMessage }) : tr('uu.needsPassword');
    prompt = askPassword(root, { tr, name, note, publicMode });
    const password = await prompt.answer;
    prompt = null;
    if (password == null || closed) return false;
    const p = wait('unlock', TOOL_TIMEOUT_MS);
    const frame = unlockFrame(0, password);
    sendTerm(frame, true);
    let f;
    try { f = await p; } catch { return false; }
    const r = parseReply(f.payload);
    if (r.code !== 0) { unlockMessage = r.message || tr('uu.pwRejected'); return unlockAttempts < MAX_UNLOCK_ATTEMPTS; }
    unlockMessage = '';
    return true;
  }

  // ---- connection (rtc.rs: tool peers carry data channels only) ----
  function onPeer(peer) {
    const { pc } = peer;
    const channels = peer.openChannels();
    control = channels[0];
    binary = channels.find((c) => c.label === 'BINARY_DATA_CHANNEL') || channels[4];
    const maybeReady = () => {
      if (!echoed || !binary || binary.readyState !== 'open' || live || opening) return;
      clearTimeout(readyTimer);
      checkEnv().then(openShell).catch((e) => finish(e && e.message ? e.message : tr('uu.termFailed')));
    };
    control.onopen = () => sendControl(echoRequest(1));
    control.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const data = new Uint8Array(ev.data);
      if (!echoed && echoMatches(data, 1)) { echoed = true; maybeReady(); return; }
      const req = echoRequestSeq(data);
      if (req != null) { sendControl(echoResponse(1000000n + req, req)); return; }
      onRpc(data);
    };
    control.onclose = () => { if (live || opening) finish(tr('uu.lost')); };
    binary.bufferedAmountLowThreshold = HIGH_WATER / 2;
    binary.onbufferedamountlow = flush;
    binary.onopen = maybeReady;
    binary.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) onBinaryMessage(new Uint8Array(ev.data)); };
    binary.onclose = () => { if (live || opening) finish(tr('uu.lost')); };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected' && !live && !opening) status(tr('uu.waitingHost'));
      if (s === 'failed') finish(tr('uu.iceFailed'));
      if (s === 'disconnected' && live && term) term.setStatus(tr('uu.interrupted'));
      if (s === 'connected' && live && term) term.setStatus('');
    };
    readyTimer = setTimeout(() => { if (!live && !opening) finish(tr('uu.toolTimeout')); }, TOOL_TIMEOUT_MS);
  }

  // ---- UI ----
  const root = document.createElement('div');
  root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;';
  container.append(root);
  status(tr('uu.connecting', { name }));
  try {
    const create = createTerminal || (await import('/sdk/term.js')).createTerminal;
    term = await create(root, {
      publicMode: !!publicMode,
      title: tr('uu.termTitle', { name }),
      onData: (str) => { if (live) for (const f of stdinFrames(session, str)) sendTerm(f); },
      onBinary: (str) => { if (live) for (const f of stdinFrames(session, binaryString(str))) sendTerm(f); },
      onResize: (cols, rows) => {
        if (!live) return;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { if (live) sendTerm(resizeFrame(session, cols, rows)); }, 80);
      },
    });
  } catch {
    root.remove();
    closed = true;
    if (onClose) onClose(tr('uu.termLoadFailed'));
    return { dispose() {}, focus() {} };
  }
  if (disposed) { term.dispose(); return { dispose() {}, focus() {} }; }

  link = openSession(`${wsUrl}${wsUrl.includes('?') ? '&' : '?'}mode=terminal`, { tr, started: () => live || opening, shown: () => live, onStatus: status, onFail: finish, onPeer });

  function cleanup() {
    clearTimeout(readyTimer); clearTimeout(resizeTimer);
    if (prompt) prompt.cancel();
    for (const [, w] of waiters) { clearTimeout(w.timer); w.reject(new Error('closed')); }
    waiters.clear();
    if (session != null && live && binary && binary.readyState === 'open') { try { binary.send(closeFrame(session)); } catch { /* ignore */ } }
    live = false; opening = false;
    for (const b of sendQueue.splice(0)) if (b.wipe) b.fill(0);
    link?.close();
    control = null; binary = null;
  }

  return {
    tools: term.tools,
    focus() { if (term) term.focus(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (!closed) { closed = true; cleanup(); }
      if (term) { try { term.dispose(); } catch { /* ignore */ } term = null; }
      root.remove();
    },
  };
}
