import test from 'node:test';
import assert from 'node:assert/strict';
import { prefiltroPng } from '../worker-poc/prefiltro_png.mjs';
import { crearWorker } from '../worker/index.mjs';
import { crearFixturePng, cabeceraSintetica } from './fixtures/png_sintetico.mjs';

const herramientas = ['WRANGLER_SEND_METRICS', 'WRANGLER_LOG'];
for (const herramienta of herramientas) process.env[herramienta] = 'false';
test('prefiltro solo firma/IHDR: límites 1 y 256, no exige RGBA8 ni imagen cuadrada', () => {
  for (const [tipoColor, profundidades] of [[0, [1, 2, 4, 8, 16]], [2, [8, 16]],
    [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]]) {
    for (const profundidad of profundidades) for (const entrelazado of [0, 1]) {
      assert.deepEqual(prefiltroPng(cabeceraSintetica({ ancho: 1, alto: 256,
        tipoColor, profundidad, entrelazado })), { ancho: 1, alto: 256 });
    }
  }
  assert.deepEqual(prefiltroPng(crearFixturePng('limite_500000')), { ancho: 1, alto: 1 });
});
test('prefiltro rechaza firmas, longitud/tipo/CRC IHDR y campos ilegales sin descomprimir', () => {
  const corruptos = [];
  for (const offset of [0, 8, 12, 29]) {
    const bytes = cabeceraSintetica(); bytes[offset] ^= 1; corruptos.push(bytes);
  }
  for (const opciones of [{ ancho: 0 }, { alto: 0 }, { ancho: 257 }, { alto: 257 },
    { ancho: 0xffffffff }, { profundidad: 4, tipoColor: 2 }, { profundidad: 16, tipoColor: 3 },
    { profundidad: 0 }, { tipoColor: 1 }, { tipoColor: 5 }, { tipoColor: 7 },
    { compresion: 1 }, { filtro: 1 }, { entrelazado: 2 }]) corruptos.push(cabeceraSintetica(opciones));
  corruptos.push(new Uint8Array(32), new TextEncoder().encode('<svg/>'), new Uint8Array(500001));
  for (const bytes of corruptos) assert.throws(() => prefiltroPng(bytes));
});
test('prefiltro NO valida integridad/expansión: casos corruptos y APNG pasan cabecera', () => {
  for (const caso of ['idat_extra_8m', 'iccp_8m', 'apng_2', 'cola_iend', 'deflate_corrupto', 'filtro_invalido', 'truncado']) {
    assert.deepEqual(prefiltroPng(crearFixturePng(caso)), { ancho: 1, alto: 1 });
  }
});

const env = { FIREBASE_PROJECT_ID: 'eventaflex', CLOUDINARY_CLOUD_NAME: 'cuenta-prueba',
  CLOUDINARY_UPLOAD_PRESET: 'preset-sintetico', CLOUDINARY_API_KEY: 'clave-sintetica',
  CLOUDINARY_API_SECRET: 'secreto-sintetico', ORIGEN_PUBLICO: 'https://worker.invalid',
  ORIGENES_WEB: '["https://flutter.invalid","http://localhost:8090"]' };
