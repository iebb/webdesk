// Connection path choice: Direct or Via server.
import { t } from '../../i18n/index.js';
import { kindOf } from '../core/kinds.js';
import { state } from '../core/state.js';

// ---- connection path: 'direct' (browser <-> device) or 'server' (through this webdesk server) ----
// Offered by connection types that can do both. Remembered per device in this browser, since the best
// path depends on the network you're on; on a shared computer only until the tab closes.
const pathStore = () => (state.me?.publicMode ? sessionStorage : localStorage);
const pathKey = (u, d) => `wd.path.${u.id}:${d.id}`;
export function pathOf(u, d) {
  const p = kindOf(u.kind)?.paths; if (!p) return null;
  let v; try { v = pathStore().getItem(pathKey(u, d)); } catch {}
  return v === 'direct' || v === 'server' ? v : p.default;
}
export function setPath(u, d, v) { try { pathStore().setItem(pathKey(u, d), v); } catch {} }
export const pathLabel = (v) => t(v === 'server' ? 'path.server' : 'path.direct');
