import test from 'node:test';
import assert from 'node:assert/strict';
import { crearVerificador, ErrorHttp } from '../worker-poc/token.mjs';
import { crearPocLogo, crearConsultaEstado, leerLimitado, LIMITE_LOGO } from '../worker-poc/logo.mjs';
import { crearFixturePng } from './fixtures/png_sintetico.mjs';

// Claves sintéticas efímeras: nunca se leen credenciales ni se accede a la red.
const algoritmo = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const claves = await crypto.subtle.generateKey(algoritmo, false, ['sign', 'verify']);
const otrasClaves = await crypto.subtle.generateKey(algoritmo, false, ['sign', 'verify']);
const base64 = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
const base = { aud: 'demo-eventaflex', iss: 'https://securetoken.google.com/demo-eventaflex',
  sub: 'negocioA', exp: 2000, iat: 900, auth_time: 800 };
async function firmar(cambios = {}, cabecera = {}, clave = claves.privateKey) {
  const cuerpo = `${base64({ alg: 'RS256', kid: 'prueba', ...cabecera })}.${base64({ ...base, ...cambios })}`;
  const firma = await crypto.subtle.sign(algoritmo.name, clave, new TextEncoder().encode(cuerpo));
  return `${cuerpo}.${Buffer.from(firma).toString('base64url')}`;
}
const verificarToken = crearVerificador({ proyecto: 'demo-eventaflex', ahora: () => 1000,
  resolverClave: async kid => kid === 'prueba' ? claves.publicKey : undefined });
const token = await firmar();
const rechaza = (funcion, estado) => assert.rejects(funcion,
  error => error instanceof ErrorHttp && error.estado === estado);

test('RS256: firma auténtica sintética y claims válidos', async () => {
  assert.equal((await verificarToken(token)).sub, 'negocioA');
});
for (const [nombre, cambios, cabecera] of [
  ['audiencia ajena', { aud: 'otro' }], ['emisor ajeno', { iss: 'https://atacante.test' }],
  ['expirado', { exp: 1000 }], ['exp ausente', { exp: undefined }], ['exp texto', { exp: '2000' }],
  ['iat futuro', { iat: 1001 }], ['iat ausente', { iat: undefined }],
  ['auth_time futuro', { auth_time: 1001 }], ['auth_time ausente', { auth_time: undefined }],
  ['nbf futuro', { nbf: 1001 }], ['sub vacío', { sub: '' }], ['sub no textual', { sub: 42 }],
  ['sub largo', { sub: 'a'.repeat(129) }], ['alg none', {}, { alg: 'none' }],
  ['alg HS256', {}, { alg: 'HS256' }], ['kid desconocido', {}, { kid: 'otro' }],
  ['kid ausente', {}, { kid: undefined }], ['jku cliente', {}, { jku: 'https://atacante.test' }],
  ['jwk cliente', {}, { jwk: {} }], ['crit no soportado', {}, { crit: ['b64'] }],
]) {
  test(`JWT rechaza ${nombre}`, async () => {
    await rechaza(async () => verificarToken(await firmar(cambios, cabecera)), 401);
  });
}
test('rechaza otra firma, payload manipulado, JWT malformado y exceso', async () => {
  await rechaza(async () => verificarToken(await firmar({}, {}, otrasClaves.privateKey)), 401);
  const partes = token.split('.');
  partes[1] = base64({ ...base, admin: true });
  for (const invalido of [partes.join('.'), '', 'a.b.c', 'a.b', 'a'.repeat(16385)]) {
    await rechaza(() => verificarToken(invalido), 401);
  }
});

