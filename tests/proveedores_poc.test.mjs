import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crearResolverFirebase, crearVerificadorFirebase } from '../worker-poc/claves_firebase.mjs';
import { crearLecturaCloudinary, crearSubidaCloudinary } from '../worker-poc/cloudinary.mjs';
import { crearPocLogo } from '../worker-poc/logo.mjs';
import { ErrorHttp } from '../worker-poc/token.mjs';

// Sin red real, cuentas, secretos del entorno ni importaciones de paquetes externos.
const algoritmo = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const par = await crypto.subtle.generateKey(algoritmo, true, ['sign', 'verify']);
const publica = { ...await crypto.subtle.exportKey('jwk', par.publicKey), kid: 'claveA', use: 'sig' };
const segundoPar = await crypto.subtle.generateKey(algoritmo, true, ['sign', 'verify']);
const segundo = { ...await crypto.subtle.exportKey('jwk', segundoPar.publicKey), kid: 'claveB', use: 'sig' };
const fuente = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const fallo = (funcion, estado) => assert.rejects(funcion, error => error instanceof ErrorHttp && error.estado === estado);
const jwks = (keys = [publica], cache = 'public, max-age=100', edad) => Response.json({ keys }, {
  headers: { 'Cache-Control': cache, ...(edad === undefined ? {} : { Age: edad }) },
});

