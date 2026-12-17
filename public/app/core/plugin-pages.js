// Pages that plugins add to the sidebar.
import { lang, t } from '../../i18n/index.js';
import { api } from './api.js';
import { $, h } from './dom.js';
import { icon } from './icons.js';
import { md } from './markdown.js';
import { go, syncUrl } from './router.js';
import { openSession } from '../session/session.js';
import { state } from './state.js';
import { copy, dialog, pressable, toast } from './ui.js';

// Plugins add pages with webdesk.page(): a sidebar entry, a top-level address (/<path>/<rest>) and a
// browser module whose mount(container, sdk, { rest, navigate }) draws it. The sdk is the app's own
// toolkit, so pages look and behave like the built-in ones.
export const pageLabel = (pg) => pg.labels?.[lang()] || pg.labels?.[lang().split('-')[0]] || pg.label;
export const pageOf = (view) => (view.startsWith('pg:') ? state.pages.find((x) => x.path === view.slice(3)) : null);
let pageHandle = null;
const pageSdk = () => ({ h, icon, md, t, api, toast, lang, pressable, copy, dialog, me: state.me, go, openSession });
export async function mountPage() {
  const pg = pageOf(state.view), el = $('#plugpage');
  if (!pg || !el) return;
  if (pageHandle && pageHandle.path === pg.path && pageHandle.el === el) { pageHandle.h.update?.(state.pageRest || ''); return; }
  try { pageHandle?.h.dispose?.(); } catch {}
  pageHandle = null;
  try {
    const mod = await import(pg.module);
    if (state.view !== 'pg:' + pg.path || !el.isConnected) return;
    el.replaceChildren();
    const navigate = (rest) => { state.pageRest = rest || ''; syncUrl(); pageHandle?.h.update?.(state.pageRest); };
    pageHandle = { path: pg.path, el, h: await mod.mount(el, pageSdk(), { rest: state.pageRest || '', navigate }) || {} };
  } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, t('pg.failed', { msg: e.message }))); }
}
export function unmountPage() { try { pageHandle?.h.dispose?.(); } catch {} pageHandle = null; }
