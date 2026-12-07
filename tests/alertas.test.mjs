// v2.21 (DERCAS 22.1 y 24): alerta de intentos fallidos con dobles en memoria.
// Sin red ni credenciales reales. La prueba contra el emulador está en
// alertas_emulador.test.mjs (npm run test:alertas).
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearAlertaIntentos, idAlerta, normalizarCorreo, VENTANA_ALERTA } from '../worker-poc/alertas.mjs';
import { crearWorker } from '../worker/index.mjs';

const RAIZ = 'projects/demo/databases/(default)/documents';
const AHORA = 1_800_000_000;

function adminFalso() {
  const docs = new Map();
  return {
    docs,
    nombre: r => `${RAIZ}/${r}`,
    async confirmar([e]) {
      if (e.update) {
        if (e.currentDocument?.exists === false && docs.has(e.update.name)) return false;
        docs.set(e.update.name, { ...e.update.fields, transformaciones: e.updateTransforms.map(t => t.fieldPath) });
        return [{}];
      }
      const d = docs.get(e.transform.document);
      if (!d) return false;
      d.reportes = { integerValue: String(Number(d.reportes.integerValue) + 1) };
      return [{}];
    },
  };
}
function limitador(permitidas = Infinity) {
  const llaves = [];
  return { llaves, limitar: async ({ key }) => { llaves.push(key); return { success: llaves.length <= permitidas }; } };
}
const pedir = (cuerpo, cabeceras = {}) => new Request('https://w.invalid/seguridad/alerta-intentos', {
  method: 'POST', body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7', ...cabeceras },
});

test('normaliza y valida el correo; el ID no contiene el correo y cambia cada 15 minutos', async () => {
  assert.equal(normalizarCorreo('  Ana.Vera@Ejemplo.TEST '), 'ana.vera@ejemplo.test');
  for (const malo of ['', 'sin-arroba', 'a@b', `${'x'.repeat(95)}@e.test`, 5, null, 'a b@c.test']) {
    assert.equal(normalizarCorreo(malo), null, String(malo));
  }
  const id = await idAlerta('ana@ejemplo.test', 'panel_admin', AHORA);
  assert.match(id, /^[0-9a-f]{40}$/);
  assert.ok(!id.includes('ana'));
  assert.equal(await idAlerta('ana@ejemplo.test', 'panel_admin', AHORA + 1), id);
  assert.notEqual(await idAlerta('ana@ejemplo.test', 'app_dueno_negocio', AHORA), id);
  assert.notEqual(await idAlerta('ana@ejemplo.test', 'panel_admin', AHORA + VENTANA_ALERTA), id);
});

test('crea una alerta pendiente y agrupa las repeticiones de la misma ventana', async () => {
  const admin = adminFalso(), { limitar, llaves } = limitador();
  const manejar = crearAlertaIntentos({ admin, limitar, ahora: () => AHORA });
  for (let i = 0; i < 3; i++) {
    const r = await manejar(pedir({ correo: 'Ana@Ejemplo.test', tipoAcceso: 'app_dueno_negocio' }));
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { estado: 'recibida' });
  }
  assert.equal(admin.docs.size, 1);
  const [alerta] = admin.docs.values();
  assert.equal(alerta.correo.stringValue, 'ana@ejemplo.test');
  assert.equal(alerta.tipoAcceso.stringValue, 'app_dueno_negocio');
  assert.equal(alerta.estado.stringValue, 'pendiente');
  assert.equal(alerta.reportes.integerValue, '3');
  assert.deepEqual(alerta.transformaciones, ['creadaEn', 'actualizadaEn']);
  assert.deepEqual(llaves, Array(3).fill('alerta:203.0.113.7'));
});

test('rechaza cuerpos inválidos sin escribir nada', async () => {
  const admin = adminFalso();
  const manejar = crearAlertaIntentos({ admin, limitar: limitador().limitar, ahora: () => AHORA });
  const casos = [
    [pedir('no es json'), 400],
    [pedir([]), 400],
    [pedir({ correo: 'a@ejemplo.test' }), 400],
    [pedir({ correo: 'a@ejemplo.test', tipoAcceso: 'otro' }), 400],
    [pedir({ correo: 'invalido', tipoAcceso: 'panel_admin' }), 400],
    [pedir({ correo: 'a@ejemplo.test', tipoAcceso: 'panel_admin', extra: 1 }), 400],
    [pedir({ correo: 'a@ejemplo.test', tipoAcceso: 'panel_admin', x: 'y'.repeat(2000) }), 413],
    [pedir({ correo: 'a@ejemplo.test', tipoAcceso: 'panel_admin' }, { 'Content-Type': 'text/plain' }), 415],
    [new Request('https://w.invalid/seguridad/alerta-intentos'), 405],
  ];
  for (const [solicitud, estado] of casos) assert.equal((await manejar(solicitud)).status, estado);
  assert.equal(admin.docs.size, 0);
});

test('límite por IP: al superarlo responde 429; sin binding falla cerrada (503)', async () => {
  const admin = adminFalso();
  const manejar = crearAlertaIntentos({ admin, limitar: limitador(2).limitar, ahora: () => AHORA });
  const cuerpo = { correo: 'a@ejemplo.test', tipoAcceso: 'panel_admin' };
  assert.equal((await manejar(pedir(cuerpo))).status, 202);
  assert.equal((await manejar(pedir(cuerpo))).status, 202);
  assert.equal((await manejar(pedir(cuerpo))).status, 429);
  assert.equal((await crearAlertaIntentos({ admin, ahora: () => AHORA })(pedir(cuerpo))).status, 503);
});

test('Worker: CORS solo para orígenes permitidos; la app móvil entra sin Origin', async () => {
  const worker = crearWorker({ solicitar: async () => { throw new Error('sin red en la prueba'); } });
  const env = { FIREBASE_PROJECT_ID: 'demo-eventaflex', ORIGENES_WEB: '["https://panel.ejemplo.test"]',
    LIMITE_ALERTAS: { limit: async () => ({ success: true }) } };
  const preflight = origen => new Request('https://w.invalid/seguridad/alerta-intentos', { method: 'OPTIONS',
    headers: { Origin: origen, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  const ok = await worker.fetch(preflight('https://panel.ejemplo.test'), env);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://panel.ejemplo.test');
  assert.equal((await worker.fetch(preflight('https://otro.ejemplo.test'), env)).status, 403);
  assert.equal((await worker.fetch(new Request('https://w.invalid/seguridad/alerta-intentos?x=1', { method: 'POST' }), env)).status, 404);
  // Sin credenciales de servidor configuradas la ruta no escribe y responde 503.
  const sinCredenciales = await worker.fetch(pedir({ correo: 'a@ejemplo.test', tipoAcceso: 'app_dueno_negocio' }), env);
  assert.equal(sinCredenciales.status, 503);
});