const origenLocal = 'https://poc.invalid'; // Solo Request en memoria, no es el contrato del proxy.
function solicitud({ metodo = 'GET', ruta = '/negocios/negocioA/logo/logo.png',
  credencial = token, cuerpo, cabeceras = {} } = {}) {
  return new Request(origenLocal + ruta, { method: metodo, body: cuerpo,
    headers: { ...(credencial ? { Authorization: `Bearer ${credencial}` } : {}), ...cabeceras } });
}
function entorno({ estado = 'activo', obtenerLogo } = {}) {
  const llamadas = [];
  const manejar = crearPocLogo({ verificarToken, origenPublico: 'https://poc.invalid', subirLogo: async () => {},
    consultarEstado: async datos => { llamadas.push(['estado', datos.uid]); return estado; },
    obtenerLogo: obtenerLogo ?? (async datos => { llamadas.push(['logo', datos]); return new Uint8Array([1, 2]); }),
  });
  return { manejar, llamadas };
}
test('GET: namespace derivado, authenticated, bytes y cabeceras privadas sin URL', async () => {
  const { manejar, llamadas } = entorno();
  const respuesta = await manejar(solicitud());
  assert.equal(respuesta.status, 200);
  assert.deepEqual(llamadas, [['estado', 'negocioA'], ['logo', {
    publicId: 'negocios/negocioA/logo/logo', tipo: 'authenticated',
  }]]);
  assert.deepEqual(new Uint8Array(await respuesta.arrayBuffer()), new Uint8Array([1, 2]));
  assert.equal(respuesta.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(respuesta.headers.get('Vary'), 'Authorization');
  assert.equal(respuesta.headers.get('Location'), null);
  assert.equal(respuesta.headers.get('Access-Control-Allow-Origin'), null);
});
test('aislamiento, admin coincidente y anonimato: ni estado ni imagen se consultan', async () => {
  for (const opciones of [{ ruta: '/negocios/negocioB/logo/logo.png' }, { credencial: null },
    { credencial: await firmar({ admin: true }) }, { credencial: 'invalido' }]) {
    const { manejar, llamadas } = entorno();
    assert.ok([401, 403].includes((await manejar(solicitud(opciones))).status));
    assert.deepEqual(llamadas, []);
  }
});
test('suspensión, ausencia, estado desconocido: ninguna imagen', async () => {
  for (const estado of ['suspendido', undefined, 'eliminando']) {
    const { manejar, llamadas } = entorno({ estado });
    // undefined usa el valor por defecto del helper, se prueba ausencia con null.
    const manejarAusencia = estado === undefined ? crearPocLogo({ verificarToken,
      consultarEstado: async () => null }) : manejar;
    assert.equal((await manejarAusencia(solicitud())).status, 403);
    assert.ok(!llamadas.some(([tipo]) => tipo === 'logo'));
  }
});
test('rutas/consultas arbitrarias, JPEG y métodos ajenos no se aceptan', async () => {
  for (const opciones of [{ ruta: '/negocios/negocioA/catalogo/x.jpg' },
    { ruta: '/negocios/negocioA/logo/logo.png?url=https://atacante.test' },
    { ruta: '/negocios/negocioA/logo/%6cogo.png' }, { metodo: 'DELETE' }, { metodo: 'POST' }]) {
    const { manejar, llamadas } = entorno();
    assert.ok([404, 405].includes((await manejar(solicitud(opciones))).status));
    assert.deepEqual(llamadas, []);
  }
});
test('fallos de proveedores no filtran cuerpos, URLs, errores ni redirects', async () => {
  for (const obtenerLogo of [undefined, async () => 'https://firmada.invalid/secret',
    async () => new Response(null, { status: 302, headers: { Location: 'https://firmada.invalid' } }),
    async () => { throw new Error('secreto-del-proveedor'); }]) {
    const manejar = crearPocLogo({ verificarToken, consultarEstado: async () => 'activo', obtenerLogo });
    const respuesta = await manejar(solicitud());
    assert.ok([502, 503].includes(respuesta.status));
    assert.equal(respuesta.headers.get('Location'), null);
    assert.equal(respuesta.headers.get('Cache-Control'), 'private, no-store');
    assert.doesNotMatch(await respuesta.text(), /secreto|firmada/);
  }
});
test('límite decimal real: 500000 aceptado por lector; 500001 rechazado sin Content-Length', async () => {
  assert.equal((await leerLimitado(new Response(new Uint8Array(LIMITE_LOGO)))).length, LIMITE_LOGO);
  await rechaza(() => leerLimitado(new Response(new Uint8Array(LIMITE_LOGO + 1))), 413);
  await rechaza(() => leerLimitado(new Response('x', { headers: { 'Content-Length': '500001' } })), 413);
  await rechaza(() => leerLimitado(new Response(new Uint8Array(LIMITE_LOGO + 1),
    { headers: { 'Content-Length': '1' } })), 413);
});
test('lector cancela stream al exceder límite', async () => {
  let cancelado = false;
  const stream = new ReadableStream({ pull(control) { control.enqueue(new Uint8Array(250001)); },
    cancel() { cancelado = true; } });
  await rechaza(() => leerLimitado(new Response(stream)), 413);
  assert.equal(cancelado, true);
});
test('PUT: MIME/encoding inválidos 415, exceso 413, cabecera inválida 415 y prefiltro válido 200', async () => {
  for (const [cuerpo, cabeceras, esperado] of [
    ['<svg/>', { 'Content-Type': 'image/svg+xml' }, 415],
    ['abc', { 'Content-Type': 'image/png', 'Content-Encoding': 'gzip' }, 415],
    [new Uint8Array(500001), { 'Content-Type': 'image/png' }, 413],
    ['PNG falso', { 'Content-Type': 'image/png' }, 415],
    [crearFixturePng('limite_500000'), { 'Content-Type': 'image/png' }, 200],
  ]) {
    const { manejar, llamadas } = entorno();
    assert.equal((await manejar(solicitud({ metodo: 'PUT', cuerpo, cabeceras }))).status, esperado);
    assert.deepEqual(llamadas, [['estado', 'negocioA']]);
  }
});
test('consulta Firestore: URL exacta propia, token de usuario, redirect error y sin caché', async () => {
  const consulta = crearConsultaEstado({ proyecto: 'demo-eventaflex', solicitar: async (url, opciones) => {
    assert.equal(url, 'https://firestore.googleapis.com/v1/projects/demo-eventaflex/databases/(default)/documents/Negocios/negocioA');
    assert.equal(opciones.headers.Authorization, `Bearer ${token}`);
    assert.equal(opciones.redirect, 'manual');
    assert.equal(opciones.cache, 'no-store');
    return Response.json({ fields: { estado: { stringValue: 'activo' } } });
  } });
  assert.equal(await consulta({ uid: 'negocioA', token }), 'activo');
  await rechaza(() => consulta({ uid: '../otro', token }), 403);
});
test('Firestore: faltante/permisos/cuota/redirect no autorizan', async () => {
  for (const estado of [401, 403, 404, 429, 500, 302]) {
    const consulta = crearConsultaEstado({ proyecto: 'demo-eventaflex',
      solicitar: async () => new Response(null, { status: estado }) });
    await rechaza(() => consulta({ uid: 'negocioA', token }), [401, 403, 404].includes(estado) ? 403 : 503);
  }
});
