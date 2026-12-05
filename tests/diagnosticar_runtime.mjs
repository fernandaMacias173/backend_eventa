import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { fileURLToPath } from 'node:url';
import { crearFixturePng } from './fixtures/png_sintetico.mjs';
for (const h of ['WRANGLER_SEND_METRICS', 'WRANGLER_LOG']) process.env[h] = 'false';
const a = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const c = await crypto.subtle.generateKey(a, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', c.publicKey), kid: 'local', use: 'sig' };
const b = v => Buffer.from(JSON.stringify(v)).toString('base64url');
const t = Math.floor(Date.now() / 1000);
const cad = `${b({ alg: 'RS256', kid: 'local' })}.${b({ aud: 'eventaflex', iss: 'https://securetoken.google.com/eventaflex', sub: 'negocioA', iat: t - 10, auth_time: t - 20, exp: t + 3600 })}`;
const token = `${cad}.${Buffer.from(await crypto.subtle.sign(a.name, c.privateKey, new TextEncoder().encode(cad))).toString('base64url')}`;
const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, scriptPath: fileURLToPath(new URL('../.wrangler/dry-run/index.js', import.meta.url)), compatibilityDate: '2026-12-02', bindings: { ORIGEN_PUBLICO: 'https://worker.invalid', ORIGENES_WEB: '[]', FIREBASE_PROJECT_ID: 'eventaflex', CLOUDINARY_CLOUD_NAME: 'prueba', CLOUDINARY_UPLOAD_PRESET: 'preset', CLOUDINARY_API_KEY: 'key', CLOUDINARY_API_SECRET: 'secret' }, outboundService: async s => {
  console.log('OUT', s.url);
  const u = new URL(s.url);
  if (u.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] }, { headers: { 'Cache-Control': 'max-age=3600' } });
  if (u.hostname === 'firestore.googleapis.com') return Response.json({ fields: { estado: { stringValue: 'activo' } } });
  if (u.hostname === 'api.cloudinary.com') return new Response(crearFixturePng('valido_1'), { headers: { 'Content-Type': 'image/png' } });
  return new Response(null, { status: 503 });
} }));
try { const r = await mf.dispatchFetch('https://worker.invalid/negocios/negocioA/logo/logo.png', { headers: { Authorization: `Bearer ${token}` } }); console.log('RESULT', r.status, await r.text()); }
finally { await mf.dispose(); }