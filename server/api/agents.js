// Agent (MCP) access tokens and the audit log.
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as agents from '../agents/agents.js';
import * as auth from '../auth/sessions.js';

export default [
  route('GET', '/agents/tokens', ({ user }) => ({ tokens: agents.listTokens(user), perms: agents.PERMS })),
  route('POST', '/agents/tokens', async ({ s, user, body, send }) => {
    if (s.publicMode) throw httpError(403, 'Create agent tokens on your own device, not a shared computer.');
    if (!auth.isFresh(s)) throw httpError(403, 'For safety, sign out and sign in again (within 10 minutes) to create a token.', { reauth: true });
    send(201, agents.createToken(user, await body(16 << 10)));
  }),
  route('DELETE', '/agents/tokens/:id', ({ user, params, send }) => send(agents.revokeToken(user, params.id) ? 200 : 404, { ok: true })),
  route('GET', '/agents/audit', ({ user }) => agents.auditFor(user, 100)),
];
