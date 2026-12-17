// What the UI knows about connection types. Everything type-specific should come from the plugin (GET /api/kinds).
import { t } from '../../i18n/index.js';
import { icon } from './icons.js';
import { state } from './state.js';

/** The glyph of a connection type: its plugin's icon, else the monogram text. */
export const kindMark = (kind) => { const k = kindOf(kind); return k?.icon ? icon(k.icon) : (k?.monogram || String(kind).slice(0, 3).toUpperCase()); };

export const kindOf = (k) => state.kinds.find((x) => x.kind === k);
const orderOf = (x) => x.order ?? kindOf(x.kind)?.order ?? 1000;
/** Sort connection types, or connections, in the order their plugins ask for; then by name. */
export const byKind = (a, b) => orderOf(a) - orderOf(b) || String(a.name ?? a.label ?? '').localeCompare(String(b.name ?? b.label ?? ''));
// Translated texts for built-in types; others use what their plugin says.
const SHORT = { workspace: 'kind.agents' };
const DESC = { uu: 'kind.desc.uu', rustdesk: 'kind.desc.rustdesk', rdp: 'kind.desc.rdp', vnc: 'kind.desc.vnc', ssh: 'kind.desc.ssh' };
export const kindShort = (k) => (SHORT[k.kind] ? t(SHORT[k.kind]) : k.shortLabel || k.label);
export const kindDesc = (k) => (DESC[k.kind] ? t(DESC[k.kind]) : k.description || '');

export function platformOf(u, d) {
  const p = String(d.platform || '').toLowerCase();
  if (u.kind === 'ssh') return ['ssh', 'terminal', 'SSH'];
  if (u.kind === 'workspace') return ['ssh', 'agent', t('dev.onServer')];
  if (u.kind === 'rustdesk') return ['rustdesk', 'devices', 'RustDesk'];
  if (p.includes('mac')) return ['mac', 'laptop', 'macOS'];
  if (p.includes('win') || u.kind === 'rdp') return ['windows', 'win', u.kind === 'rdp' ? 'RDP' : 'Windows'];
  if (p.includes('linux')) return ['linux', 'server', 'Linux'];
  return ['', 'monitor', d.platform || kindOf(u.kind)?.label || u.kind];
}
