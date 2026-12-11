// v2.27: verificación previa a "Recuperar por WhatsApp", con dobles en
// memoria. El número de soporte de la prueba es ficticio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearVerificacionNegocio, variantesTelefono, MENSAJE_SOLICITUD } from '../worker-poc/verificacion_negocio.mjs';
import { crearWorker } from '../worker/index.mjs';

const RAIZ = 'projects/demo/databases/(default)/documents';
const WHATSAPP = '593900000000';
const AHORA = 1_800_000_000;

function entorno({ estado = 'activo', telefono = '0991234567', eliminacion, limiteOk = true } = {}) {
  const docs = new Map([[`${RAIZ}/Negocios/n1`, { campos: {
    nombre: { stringValue: 'Dulces Ana' }, estado: { stringValue: estado },
    telefono: { stringValue: telefono }, correo: { stringValue: 'ana@ejemplo.test' } } }]]);
  if (eliminacion) docs.set(`${RAIZ}/Eliminaciones/n1`, { campos: { estado: { stringValue: eliminacion } } });
  const escrituras = [], consultas = [], limites = [];
  const admin = {
    nombre: r => `${RAIZ}/${r}`,
    async obtener(r) { return docs.get(`${RAIZ}/${r}`) ?? null; },
    async buscarUsuario({ correo }) { return correo === 'ana@ejemplo.test' ? { uid: 'n1', correo, admin: false, deshabilitado: false } : null; },
    async negociosPorTelefono(v) {
      consultas.push(v);
      const n = docs.get(`${RAIZ}/Negocios/n1`);
      return v.includes(n.campos.telefono.stringValue) ? [{ uid: 'n1', campos: n.campos }] : [];
    },
    async confirmar([e]) {
      if (docs.has(e.update.name)) return false;
      docs.set(e.update.name, { campos: e.update.fields });
      escrituras.push(e);
      return [{}];
    },
  };
  const manejar = crearVerificacionNegocio({ admin, whatsapp: WHATSAPP, ahora: () => AHORA,
    limitar: async ({ key }) => { limites.push(key); return { success: limiteOk }; } });
  return { manejar, escrituras, consultas, limites, docs };
}
const pedir = dato => new Request('https://w.invalid/cuenta/verificar-negocio', {
  method: 'POST', body: JSON.stringify({ dato }),
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.5' },
});

test('variantes de teléfono ecuatoriano: 0, 593, +593 y con espacios', () => {
  const v = variantesTelefono('099 123 4567');
  for (const x of ['099 123 4567', '0991234567', '593991234567', '+593991234567', '+593 99 123 4567']) assert.ok(v.includes(x), x);
  assert.ok(variantesTelefono('+593991234567').includes('0991234567'));
  assert.ok(variantesTelefono('593991234567').length <= 10);
  for (const malo of ['123', 'abc4567890', 5, '0'.repeat(30)]) assert.equal(variantesTelefono(malo), null, String(malo));
});

test('por correo o por teléfono: solo { existe, whatsapp }, sin el nombre ni otros datos', async () => {
  for (const dato of ['ANA@ejemplo.test', '+593 99 123 4567']) {
    const { manejar, escrituras } = entorno();
    const r = await manejar(pedir(dato));
    assert.equal(r.status, 200);
    const cuerpo = await r.json();
    assert.deepEqual(cuerpo, { existe: true, whatsapp: WHATSAPP }, dato);
    assert.ok(!JSON.stringify(cuerpo).includes('Dulces'));
    assert.equal(escrituras.length, 1);
  }
});

test('la solicitud de Soporte queda enlazada al negocio, crítica y una sola por día', async () => {
  const { manejar, escrituras } = entorno();
  await manejar(pedir('ana@ejemplo.test'));
  await manejar(pedir('0991234567'));
  assert.equal(escrituras.length, 1, 'la repetición del mismo día no duplica');
  const f = escrituras[0].update.fields;
  assert.equal(f.negocioId.stringValue, 'n1');
  assert.equal(f.nombreNegocio.stringValue, 'Dulces Ana');
  assert.equal(f.origen.stringValue, 'recuperacion_whatsapp');
  assert.equal(f.categoria.stringValue, 'acceso');
  assert.equal(f.prioridad.stringValue, 'critica');
  assert.equal(f.estado.stringValue, 'abierto');
  assert.equal(f.mensaje.stringValue, MENSAJE_SOLICITUD);
  assert.equal(f.telefonoContacto.stringValue, '0991234567');
  assert.deepEqual(escrituras[0].updateTransforms.map(t => t.fieldPath), ['creadoEn', 'actualizadoEn']);
});

test('sin negocio, suspendido o en borrado: { existe: false }, sin número ni solicitud', async () => {
  for (const [opciones, dato] of [[{}, 'nadie@ejemplo.test'], [{}, '0987654321'],
    [{ estado: 'suspendido' }, 'ana@ejemplo.test'], [{ eliminacion: 'en_curso' }, '0991234567']]) {
    const { manejar, escrituras } = entorno(opciones);
    const r = await manejar(pedir(dato));
    assert.deepEqual(await r.json(), { existe: false }, dato);
    assert.equal(escrituras.length, 0);
  }
});

test('límite por IP, cuerpo estricto y sin número configurado falla cerrado', async () => {
  const limitado = entorno({ limiteOk: false });
  assert.equal((await limitado.manejar(pedir('ana@ejemplo.test'))).status, 429);
  assert.deepEqual(limitado.limites, ['verificar:203.0.113.5']);
  const { manejar } = entorno();
  for (const dato of ['', 'no-es-correo@', 'abc', 42]) assert.equal((await manejar(pedir(dato))).status, 400, String(dato));
  const extra = new Request('https://w.invalid/x', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dato: 'ana@ejemplo.test', otro: 1 }) });
  assert.equal((await manejar(extra)).status, 400);
  const sinNumero = crearVerificacionNegocio({ admin: {}, limitar: async () => ({ success: true }) });
  assert.equal((await sinNumero(pedir('ana@ejemplo.test'))).status, 503);
});

test('Worker: la ruta rechaza navegadores (solo app móvil)', async () => {
  const w = crearWorker({ solicitar: async () => new Response('{}', { status: 500 }) });
  const r = await w.fetch(new Request('https://w.invalid/cuenta/verificar-negocio', { method: 'POST',
    headers: { Origin: 'https://eventaflex.web.app', 'Content-Type': 'application/json' }, body: '{}' }), {});
  assert.equal(r.status, 403);
});