test('JWK fuente fija sin Authorization: importa publica y verifica JWT RS256 sintético', async () => {
  let solicitudes = 0;
  const verificar = crearVerificadorFirebase({ proyecto: 'demo-eventaflex', ahora: () => 1000000,
    solicitar: async (url, opciones) => {
      solicitudes++;
      assert.equal(url, fuente);
      assert.equal(opciones.redirect, 'error');
      assert.equal(opciones.cache, 'no-store');
      assert.equal(opciones.headers, undefined);
      return jwks();
    } });
  const base64 = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
  const cuerpo = `${base64({ alg: 'RS256', kid: 'claveA' })}.${base64({ sub: 'negocioA',
    aud: 'demo-eventaflex', iss: 'https://securetoken.google.com/demo-eventaflex',
    iat: 900, auth_time: 800, exp: 2000 })}`;
  const firma = await crypto.subtle.sign(algoritmo.name, par.privateKey, new TextEncoder().encode(cuerpo));
  const token = `${cuerpo}.${Buffer.from(firma).toString('base64url')}`;
  assert.equal((await verificar(token)).sub, 'negocioA');
  await verificar(token);
  assert.equal(solicitudes, 1);
});
test('JWK caché max-age menos Age y expiración sin stale', async () => {
  let tiempo = 0, solicitudes = 0;
  const resolver = crearResolverFirebase({ ahora: () => tiempo, solicitar: async () => {
    solicitudes++;
    return jwks([publica], 'public, max-age=100', '20');
  } });
  await resolver('claveA');
  tiempo = 79999;
  await resolver('claveA');
  assert.equal(solicitudes, 1);
  tiempo = 80000;
  await resolver('claveA');
  assert.equal(solicitudes, 2);
});
test('JWK max-age acotado a 1h y sin caché cuando falta/es inválido/no-store/no-cache', async () => {
  let tiempo = 0, llamadas = 0;
  const resolver = crearResolverFirebase({ ahora: () => tiempo, solicitar: async () => {
    llamadas++; return jwks([publica], 'max-age=999999999');
  } });
  await resolver('claveA'); tiempo = 3600000; await resolver('claveA');
  assert.equal(llamadas, 2);
  for (const control of ['', 'max-age=x', 'max-age=1, max-age=999', 'no-store, max-age=100',
    'no-cache, max-age=100', 'max-age=0']) {
    let contador = 0;
    const sinCache = crearResolverFirebase({ solicitar: async () => { contador++; return jwks([publica], control); } });
    await sinCache('claveA'); await sinCache('claveA');
    assert.equal(contador, 2);
  }
});
test('JWK rotación: kid desconocido refresca tras cooldown y retira clave anterior', async () => {
  let tiempo = 0, llamadas = 0;
  const resolver = crearResolverFirebase({ ahora: () => tiempo, solicitar: async () => {
    llamadas++; return jwks(llamadas === 1 ? [publica] : [segundo]);
  } });
  await resolver('claveA');
  for (let i = 0; i < 20; i++) await fallo(() => resolver(`desconocida${i}`), 401);
  assert.equal(llamadas, 1);
  tiempo = 30000;
  await resolver('claveB');
  await fallo(() => resolver('claveA'), 401);
  assert.equal(llamadas, 2);
});
test('JWK solicitudes simultáneas comparten fetch y kid inválido nunca consulta', async () => {
  let llamadas = 0;
  const resolver = crearResolverFirebase({ solicitar: async () => { llamadas++; return jwks(); } });
  await Promise.all(Array.from({ length: 20 }, () => resolver('claveA')));
  assert.equal(llamadas, 1);
  for (const kid of ['', '../atacante', 'https://atacante.test', 'a'.repeat(257), null]) {
    await fallo(() => resolver(kid), 401);
  }
  assert.equal(llamadas, 1);
});
test('JWK caída al expirar: no usa stale, error genérico y recuperación tras backoff', async () => {
  let tiempo = 0, llamadas = 0;
  const resolver = crearResolverFirebase({ ahora: () => tiempo, solicitar: () => {
    llamadas++;
    if (llamadas === 2) throw new Error('URL-y-secreto-no-publicables');
    return Promise.resolve(jwks([publica], 'max-age=1'));
  } });
  await resolver('claveA'); tiempo = 1001;
  await fallo(() => resolver('claveA'), 503);
  await fallo(() => resolver('claveA'), 503);
  assert.equal(llamadas, 2);
  tiempo += 30000;
  await resolver('claveA');
  assert.equal(llamadas, 3);
});
for (const [nombre, claves] of [
  ['duplicado', [publica, publica]], ['vacio', []], ['demasiadas', Array(11).fill(publica)],
  ['alg HS256', [{ ...publica, alg: 'HS256' }]], ['use enc', [{ ...publica, use: 'enc' }]],
  ['kty EC', [{ ...publica, kty: 'EC' }]], ['privada', [{ ...publica, d: 'oculto' }]],
  ['modulo corto', [{ ...publica, n: 'AAA' }]], ['exponente', [{ ...publica, e: 'Aw' }]],
  ['URL inyectada', [{ ...publica, jku: 'https://atacante.test' }]],
]) test(`JWK rechaza ${nombre}`, async () => {
  const resolver = crearResolverFirebase({ solicitar: async () => jwks(claves) });
  await fallo(() => resolver('claveA'), 503);
});
test('JWK error HTTP, redirect, JSON corrupto y tamaño excesivo son fail closed', async () => {
  for (const respuesta of [new Response('privado', { status: 429 }), new Response(null, { status: 302 }),
    new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    new Response('x'.repeat(65537), { headers: { 'Content-Type': 'application/json' } }),
    new Response('{}', { headers: { 'Content-Type': 'text/html' } })]) {
    await fallo(() => crearResolverFirebase({ solicitar: async () => respuesta })('claveA'), 503);
  }
});
test('JWK Age/max-age desbordados no dejan caché inmortal', async () => {
  let llamadas = 0;
  const resolver = crearResolverFirebase({ solicitar: async () => {
    llamadas++;
    return jwks([publica], `max-age=${'9'.repeat(400)}`, '9'.repeat(400));
  } });
  await resolver('claveA'); await resolver('claveA');
  assert.equal(llamadas, 2);
});
test('JWT que expira durante consulta JWK no se acepta', async () => {
  let tiempo = 1000000;
  const verificar = crearVerificadorFirebase({ proyecto: 'demo-eventaflex', ahora: () => tiempo,
    solicitar: async () => { tiempo = 2000000; return jwks(); } });
  const base64 = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
  const cuerpo = `${base64({ alg: 'RS256', kid: 'claveA' })}.${base64({ sub: 'negocioA',
    aud: 'demo-eventaflex', iss: 'https://securetoken.google.com/demo-eventaflex',
    iat: 900, auth_time: 800, exp: 1500 })}`;
  const firma = await crypto.subtle.sign(algoritmo.name, par.privateKey, new TextEncoder().encode(cuerpo));
  await fallo(() => verificar(`${cuerpo}.${Buffer.from(firma).toString('base64url')}`), 401);
});

