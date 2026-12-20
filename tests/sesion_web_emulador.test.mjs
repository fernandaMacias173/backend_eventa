// v2.30 (DERCAS 24.3): recorrido real en los emuladores (npm run test:web):
// contraseña → Worker → sesión web → renovación del token → reglas.
// Doble único: la firma del ID token (el emulador de Auth no firma).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { crearSesionWeb } from '../worker-poc/sesion_web.mjs';
import { crearFirebaseAdmin } from '../worker-poc/firebase_admin.mjs';
import { crearFirmanteSesionWeb } from '../worker-poc/google_oauth.mjs';
import { crearCuentaSintetica } from './fixtures/cuenta_servicio_sintetica.mjs';

const proyecto = 'demo-eventaflex';
const decodificar = t => JSON.parse(Buffer.from(t.split('.')[1], 'base64url'));
let app, db, manejar;
const authUrl = r => `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/${r}?key=sintetica`;
async function json(url, cuerpo) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
}
const entrar = async uid => (await json(authUrl('identitytoolkit.googleapis.com/v1/accounts:signInWithPassword'),
  { email: `${uid}@ejemplo.test`, password: 'clave-sintetica-123', returnSecureToken: true })).idToken;
const pedirSesion = async uid => manejar(new Request('https://w.invalid/cuenta/sesion-web', {
  method: 'POST', headers: { Authorization: `Bearer ${await entrar(uid)}` } }));
// Lectura como cliente: pasa por las reglas.
const leer = async (token, ruta) => (await fetch(
  `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${proyecto}/databases/(default)/documents/${ruta}`,
  { headers: { Authorization: `Bearer ${token}` } })).status;

before(async () => {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST, 'Ejecuta con npm run test:web.');
  app = initializeApp({ projectId: proyecto }, 'web');
  db = getFirestore(app);
  for (const [uid, campos] of Object.entries({ pagado: { estado: 'activo', accesoWeb: true },
    gratis: { estado: 'activo' }, parado: { estado: 'suspendido', accesoWeb: true } })) {
    await getAuth(app).createUser({ uid, email: `${uid}@ejemplo.test`, password: 'clave-sintetica-123' });
    await db.doc(`Negocios/${uid}`).set(campos);
    await db.doc(`Negocios/${uid}/Clientes/c`).set({ nombre: 'Cliente sintético' });
  }
  manejar = crearSesionWeb({
    verificarToken: async t => decodificar(t),
    admin: crearFirebaseAdmin({ proyecto, obtenerToken: async () => 'owner',
      firestoreBase: `http://${process.env.FIRESTORE_EMULATOR_HOST}`,
      authBase: `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com` }),
    firmarSesion: crearFirmanteSesionWeb(await crearCuentaSintetica()),
    limitar: async () => ({ success: true }), whatsapp: '593900000000',
  });
});
after(async () => { if (app) await deleteApp(app); });

test('cliente con acceso: la marca web sobrevive a la renovación y el corte es inmediato', async () => {
  const r = await pedirSesion('pagado');
  assert.equal(r.status, 200);
  const sesion = await json(authUrl('identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken'),
    { token: (await r.json()).token, returnSecureToken: true });
  assert.equal(decodificar(sesion.idToken).canal, 'web');
  const renovada = await json(authUrl('securetoken.googleapis.com/v1/token'),
    { grant_type: 'refresh_token', refresh_token: sesion.refreshToken });
  assert.equal(decodificar(renovada.id_token).canal, 'web');
  assert.equal(decodificar(renovada.id_token).sub ?? decodificar(renovada.id_token).user_id, 'pagado');

  for (const t of [sesion.idToken, renovada.id_token]) {
    assert.equal(await leer(t, 'Negocios/pagado'), 200);
    assert.equal(await leer(t, 'Negocios/pagado/Clientes/c'), 200);
    assert.equal(await leer(t, 'Negocios/gratis/Clientes/c'), 403);
  }
  const movil = await entrar('pagado');
  await db.doc('Negocios/pagado').update({ accesoWeb: false });
  assert.equal(await leer(renovada.id_token, 'Negocios/pagado'), 403);
  assert.equal(await leer(renovada.id_token, 'Negocios/pagado/Clientes/c'), 403);
  assert.equal(await leer(movil, 'Negocios/pagado/Clientes/c'), 200);
  await db.doc('Negocios/pagado').update({ accesoWeb: true, estado: 'suspendido' });
  assert.equal(await leer(renovada.id_token, 'Negocios/pagado/Clientes/c'), 403);
});

test('sin acceso pagado o suspendido: el Worker no entrega sesión', async () => {
  for (const [uid, error] of [['gratis', 'sin_acceso_web'], ['parado', 'suspendido']]) {
    const r = await pedirSesion(uid);
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { error, whatsapp: '593900000000' });
  }
});
