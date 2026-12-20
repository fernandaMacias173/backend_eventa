// v2.30 (DERCAS 24.3): sesión de la App Web con dobles en memoria. Sin red ni
// credenciales reales; el recorrido con Auth y reglas está en sesion_web_emulador.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearSesionWeb, MAX_ANTIGUEDAD_LOGIN } from '../worker-poc/sesion_web.mjs';
import { crearFirmanteSesionWeb } from '../worker-poc/google_oauth.mjs';
import { ErrorHttp } from '../worker-poc/token.mjs';
import { crearWorker } from '../worker/index.mjs';
import { crearCuentaSintetica } from './fixtures/cuenta_servicio_sintetica.mjs';

const AHORA = 1_800_000_000;
const WHATSAPP = '593900000000';
function entorno({ estado = 'activo', accesoWeb = true, negocio = true, eliminacion, usuario = {}, sesion = {},
  whatsapp = WHATSAPP, permitido = true, conLimite = true } = {}) {
  const firmados = [], limites = [];
  const docs = {
    'Negocios/a': negocio ? { campos: { estado: { stringValue: estado }, nombre: { stringValue: 'Negocio privado' },
      ...(accesoWeb === null ? {} : { accesoWeb: typeof accesoWeb === 'boolean'
        ? { booleanValue: accesoWeb } : { stringValue: accesoWeb } }) } } : null,
    'Eliminaciones/a': eliminacion ? { campos: { estado: { stringValue: eliminacion } } } : null,
  };
  const manejar = crearSesionWeb({
    verificarToken: async t => {
      if (t !== 'valido') throw new ErrorHttp(401);
      return { sub: 'a', auth_time: AHORA - 5, firebase: { sign_in_provider: 'password' }, ...sesion };
    },
    admin: { obtener: async r => docs[r] ?? null,
      buscarUsuario: async () => usuario && { uid: 'a', admin: false, deshabilitado: false, ...usuario } },
    firmarSesion: async uid => { firmados.push(uid); return 'token-web'; },
    limitar: conLimite ? async ({ key }) => { limites.push(key); return { success: permitido }; } : undefined,
    whatsapp, ahora: () => AHORA,
  });
  return { manejar, firmados, limites };
}
const pedir = (token = 'valido', method = 'POST') => new Request('https://w.invalid/cuenta/sesion-web', {
  method, headers: { 'CF-Connecting-IP': '203.0.113.9', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });

test('negocio activo con accesoWeb: entrega la sesión web', async () => {
  const e = entorno();
  const r = await e.manejar(pedir());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { estado: 'autorizada', token: 'token-web' });
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(e.firmados, ['a']);
  assert.deepEqual(e.limites, ['sesion-web:203.0.113.9']);
  assert.equal((await entorno({ eliminacion: 'fallida' }).manejar(pedir())).status, 200);
});

test('sin acceso pagado, suspendido o en borrado: 403 con motivo, sin sesión ni datos', async () => {
  for (const [opciones, esperado] of [
    [{ accesoWeb: null }, { error: 'sin_acceso_web', whatsapp: WHATSAPP }],
    [{ accesoWeb: false }, { error: 'sin_acceso_web', whatsapp: WHATSAPP }],
    [{ accesoWeb: 'true' }, { error: 'sin_acceso_web', whatsapp: WHATSAPP }],
    [{ estado: 'suspendido' }, { error: 'suspendido', whatsapp: WHATSAPP }],
    [{ estado: 'suspendido', accesoWeb: false }, { error: 'suspendido', whatsapp: WHATSAPP }],
    [{ eliminacion: 'en_proceso' }, { error: 'en_eliminacion' }],
    [{ negocio: false }, { error: 'sin_negocio' }],
    [{ accesoWeb: false, whatsapp: null }, { error: 'sin_acceso_web' }],
  ]) {
    const e = entorno(opciones);
    const r = await e.manejar(pedir());
    assert.equal(r.status, 403, JSON.stringify(opciones));
    assert.deepEqual(await r.json(), esperado);
    assert.equal(e.firmados.length, 0);
  }
});

test('rechaza superadmin, deshabilitados, tokens viejos o de otro proveedor, método y exceso', async () => {
  for (const [opciones, estado] of [
    [{ sesion: { admin: true } }, 403], [{ usuario: { admin: true } }, 403],
    [{ usuario: { deshabilitado: true } }, 403], [{ usuario: null }, 403],
    [{ sesion: { auth_time: AHORA - MAX_ANTIGUEDAD_LOGIN - 1 } }, 401],
    [{ sesion: { firebase: { sign_in_provider: 'custom' } } }, 401], [{ sesion: { firebase: undefined } }, 401],
    [{ permitido: false }, 429], [{ conLimite: false }, 503],
  ]) {
    const e = entorno(opciones);
    assert.equal((await e.manejar(pedir())).status, estado, JSON.stringify(opciones));
    assert.equal(e.firmados.length, 0);
  }
  assert.equal((await entorno().manejar(pedir(null))).status, 401);
  assert.equal((await entorno().manejar(pedir('falso'))).status, 401);
  assert.equal((await entorno().manejar(pedir('valido', 'GET'))).status, 405);
});

test('el token firmado solo lleva canal web, vence en 5 minutos y su firma es válida', async () => {
  const cuenta = await crearCuentaSintetica();
  const firmar = crearFirmanteSesionWeb({ ...cuenta, ahora: () => AHORA * 1000 });
  const [c, d, f] = (await firmar('a')).split('.');
  const datos = JSON.parse(Buffer.from(d, 'base64url'));
  assert.deepEqual(datos, { iss: cuenta.correo, sub: cuenta.correo,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: AHORA, exp: AHORA + 300, uid: 'a', claims: { canal: 'web' } });
  assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cuenta.publica, Buffer.from(f, 'base64url'), Buffer.from(`${c}.${d}`)));
  await assert.rejects(firmar('no/valido'));
  assert.throws(() => crearFirmanteSesionWeb({ correo: 'x', clavePrivada: 'y' }));
});

test('ruta del Worker: origen nuevo autorizado en wrangler.json, sin Origin u otro sitio 403, falla cerrada', async () => {
  const { ORIGENES_WEB } = JSON.parse(readFileSync('wrangler.json', 'utf8')).vars;
  const w = crearWorker({ solicitar: async () => new Response('{}', { status: 500 }) });
  const llamar = (method, headers, url = 'https://w.invalid/cuenta/sesion-web') =>
    w.fetch(new Request(url, { method, headers }), { ORIGENES_WEB });
  const app = 'https://eventaflex-app.web.app';
  const pre = await llamar('OPTIONS', { Origin: app, 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization' });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), app);
  assert.equal((await llamar('POST', {})).status, 403);
  assert.equal((await llamar('POST', { Origin: 'https://otro.invalid' })).status, 403);
  assert.equal((await llamar('POST', { Origin: app }, 'https://w.invalid/cuenta/sesion-web?x=1')).status, 404);
  // Sin cuenta de servicio configurada: nunca entrega sesión.
  assert.equal((await llamar('POST', { Origin: app, Authorization: 'Bearer x.y.z' })).status, 503);
  // El panel del superadmin conserva su acceso.
  assert.equal((await llamar('OPTIONS', { Origin: 'https://eventaflex.web.app', 'Access-Control-Request-Method': 'POST' },
    'https://w.invalid/admin/soporte')).status, 204);
});
