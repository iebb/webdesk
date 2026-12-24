// What to tell the user when a turn fails.
import Anthropic from '@anthropic-ai/sdk';

export const agentName = (r) => (r.kind === 'cli' ? (r.agent === 'claude' ? 'Claude Code' : 'Codex') : r.model || 'assistant');
/** '' when the user stopped it. */
export function errorText(e, r) {
  if (e?.name === 'AbortError' || e instanceof Anthropic.APIUserAbortError) return '';
  if (e instanceof Anthropic.AuthenticationError) return r.own ? 'Your API key was rejected. Update it under Settings → Assistant & agents.' : 'The Anthropic API key was rejected. An admin can update it under Admin.';
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Try again shortly.';
  if (e instanceof Anthropic.APIError) return r.own && r.baseURL ? `The API server answered with an error (${e.status ?? 'no response'}).` : `Anthropic API error ${e.status}: ${e.message}`;
  return e.message;
}