const config = { cloudName: 'cuenta-prueba', apiSecret: 'secreto-sintetico' };
const referencia = { publicId: 'negocios/negocioA/logo/logo', tipo: 'authenticated' };
test('Cloudinary lectura: SHA256 determinista solo servidor, bytes y sin token de Firebase', async () => {
  const leer = crearLecturaCloudinary({ ...config, solicitar: async (url, opciones) => {
    const firma = createHash('sha256').update('negocios/negocioA/logo/logo.pngsecreto-sintetico').digest('base64url').slice(0, 8);
    assert.equal(url, `https://res.cloudinary.com/cuenta-prueba/image/authenticated/s--${firma}--/negocios/negocioA/logo/logo.png`);
    assert.equal(opciones.redirect, 'error'); assert.equal(opciones.cache, 'no-store');
    assert.equal(opciones.headers.Authorization, undefined);
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } });
  } });
  assert.deepEqual(await leer(referencia), new Uint8Array([1, 2, 3]));
});
test('Cloudinary no permite URL/tipo público/catálogo/rutas fuera namespace', async () => {
  const leer = crearLecturaCloudinary({ ...config, solicitar: () => assert.fail('No debe consultar') });
  for (const datos of [{ ...referencia, tipo: 'upload' }, { ...referencia, publicId: 'https://atacante.test' },
    { ...referencia, publicId: 'negocios/negocioA/catalogo/x' },
    { ...referencia, publicId: 'negocios/negocioA/../negocioB/logo/logo' }]) await fallo(() => leer(datos), 403);
});
test('Cloudinary rechaza redirect/error/cuota/MIME/exceso sin filtrar respuesta', async () => {
  for (const respuesta of [new Response('privado', { status: 401 }), new Response('privado', { status: 429 }),
    new Response(null, { status: 302, headers: { Location: 'https://firmada.invalid' } }),
    new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
    new Response(new Uint8Array(500001), { headers: { 'Content-Type': 'image/png', 'Content-Length': '1' } })]) {
    await fallo(() => crearLecturaCloudinary({ ...config, solicitar: async () => respuesta })(referencia), 502);
  }
});
test('Cloudinary stream sin longitud: 500000 OK, exceso cancela sin leer infinito', async () => {
  const leer = crearLecturaCloudinary({ ...config, solicitar: async () => new Response(new Uint8Array(500000),
    { headers: { 'Content-Type': 'image/png' } }) });
  assert.equal((await leer(referencia)).length, 500000);
  let cancelado = false;
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(250001)); }, cancel() { cancelado = true; } });
  await fallo(() => crearLecturaCloudinary({ ...config, solicitar: async () => new Response(stream,
    { headers: { 'Content-Type': 'image/png' } }) })(referencia), 502);
  assert.equal(cancelado, true);
});
test('handler con adaptador Cloudinary fake no filtra firma/cabeceras ni errores fetch', async () => {
  const manejar = crearPocLogo({ verificarToken: async () => ({ sub: 'negocioA' }),
    consultarEstado: async () => 'activo', obtenerLogo: crearLecturaCloudinary({ ...config,
      solicitar: async () => { throw new Error('https://res.cloudinary.com/s--firma--/privado'); } }) });
  const respuesta = await manejar(new Request('https://poc.invalid/negocios/negocioA/logo/logo.png',
    { headers: { Authorization: 'Bearer sintetico' } }));
  assert.equal(respuesta.status, 502);
  assert.equal(respuesta.headers.get('Location'), null);
  assert.doesNotMatch(await respuesta.text(), /firma|res.cloudinary|secreto/);
});

