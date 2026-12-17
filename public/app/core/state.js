// The one shared state object. It lives in memory and dies with the tab.

export const state = { pages: [], folder: null, org: { folders: [], place: {}, memos: {} }, thumbs: {}, me: null, kinds: [], upstreams: [], devices: new Map(), sessions: new Map(), view: 'devices', filter: 'all', query: '', methods: { google: false } };
export const activeSession = () => state.sessions.get(state.view);
