// A made-up model for scheduled tasks: it looks at the containers, reports the one that is unwell, and sums up.
import http from 'node:http';

const SCRIPT = [
  [{ type: 'text', text: 'I\'ll check the containers first.' }, { type: 'tool_use', name: 'ssh_exec', input: { connection: 'Storefront', command: 'docker ps' } }],
  [{ type: 'tool_use', name: 'notify_user', input: { message: 'Storefront: the worker is unhealthy. 1,204 emails are waiting because the mail server at 10.0.0.12 refuses connections.' } }],
  [{ type: 'text', text: 'Checked all 7 containers and their logs since yesterday.\n\n- **worker**: unhealthy. It can\'t reach the mail server (`connect ECONNREFUSED 10.0.0.12:587`), 38 times since 04:10.\n- **api, web, db, cache**: no errors.\n\nThe likely cause is the mail server, not the worker. I changed nothing.' }],
];
export async function startModel() {
  const server = http.createServer(async (q, s) => {
    let b = ''; for await (const c of q) b += c;
    const out = SCRIPT[JSON.parse(b).messages.filter((m) => m.role === 'assistant').length] || SCRIPT.at(-1);
    s.writeHead(200, { 'Content-Type': 'text/event-stream' }); const ev = (type, d) => s.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'demo', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    out.forEach((c, index) => {
      const tool = c.type === 'tool_use';
      ev('content_block_start', { index, content_block: tool ? { type: 'tool_use', id: 't' + Math.random().toString(36).slice(2), name: c.name, input: {} } : { type: 'text', text: '' } });
      ev('content_block_delta', { index, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } : { type: 'text_delta', text: c.text } }); ev('content_block_stop', { index });
    });
    ev('message_delta', { delta: { stop_reason: out.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }); ev('message_stop', {}); s.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}
