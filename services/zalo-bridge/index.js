import { timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import { LoginQRCallbackEventType as Event, ThreadType, Zalo } from 'zca-js';

const server = Fastify({ logger: false, bodyLimit: 16384 });
const secret = Buffer.from(process.env.ZALO_BRIDGE_API_KEY || '');
let client;
let pending;
let image = '';

server.addHook('onRequest', async (req, reply) => {
  reply.header('Cache-Control', 'no-store');
  const supplied = Buffer.from(String(req.headers['x-bridge-key'] || ''));
  if (secret.length < 24 || supplied.length !== secret.length || !timingSafeEqual(secret, supplied)) {
    return reply.code(401).send({ ok: false });
  }
});
function status() {
  return { ok: true, status: client ? 'connected' : pending ? 'pending' : 'disconnected' };
}
server.get('/health', async () => status());
server.get('/qr', async () => {
  if (!client && !pending) {
    // Never persist the login event, cookies, or raw API response.
    const zalo = new Zalo({ selfListen: false, checkUpdate: false, logging: false });
    pending = zalo.loginQR({}, event => {
      if (event.type === Event.QRCodeGenerated) image = event.data.image;
      if (event.type === Event.QRCodeScanned) image = '';
      if ([Event.QRCodeExpired, Event.QRCodeDeclined].includes(event.type)) {
        image = '';
        event.actions.abort();
      }
    }).then(api => { client = api; }).catch(() => { client = undefined; })
      .finally(() => { pending = undefined; image = ''; });
  }
  for (let i = 0; pending && !image && i < 40; i++) await new Promise(r => setTimeout(r, 150));
  return { ...status(), qr_base64: image };
});
server.post('/send', async (req, reply) => {
  const { thread_id: id, message, thread_type: type } = req.body || {};
  if (!client) return reply.code(503).send({ ok: false });
  if (!/^[0-9]{4,32}$/.test(id) || typeof message !== 'string' || !message.trim() || message.length > 2000) {
    return reply.code(400).send({ ok: false });
  }
  try {
    await client.sendMessage(message, id, type === 'group' ? ThreadType.Group : ThreadType.User);
    return { ok: true };
  } catch {
    return reply.code(502).send({ ok: false });
  }
});
await server.listen({ host: process.env.MKT_WORKER_HOST || '0.0.0.0', port: Number(process.env.PORT || 8090) });