const ruta = '/negocios/negocioA/logo/logo.png';
function request({ method = 'GET', headers = {}, body, path = ruta, host = 'https://worker.invalid' } = {}) {
  return new Request(host + path, { method, headers, body });
}
const algoritmo = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const par = await crypto.subtle.generateKey(algoritmo, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', par.publicKey), kid: 'claveA', use: 'sig' };
async function token(cambios = {}) {
  const b64 = dato => Buffer.from(JSON.stringify(dato)).toString('base64url');
  const cuerpo = `${b64({ alg: 'RS256', kid: 'claveA' })}.${b64({ aud: 'eventaflex',
    iss: 'https://securetoken.google.com/eventaflex', sub: 'negocioA', exp: 2000, iat: 900,
    auth_time: 800, ...cambios })}`;
  return `${cuerpo}.${Buffer.from(await crypto.subtle.sign(algoritmo.name, par.privateKey,
    new TextEncoder().encode(cuerpo))).toString('base64url')}`;
}
function entorno({ estado = 'activo', proveedor, firestoreStatus = 200 } = {}) {
  const llamadas = [];
  const worker = crearWorker({ ahora: () => 1000000, solicitar: async (url, opciones) => {
    const direccion = new URL(url); llamadas.push(direccion.hostname + direccion.pathname);
    if (direccion.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] },
      { headers: { 'Cache-Control': 'max-age=3600' } });
    if (direccion.hostname === 'firestore.googleapis.com') {
      assert.match(opciones.headers.Authorization, /^Bearer /);
      assert.equal(direccion.pathname, '/v1/projects/eventaflex/databases/(default)/documents/Negocios/negocioA');
      return Response.json({ fields: { estado: { stringValue: estado } } }, { status: firestoreStatus });
    }
    if (direccion.hostname === 'api.cloudinary.com') {
      if (proveedor) return proveedor(direccion, opciones);
      if (direccion.pathname.endsWith('/download')) return new Response(crearFixturePng('valido_1'),
        { headers: { 'Content-Type': 'image/png', Location: 'https://no-reenviar.invalid', 'X-Cld-Error': 'privado' } });
      const archivo = opciones.body.get('file');
      assert.equal(opciones.body.get('upload_preset'), env.CLOUDINARY_UPLOAD_PRESET);
      assert.equal(opciones.body.get('type'), 'authenticated');
      assert.equal(opciones.body.get('public_id'), 'negocios/negocioA/logo/logo');
      return Response.json({ public_id: 'negocios/negocioA/logo/logo', type: 'authenticated', resource_type: 'image',
        format: 'png', width: 1, height: 1, bytes: archivo.size, secure_url: 'https://no-reenviar.invalid', signature: 'oculta' });
    }
    assert.fail('Destino no previsto');
  } });
  return { worker, llamadas };
}
test('bootstrap sin origen/secretos válido: 503 sin ninguna solicitud saliente', async () => {
  const { worker, llamadas } = entorno();
  for (const faltante of ['ORIGEN_PUBLICO', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'CLOUDINARY_UPLOAD_PRESET']) {
    const respuesta = await worker.fetch(request(), { ...env, [faltante]: '' });
    assert.equal(respuesta.status, 503); assert.equal(respuesta.headers.get('Cache-Control'), 'private, no-store');
  }
  for (const origen of ['PENDIENTE', 'http://worker.invalid', 'https://worker.invalid/path', 'https://u:p@worker.invalid',
    'https://worker.invalid?x=1', 'https://worker.invalid#x']) {
    assert.equal((await worker.fetch(request(), { ...env, ORIGEN_PUBLICO: origen })).status, 503);
  }
  assert.deepEqual(llamadas, []);
});
test('CORS preflight allowlist sin Bearer: 204, no consulta datos, nunca wildcard', async () => {
  const { worker, llamadas } = entorno();
  const respuesta = await worker.fetch(request({ method: 'OPTIONS', headers: { Origin: 'https://flutter.invalid',
    'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type' } }), env);
  assert.equal(respuesta.status, 204); assert.equal(respuesta.headers.get('Access-Control-Allow-Origin'), 'https://flutter.invalid');
  assert.equal(respuesta.headers.get('Access-Control-Allow-Credentials'), null);
  assert.deepEqual(llamadas, []);
});
test('CORS niega origen/null/reflexión/método/header no permitidos y configuración wildcard', async () => {
  const { worker, llamadas } = entorno();
  for (const headers of [{ Origin: 'https://otro.invalid' }, { Origin: 'null' },
    { Origin: 'https://flutter.invalid', 'Access-Control-Request-Method': 'DELETE' },
    { Origin: 'https://flutter.invalid', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'X-Peligroso' }]) {
    assert.equal((await worker.fetch(request({ method: 'OPTIONS', headers }), env)).status, 403);
  }
  assert.equal((await worker.fetch(request(), { ...env, ORIGENES_WEB: '["*"]' })).status, 503);
  assert.deepEqual(llamadas, []);
});
test('GET completo JWT sintético/JWK/estado/proveedor fake devuelve solo bytes privados', async () => {
  const { worker } = entorno();
  const respuesta = await worker.fetch(request({ headers: { Authorization: `Bearer ${await token()}`, Origin: 'https://flutter.invalid' } }), env);
  assert.equal(respuesta.status, 200);
  assert.deepEqual(new Uint8Array(await respuesta.arrayBuffer()), new Uint8Array(crearFixturePng('valido_1')));
  assert.equal(respuesta.headers.get('Location'), null); assert.equal(respuesta.headers.get('X-Cld-Error'), null);
  assert.equal(respuesta.headers.get('X-Content-Type-Options'), 'nosniff');
});
test('PUT completo devuelve logoPath del origen confiable, no Host ni metadata de proveedor', async () => {
  const { worker } = entorno();
  const respuesta = await worker.fetch(request({ method: 'PUT', host: 'https://host-no-confiable.invalid',
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'image/png' }, body: crearFixturePng('valido_1') }), env);
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), { logoPath: 'https://worker.invalid/negocios/negocioA/logo/logo.png' });
});
test('ambos métodos: admin/cruzado/suspensión/token inválido nunca invocan Cloudinary', async () => {
  for (const method of ['GET', 'PUT']) for (const cambios of [{ admin: true }, { sub: 'otro' }, { exp: 999 }, {}]) {
    const { worker, llamadas } = entorno({ estado: cambios.exp ? 'activo' : 'suspendido' });
    const respuesta = await worker.fetch(request({ method, headers: { Authorization: `Bearer ${await token(cambios)}`,
      'Content-Type': 'image/png' }, body: method === 'PUT' ? crearFixturePng('valido_1') : undefined }), env);
    assert.ok([401, 403].includes(respuesta.status));
    assert.ok(!llamadas.some(url => url.startsWith('api.cloudinary.com')));
  }
});
test('PUT: Cloudinary fake rechaza contenido corrupto que pasa IHDR, nunca éxito ni URL', async () => {
  for (const caso of ['deflate_corrupto', 'idat_extra_8m', 'iccp_8m', 'truncado']) {
    let proveedorLlamado = false;
    const { worker } = entorno({ proveedor: async () => { proveedorLlamado = true;
      return Response.json({ error: { message: 'detalle privado firmado' } }, { status: 400 }); } });
    const respuesta = await worker.fetch(request({ method: 'PUT', headers: {
      Authorization: `Bearer ${await token()}`, 'Content-Type': 'image/png' }, body: crearFixturePng(caso) }), env);
    assert.equal(respuesta.status, 502); assert.equal(proveedorLlamado, true);
    assert.doesNotMatch(await respuesta.text(), /privado firmado|logoPath/);
  }
});
test('PUT rechaza metadata ajena/formatos/tamaño/dimensiones inesperadas del proveedor', async () => {
  const valido = { public_id: 'negocios/negocioA/logo/logo', type: 'authenticated', resource_type: 'image', format: 'png',
    width: 1, height: 1, bytes: 68 };
  for (const datos of [{ type: 'upload' }, { public_id: 'negocios/otro/logo/logo' }, { resource_type: 'raw' },
    { format: 'jpg' }, { width: 2 }, { height: 0 }, { width: 257 }, { bytes: 500001 }, { bytes: 0 }, { width: undefined }]) {
    const { worker } = entorno({ proveedor: async () => Response.json({ ...valido, ...datos }) });
    const respuesta = await worker.fetch(request({ method: 'PUT', headers: {
      Authorization: `Bearer ${await token()}`, 'Content-Type': 'image/png' }, body: crearFixturePng('valido_1') }), env);
    assert.equal(respuesta.status, 502);
  }
});
