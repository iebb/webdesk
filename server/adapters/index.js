// Adapter registry. Each module default-exports one adapter or an array of them.
// A missing or broken adapter is logged and skipped, so one protocol cannot take the gateway down.
const MODULES = ['./guac.js', './rustdesk.js', './uu/index.js'];

export const adapters = new Map();
for (const m of MODULES) {
  try {
    const mod = (await import(m)).default;
    for (const a of [].concat(mod)) {
      if (!a?.kind || !Array.isArray(a.fields) || typeof a.listDevices !== 'function') throw new Error(`invalid adapter in ${m}`);
      adapters.set(a.kind, a);
    }
  } catch (e) {
    console.warn(`[adapters] skipped ${m}: ${e.message}`);
  }
}

export function publicKinds() {
  return [...adapters.values()].map((a) => ({
    kind: a.kind, label: a.label, viewer: a.viewer,
    hasLogin: !!a.login,
    fields: a.fields.map(({ key, label, type, secret, required, default: def }) => ({ key, label, type, secret: !!secret, required: !!required, default: def })),
  }));
}
