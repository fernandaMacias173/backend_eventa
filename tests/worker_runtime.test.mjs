// Pruebas del producto sin runtime; npm test:b3 mantiene WRANGLER_SEND_METRICS=false.
for (const herramienta of ['WRANGLER_SEND_METRICS', 'WRANGLER_LOG']) process.env[herramienta] = 'false';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'; // Incluido por Wrangler.
import { crearFixturePng } from './fixtures/png_sintetico.mjs';

test('bundle workerd local: bootstrap503, auth401 y preflight204 sin red exterior', async () => {
  let salidas = 0;
  const comunes = {
    modules: true,
    scriptPath: fileURLToPath(new URL('../.wrangler/dry-run/index.js', import.meta.url)),
    compatibilityDate: '2026-12-02',
    outboundService: () => { salidas++; return new Response(null, { status: 503 }); },
  };
  const cerrado = new Miniflare(convertV4MiniflareOptions(comunes));
  try {
    const r = await cerrado.dispatchFetch('https://worker.invalid/negocios/negocioA/logo/logo.png');
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
    // B4: sin cuenta de servicio configurada, el borrado falla cerrado y sin red.
    const b4 = await cerrado.dispatchFetch('https://worker.invalid/cuenta/eliminar', {
      method: 'POST', headers: { Authorization: 'Bearer x.y.z' } });
    assert.equal(b4.status, 503);
    assert.equal(b4.headers.get('Cache-Control'), 'private, no-store');
    // Solo apps móviles: con Origin (navegador) o consulta, rechazado.
    for (const [url, headers] of [['https://worker.invalid/cuenta/eliminar', { Origin: 'https://flutter.invalid' }],
      ['https://worker.invalid/cuenta/eliminar?x=1', {}]]) {
      assert.equal((await cerrado.dispatchFetch(url, { method: 'POST', headers })).status, 403);
    }
  } finally { await cerrado.dispose(); }
  const configurado = new Miniflare(convertV4MiniflareOptions({ ...comunes, bindings: {
    ORIGEN_PUBLICO: 'https://worker.invalid', ORIGENES_WEB: '["https://flutter.invalid"]',
    FIREBASE_PROJECT_ID: 'eventaflex', CLOUDINARY_CLOUD_NAME: 'prueba',
    CLOUDINARY_UPLOAD_PRESET: 'preset-sintetico', CLOUDINARY_API_KEY: 'clave-sintetica',
    CLOUDINARY_API_SECRET: 'secreto-sintetico',
  } }));
  try {
    const r = await configurado.dispatchFetch('https://worker.invalid/negocios/negocioA/logo/logo.png');
    assert.equal(r.status, 401);
    const opciones = await configurado.dispatchFetch('https://worker.invalid/negocios/negocioA/logo/logo.png', {
      method: 'OPTIONS', headers: { Origin: 'https://flutter.invalid', 'Access-Control-Request-Method': 'PUT' },
    });
    assert.equal(opciones.status, 204);
    assert.equal(opciones.headers.get('Access-Control-Allow-Origin'), 'https://flutter.invalid');
  } finally { await configurado.dispose(); }
  assert.equal(salidas, 0);
});

test('workerd local GET/PUT con firma RSA real sintética y proveedores simulados', async () => {
  const algoritmo = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  const claves = await crypto.subtle.generateKey(algoritmo, true, ['sign', 'verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk', claves.publicKey), kid: 'local', use: 'sig' };
  const b64 = dato => Buffer.from(JSON.stringify(dato)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const cadena = `${b64({ alg: 'RS256', kid: 'local' })}.${b64({ aud: 'eventaflex',
    iss: 'https://securetoken.google.com/eventaflex', sub: 'negocioA', iat: ahora - 10,
    auth_time: ahora - 20, exp: ahora + 3600 })}`;
  const token = `${cadena}.${Buffer.from(await crypto.subtle.sign(algoritmo.name, claves.privateKey,
    new TextEncoder().encode(cadena))).toString('base64url')}`;
  let operacionesCloudinary = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true,
    scriptPath: fileURLToPath(new URL('../.wrangler/dry-run/index.js', import.meta.url)), compatibilityDate: '2026-12-02',
    bindings: { ORIGEN_PUBLICO: 'https://worker.invalid', ORIGENES_WEB: '[]', FIREBASE_PROJECT_ID: 'eventaflex',
      CLOUDINARY_CLOUD_NAME: 'prueba', CLOUDINARY_UPLOAD_PRESET: 'preset-sintetico',
      CLOUDINARY_API_KEY: 'clave-sintetica', CLOUDINARY_API_SECRET: 'secreto-sintetico' },
    outboundService: async solicitud => {
      const url = new URL(solicitud.url);
      if (url.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] },
        { headers: { 'Cache-Control': 'max-age=3600' } });
      if (url.hostname === 'firestore.googleapis.com') return Response.json({ fields: { estado: { stringValue: 'activo' } } });
      if (url.hostname !== 'api.cloudinary.com') return new Response(null, { status: 503 });
      operacionesCloudinary++;
      if (url.pathname.endsWith('/download')) return new Response(crearFixturePng('valido_1'), { headers: { 'Content-Type': 'image/png' } });
      const form = await solicitud.formData();
      assert.equal(form.get('type'), 'authenticated');
      assert.equal(form.get('upload_preset'), 'preset-sintetico');
      return Response.json({ public_id: 'negocios/negocioA/logo/logo', type: 'authenticated',
        resource_type: 'image', format: 'png', width: 1, height: 1, bytes: 68 });
    },
  }));
  try {
    const url = 'https://worker.invalid/negocios/negocioA/logo/logo.png';
    const lectura = await mf.dispatchFetch(url, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(lectura.status, 200);
    assert.equal((await lectura.arrayBuffer()).byteLength, 68);
    const subida = await mf.dispatchFetch(url, { method: 'PUT', headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: crearFixturePng('valido_1') });
    assert.equal(subida.status, 200);
    assert.deepEqual(await subida.json(), { logoPath: url });
    assert.equal(operacionesCloudinary, 2);
  } finally { await mf.dispose(); }
});
