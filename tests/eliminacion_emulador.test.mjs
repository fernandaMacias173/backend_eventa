// B4 contra los emuladores de Firestore y Auth (npm run test:b4): el cliente
// REST administrativo real (consulta de descendientes, commit con
// precondiciones y accounts:delete). Cloudinary y la firma del token se
// sustituyen por dobles; nunca se usan proyectos ni datos reales.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { crearEliminacion } from '../worker-poc/eliminacion.mjs';
import { crearFirebaseAdmin } from '../worker-poc/firebase_admin.mjs';

const proyecto = 'demo-eventaflex';
let app, auth, db;

before(async () => {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST,
    'Ejecuta con npm run test:b4 (emuladores).');
  app = initializeApp({ projectId: proyecto }, 'b4');
  auth = getAuth(app);
  db = getFirestore(app);
});
after(async () => { if (app) await deleteApp(app); });

async function sembrar(uid) {
  await auth.createUser({ uid, email: `${uid}@ejemplo.test`, password: 'clave-sintetica-123' });
  await db.doc(`Negocios/${uid}`).set({ nombre: `Negocio ${uid}`, estado: 'activo' });
  await db.doc(`Negocios/${uid}/Clientes/c1`).set({ nombre: 'Cliente sintético' });
  await db.doc(`Negocios/${uid}/Inventario/i1`).set({ nombre: 'Silla' });
  await db.doc(`Negocios/${uid}/Eventos/e1`).set({ estado: 'confirmado' });
  await db.doc(`Negocios/${uid}/Eventos/e1/Gastos/g1`).set({ concepto: 'Harina' });
  await db.doc(`Negocios/${uid}/Recordatorios/r1`).set({ titulo: 'Llamar' });
  await db.doc(`Soporte/${uid}-t1`).set({ negocioId: uid, mensaje: 'Consulta' });
  // Muchos documentos: obliga a varios lotes.
  const lote = db.batch();
  for (let i = 0; i < 450; i++) lote.set(db.doc(`Negocios/${uid}/Clientes/x${i}`), { nombre: 'C' });
  await lote.commit();
}

test('emuladores: borrado total del dueño con lotes, Soporte y Auth al final; el otro negocio intacto', async () => {
  await sembrar('duenoA');
  await sembrar('duenoB');
  const admin = crearFirebaseAdmin({
    proyecto, obtenerToken: async () => 'owner', // el emulador acepta "owner" como credencial administrativa
    firestoreBase: `http://${process.env.FIRESTORE_EMULATOR_HOST}`,
    authBase: `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com`,
  });
  const imagenes = [];
  const manejar = crearEliminacion({
    verificarToken: async () => ({ sub: 'duenoA', auth_time: Math.floor(Date.now() / 1000) - 30 }),
    admin, borrarImagenes: async p => { imagenes.push(p.prefijo); return { parcial: false }; },
  });
  let cuerpo, llamadas = 0;
  do {
    const r = await manejar(new Request('https://w.invalid/cuenta/eliminar', {
      method: 'POST', headers: { Authorization: 'Bearer sintetico' } }));
    assert.equal(r.status, 200);
    cuerpo = await r.json();
    llamadas++;
  } while (cuerpo.estado !== 'completada' && llamadas < 20);
  assert.equal(cuerpo.estado, 'completada');

  // Nada del dueño A en Firestore ni en Auth.
  assert.equal((await db.doc('Negocios/duenoA').get()).exists, false);
  assert.equal((await db.collection('Negocios/duenoA/Clientes').count().get()).data().count, 0);
  assert.equal((await db.doc('Negocios/duenoA/Eventos/e1/Gastos/g1').get()).exists, false);
  assert.equal((await db.collection('Soporte').where('negocioId', '==', 'duenoA').get()).size, 0);
  await assert.rejects(auth.getUser('duenoA'), e => e.code === 'auth/user-not-found');
  assert.ok(imagenes.includes('eventaflex/logos/duenoA_') && imagenes.includes('negocios/duenoA/'));

  // Registro anónimo con solo los campos del DERCAS 22.1.
  const control = (await db.doc('Eliminaciones/duenoA').get()).data();
  assert.deepEqual(Object.keys(control).sort(), ['actualizadoEn', 'estado', 'intentos', 'paso', 'solicitadaEn']);
  assert.equal(control.estado, 'completada');
  assert.equal(control.paso, 'auth');
  assert.equal(control.intentos, llamadas);

  // El negocio B no se tocó.
  assert.equal((await db.doc('Negocios/duenoB').get()).exists, true);
  assert.equal((await db.collection('Negocios/duenoB/Clientes').count().get()).data().count, 451);
  assert.equal((await db.doc('Soporte/duenoB-t1').get()).exists, true);
  assert.equal((await auth.getUser('duenoB')).uid, 'duenoB');
});
