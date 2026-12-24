// Previews of web apps (previews/gateway.js): opening one, and the address they live at.
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import { Settings } from '../core/store.js';
import * as address from '../previews/address.js';
import * as gateway from '../previews/gateway.js';

const admin = { admin: true };
const setting = () => ({ address: address.text() || (address.fromEnv ? process.env.WEBDESK_PREVIEW_URL : Settings.get().previewUrl) || '', on: !!address.current(), fromEnv: address.fromEnv, needsPublicUrl: !address.hasPublicUrl });

export default [
  // Sends the browser on to a preview it has open: ?path=…, and frame=1 for the one inside webdesk.
  route('GET', '/previews/:id', ({ s, res, url, params }) => {
    const to = gateway.ticketUrl({ id: params.id, session: s.csrf, frame: url.searchParams.get('frame') === '1', path: url.searchParams.get('path') });
    if (!to) throw httpError(404, 'This preview has ended. Open it again in webdesk.');
    res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end();
  }),

  route('GET', '/admin/previews', setting, admin),
  route('PUT', '/admin/previews', async ({ body }) => {
    if (address.fromEnv) throw httpError(400, 'The address is set by WEBDESK_PREVIEW_URL.');
    const a = address.parse((await body(1024)).address);
    Settings.update({ config: { previewUrl: address.text(a) } });
    return setting();
  }, admin),
  route('POST', '/admin/previews/check', async () => {
    if (!address.current()) throw httpError(400, 'Save an address first.');
    const bad = await gateway.check();
    return bad ? { ok: false, ...bad } : { ok: true };
  }, admin),
];