const subidaBase = { ...config, apiKey: 'clave-sintetica',
  verificarToken: async () => ({ sub: 'negocioA' }), consultarEstado: async () => 'activo',
  validarPng: async () => true, ahora: () => 1700000000 };
const entrada = { uid: 'negocioA', token: 'sintetico', bytes: new Uint8Array([1, 2, 3]) };
test('subida aislada exige dependencias: no existe validador por defecto', () => {
  assert.throws(() => crearSubidaCloudinary({ ...subidaBase, validarPng: undefined }));
});
test('ningún rechazo auth/estado/validador/tamaño invoca proveedor', async () => {
  for (const opciones of [
    { verificarToken: async () => { throw new ErrorHttp(401); } },
    { verificarToken: async () => ({ sub: 'otro' }) },
    { verificarToken: async () => ({ sub: 'negocioA', admin: true }) },
    { consultarEstado: async () => 'suspendido' }, { consultarEstado: async () => null },
    { validarPng: async () => false }, { validarPng: async () => undefined },
    { validarPng: async () => { throw new Error('PNG corrupto'); } },
  ]) {
    let llamadas = 0;
    const subir = crearSubidaCloudinary({ ...subidaBase, ...opciones,
      solicitar: () => { llamadas++; assert.fail('No debe subir'); } });
    await assert.rejects(() => subir(entrada));
    assert.equal(llamadas, 0);
  }
  const subir = crearSubidaCloudinary({ ...subidaBase, solicitar: () => assert.fail('No debe subir') });
  await fallo(() => subir({ ...entrada, bytes: new Uint8Array(500001) }), 413);
  await fallo(() => subir({ ...entrada, bytes: new Uint8Array() }), 415);
});
test('subida fake firmada: campos exactos, namespace derivado, snapshot y solo resultado mínimo', async () => {
  const original = new Uint8Array([1, 2, 3]);
  const subir = crearSubidaCloudinary({ ...subidaBase, validarPng: async copia => {
    original[0] = 9; copia[0] = 8; return true; // Solo doble: NO demuestra PNG válido.
  }, solicitar: async (url, opciones) => {
    assert.equal(url, 'https://api.cloudinary.com/v1_1/cuenta-prueba/image/upload');
    assert.equal(opciones.redirect, 'error'); assert.equal(opciones.method, 'POST');
    const form = opciones.body;
    assert.equal(form.get('type'), 'authenticated');
    assert.equal(form.get('public_id'), referencia.publicId);
    assert.equal(form.has('upload_preset'), false);
    const cadena = 'allowed_formats=png&invalidate=true&overwrite=true&public_id=negocios/negocioA/logo/logo&timestamp=1700000000&type=authenticated';
    assert.equal(form.get('signature'), createHash('sha256').update(cadena + config.apiSecret).digest('hex'));
    assert.deepEqual(new Uint8Array(await form.get('file').arrayBuffer()), new Uint8Array([1, 2, 3]));
    return Response.json({ public_id: referencia.publicId, type: 'authenticated', resource_type: 'image',
      format: 'png', bytes: 3, secure_url: 'https://firmada.invalid' });
  } });
  assert.deepEqual(await subir({ ...entrada, bytes: original }), { publicId: referencia.publicId });
});
test('subida fake rechaza metadata inesperada y respuestas públicas o redirect', async () => {
  for (const respuesta of [new Response(null, { status: 302 }),
    Response.json({ public_id: referencia.publicId, type: 'upload', resource_type: 'image', format: 'png', bytes: 3 }),
    Response.json({ public_id: 'otro', type: 'authenticated', resource_type: 'image', format: 'png', bytes: 3 })]) {
    await fallo(() => crearSubidaCloudinary({ ...subidaBase, solicitar: async () => respuesta })(entrada), 502);
  }
});
