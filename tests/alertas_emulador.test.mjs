// v2.21 contra el emulador de Firestore (npm run test:alertas): el cliente REST
// administrativo real crea la alerta y agrupa repeticiones con increment.
// Nunca se usan proyectos ni datos reales.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { crearAlertaIntentos } from '../worker-poc/alertas.mjs';
import { crearFirebaseAdmin } from '../worker-poc/firebase_admin.mjs';

const proyecto = 'demo-eventaflex';
let app, db;
before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Ejecuta con npm run test:alertas (emulador).');
  app = initializeApp({ projectId: proyecto }, 'alertas');
  db = getFirestore(app);
});
after(async () => { if (app) await deleteApp(app); });

test('emulador: una alerta pendiente por correo y ventana; las repeticiones suman reportes', async () => {
  const admin = crearFirebaseAdmin({
    proyecto, obtenerToken: async () => 'owner',
    firestoreBase: `http://${process.env.FIRESTORE_EMULATOR_HOST}`,
  });
  const manejar = crearAlertaIntentos({ admin, limitar: async () => ({ success: true }), ahora: () => 1_800_000_000 });
  const enviar = () => manejar(new Request('https://w.invalid/seguridad/alerta-intentos', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
    body: JSON.stringify({ correo: 'Intento@Ejemplo.test', tipoAcceso: 'panel_admin' }),
  }));
  for (let i = 0; i < 3; i++) assert.equal((await enviar()).status, 202);

  const alertas = await db.collection('AlertasSeguridad').get();
  assert.equal(alertas.size, 1);
  const datos = alertas.docs[0].data();
  assert.deepEqual(Object.keys(datos).sort(), ['actualizadaEn', 'correo', 'creadaEn', 'estado', 'reportes', 'tipoAcceso']);
  assert.equal(datos.correo, 'intento@ejemplo.test');
  assert.equal(datos.tipoAcceso, 'panel_admin');
  assert.equal(datos.estado, 'pendiente');
  assert.equal(datos.reportes, 3);
  assert.ok(datos.creadaEn.toMillis() > 0 && datos.actualizadaEn.toMillis() >= datos.creadaEn.toMillis());
});
