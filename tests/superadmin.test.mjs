// B5 + F9.5: el script asigna el claim real en el emulador de Auth y las
// reglas reales del emulador de Firestore lo respetan (DERCAS 7, 23, RN-04).
// Se ejecuta con `npm run test:b5` (emuladores auth + firestore).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initializeApp as iniciarAdmin, deleteApp as cerrarAdmin } from 'firebase-admin/app';
import { getAuth as authAdmin } from 'firebase-admin/auth';
import { getFirestore as dbAdmin, FieldValue } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, updateDoc, terminate, serverTimestamp,
} from 'firebase/firestore';
import { asignarAdmin, revocarAdmin, verAdmin, ErrorSuperadmin } from '../scripts/superadmin.mjs';

const proyecto = process.env.GCLOUD_PROJECT ?? 'demo-eventaflex';
const clave = 'Superadmin-Prueba-2026';
let admin;
let auth;
let db;

function negocio(nombre, estado = 'activo') {
  return {
    nombre, correo: `${nombre}@negocio.ec`, telefono: '0999999999', logoPath: '', clausulas: [],
    limiteProduccionDiario: 0, umbralAmarillo: 80, umbralRecurrente: 1, umbralVip: 5, estado,
    ultimoAcceso: FieldValue.serverTimestamp(), creadoEn: FieldValue.serverTimestamp(),
    consentimientos: {}, rubro: 'Decoración', categorias: [],
  };
}

async function sesion(correo, contrasena) {
  const app = initializeApp({ projectId: proyecto, apiKey: 'demo-clave' }, `c-${correo}-${Date.now()}`);
  const a = getAuth(app);
  connectAuthEmulator(a, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const [host, puerto] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  const fs = getFirestore(app);
  connectFirestoreEmulator(fs, host, Number(puerto));
  await signInWithEmailAndPassword(a, correo, contrasena);
  return {
    fs,
    uid: a.currentUser.uid,
    claims: (await a.currentUser.getIdTokenResult(true)).claims,
    cerrar: async () => { await signOut(a); await terminate(fs); await deleteApp(app); },
  };
}

before(async () => {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Ejecuta con npm run test:b5 (emuladores).');
  admin = iniciarAdmin({ projectId: proyecto }, 'b5');
  auth = authAdmin(admin);
  db = dbAdmin(admin);
  const dueno = await auth.createUser({ uid: 'negocioA', email: 'duena@negocio.ec', password: clave });
  await db.doc(`Negocios/${dueno.uid}`).set(negocio('a'));
  await db.doc(`Negocios/${dueno.uid}/Eventos/e1`).set({ clienteNombre: 'Privado' });
  await db.doc('Negocios/negocioB').set(negocio('b'));
  await db.doc('Soporte/s1').set({ negocioId: 'negocioA', nombreNegocio: 'a', mensaje: 'Ayuda', estado: 'abierto', creadoEn: FieldValue.serverTimestamp() });
});

after(async () => { await cerrarAdmin(admin); });

test('crear superadmin exige --crear y contraseña de 12+ caracteres', async () => {
  await assert.rejects(asignarAdmin({ auth, db, correo: 'jefa@eventaflex.ec' }), ErrorSuperadmin);
  await assert.rejects(
    asignarAdmin({ auth, db, correo: 'jefa@eventaflex.ec', crear: true, contrasena: 'corta' }),
    /12 caracteres/,
  );
  await assert.rejects(asignarAdmin({ auth, db, correo: 'no-es-correo' }), /correo válido/);
});

test('asigna admin: true conservando otros claims y lo informa', async () => {
  const r = await asignarAdmin({ auth, db, correo: 'Jefa@EventaFlex.ec', crear: true, contrasena: clave });
  assert.equal(r.creado, true);
  await auth.setCustomUserClaims(r.uid, { admin: true, soporte: 'nivel1' });
  await asignarAdmin({ auth, db, correo: 'jefa@eventaflex.ec' });
  const usuario = await auth.getUser(r.uid);
  assert.deepEqual(usuario.customClaims, { admin: true, soporte: 'nivel1' });
  assert.equal((await verAdmin({ auth, correo: 'jefa@eventaflex.ec' })).admin, true);
});

test('una cuenta dueña de un negocio no puede ser superadmin (RN-04)', async () => {
  await assert.rejects(asignarAdmin({ auth, db, correo: 'duena@negocio.ec' }), /dueña de un negocio/);
  assert.equal((await auth.getUser('negocioA')).customClaims?.admin, undefined);
});

test('reglas reales: el superadmin administra negocios y Soporte, nunca subcolecciones', async () => {
  const s = await sesion('jefa@eventaflex.ec', clave);
  try {
    assert.equal(s.claims.admin, true);
    const lista = await getDocs(collection(s.fs, 'Negocios'));
    assert.equal(lista.size, 2);
    // Cambio de estado con auditoría obligatoria (DERCAS v2.19).
    const auditoria = estado => ({ estado, estadoActualizadoEn: serverTimestamp(), estadoActualizadoPor: s.uid });
    await assert.rejects(updateDoc(doc(s.fs, 'Negocios/negocioB'), { estado: 'suspendido' }));
    await updateDoc(doc(s.fs, 'Negocios/negocioB'), auditoria('suspendido'));
    await updateDoc(doc(s.fs, 'Negocios/negocioB'), auditoria('activo'));
    await assert.rejects(updateDoc(doc(s.fs, 'Negocios/negocioB'), { nombre: 'Otro' }));
    await assert.rejects(getDocs(collection(s.fs, 'Negocios/negocioA/Eventos')));
    assert.equal((await getDocs(collection(s.fs, 'Soporte'))).size, 1);
    await updateDoc(doc(s.fs, 'Soporte/s1'), { estado: 'cerrado' });
  } finally {
    await s.cerrar();
  }
});

test('un dueño normal sigue aislado a su propio Negocios/{uid}', async () => {
  const s = await sesion('duena@negocio.ec', clave);
  try {
    assert.equal(s.claims.admin, undefined);
    assert.equal((await getDoc(doc(s.fs, 'Negocios/negocioA'))).data().nombre, 'a');
    await assert.rejects(getDoc(doc(s.fs, 'Negocios/negocioB')));
    await assert.rejects(getDocs(collection(s.fs, 'Negocios')));
    await assert.rejects(updateDoc(doc(s.fs, 'Negocios/negocioA'), { estado: 'suspendido' }));
  } finally {
    await s.cerrar();
  }
});

test('revocar quita el permiso y el CLI informa sin imprimir secretos', async () => {
  const script = fileURLToPath(new URL('../scripts/superadmin.mjs', import.meta.url));
  const salida = execFileSync(process.execPath, [script, 'ver', '--correo', 'jefa@eventaflex.ec'], { encoding: 'utf8' });
  assert.match(salida, /es superadministrador \(emulador\)/);
  await revocarAdmin({ auth, correo: 'jefa@eventaflex.ec' });
  const usuario = await auth.getUser((await verAdmin({ auth, correo: 'jefa@eventaflex.ec' })).uid);
  assert.deepEqual(usuario.customClaims, { soporte: 'nivel1' });
  const s = await sesion('jefa@eventaflex.ec', clave);
  try {
    await assert.rejects(getDocs(collection(s.fs, 'Negocios')));
  } finally {
    await s.cerrar();
  }
  assert.doesNotMatch(salida, new RegExp(clave));
});
