// Chat tools that are not in the MCP registry: acting in the user's tab, memos and folders.
import crypto from 'node:crypto';
import { Users } from '../core/store.js';

export const UI_TOOLS = [
  { name: 'open_session', description: 'Open a session to a resource in the user\'s browser tab (desktop, terminal, editor, files, ... as offered by list_devices). Use when the user wants to see or use a machine themselves.',
    input_schema: { type: 'object', properties: { connection: { type: 'string', description: 'Connection id' }, device: { type: 'string', description: 'Device id from list_devices' }, action: { type: 'string', description: 'desktop | terminal | editor | files | agent | …' } }, required: ['connection', 'device'] } },
  { name: 'show_view', description: 'Switch the user\'s tab to a page: resources, connections, activity (recordings of agent runs and sessions), security or admin.',
    input_schema: { type: 'object', properties: { view: { type: 'string', enum: ['devices', 'connections', 'activity', 'security', 'admin'] } }, required: ['view'] } },
];
export const ORG_TOOLS = [
  { name: 'set_memo', description: 'Set or clear the user\'s private memo on a connection or on one device ("<connectionId>:<deviceId>"). Memos on connections are shown to agents as instructions.',
    input_schema: { type: 'object', properties: { key: { type: 'string' }, memo: { type: 'string', description: 'Empty to clear' } }, required: ['key', 'memo'] } },
  { name: 'create_folder', description: 'Create a folder in the user\'s resource tree. Returns its id.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, parent: { type: 'string', description: 'Parent folder id (optional)' } }, required: ['name'] } },
  { name: 'move_resource', description: 'Put a device ("<connectionId>:<deviceId>") into a folder, or back to the type groups with folder = "".',
    input_schema: { type: 'object', properties: { key: { type: 'string' }, folder: { type: 'string' } }, required: ['key', 'folder'] } },
  { name: 'list_folders', description: 'List the user\'s folders and where devices are placed.', input_schema: { type: 'object', properties: {} } },
];
export function orgTool(user, name, a) {
  const rec = Users.get(user); const org = rec?.organizer || { folders: [], place: {}, memos: {} };
  const save = () => Users.update(user, (r) => { r.organizer = org; });
  if (name === 'list_folders') return JSON.stringify({ folders: org.folders, place: org.place }, null, 2);
  if (name === 'set_memo') { const k = String(a.key || '').slice(0, 200); const v = String(a.memo || '').trim().slice(0, 4000); if (v) org.memos[k] = v; else delete org.memos[k]; save(); return v ? 'Memo saved.' : 'Memo cleared.'; }
  if (name === 'create_folder') {
    const id = crypto.randomBytes(5).toString('hex');
    const parent = a.parent && org.folders.some((f) => f.id === a.parent) ? a.parent : null;
    org.folders.push({ id, name: String(a.name || 'Folder').slice(0, 80), parent, collapsed: false }); save(); return JSON.stringify({ id });
  }
  if (name === 'move_resource') {
    const k = String(a.key || '').slice(0, 200);
    if (a.folder && !org.folders.some((f) => f.id === a.folder)) throw new Error('No such folder');
    if (a.folder) org.place[k] = a.folder; else delete org.place[k]; save(); return 'Moved.';
  }
  throw new Error('Unknown tool');
}
