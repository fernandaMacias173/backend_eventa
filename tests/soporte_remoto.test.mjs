// v2.27 (DERCAS 7.4, 22.1, 23 y 24): soporte técnico remoto con dobles en
// memoria. Sin red ni credenciales reales: no verifica Identity Toolkit real.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crearSoporteRemoto, generarCodigo, hashCodigo, idBloqueo, normalizarCodigo,
  MAX_INTENTOS_CODIGO, VIGENCIA_CODIGO,
} from '../worker-poc/soporte_remoto.mjs';
import { crearWorker } from '../worker/index.mjs';

const RAIZ = 'projects/demo/databases/(default)/documents';
const AHORA = 1_800_000_000;
const UID = 'negocioA';
const ALERTA = 'a'.repeat(40);

function entorno({ admin = true, negocioEstado = 'activo', eliminacion, usuarioAdmin = false } = {}) {
  const docs = new Map(), usuarios = new Map(), auditoria = [], cambiosAuth = [];
  let version = 0;
  const guardar = (ruta, campos) => docs.set(`${RAIZ}/${ruta}`, { campos, actualizado: `v${++version}` });
  guardar(`Negocios/${UID}`, { estado: { stringValue: negocioEstado }, correo: { stringValue: 'ana@ejemplo.test' } });
  if (eliminacion) guardar(`Eliminaciones/${UID}`, { estado: { stringValue: eliminacion } });
  guardar(`AlertasSeguridad/${ALERTA}`, {
    estado: { stringValue: 'pendiente' }, correo: { stringValue: 'ana@ejemplo.test' }, tipoAcceso: { stringValue: 'app_dueno_negocio' },
  });
  usuarios.set(UID, { uid: UID, correo: 'ana@ejemplo.test', admin: usuarioAdmin, deshabilitado: false });
  usuarios.set('otro', { uid: 'otro', correo: 'ocupado@ejemplo.test', admin: false, deshabilitado: false });

  const fake = {
    docs, usuarios, auditoria, cambiosAuth,
    nombre: r => `${RAIZ}/${r}`,
    async obtener(ruta) { return docs.get(`${RAIZ}/${ruta}`) ?? null; },
    async confirmar(escrituras) {
      // Atómico: si una precondición falla, no se aplica nada.
      for (const e of escrituras) {
        const nombre = e.update?.name ?? e.delete ?? e.transform?.document;
        const actual = docs.get(nombre);
        const c = e.currentDocument;
        if (c?.exists === false && actual) return false;
        if (c?.exists === true && !actual) return false;
        if (c?.updateTime && actual?.actualizado !== c.updateTime) return false;
      }
      for (const e of escrituras) {
        if (e.delete) { docs.delete(e.delete); continue; }
        const nombre = e.update?.name ?? e.transform.document;
        const previo = e.update && !e.updateMask ? {} : { ...(docs.get(nombre)?.campos ?? {}) };
        Object.assign(previo, e.update?.fields ?? {});
        for (const t of [...(e.updateTransforms ?? []), ...(e.transform?.fieldTransforms ?? [])]) {
          if (t.setToServerValue) previo[t.fieldPath] = { timestampValue: new Date(AHORA * 1000).toISOString() };
          if (t.increment) previo[t.fieldPath] = { integerValue: String(Number(previo[t.fieldPath]?.integerValue ?? 0) + 1) };
        }
        docs.set(nombre, { campos: previo, actualizado: `v${++version}` });
        if (nombre.includes('/AuditoriaSoporte/')) auditoria.push(previo.accion.stringValue);
      }
      return [{}];
    },
    async buscarUsuario({ uid, correo }) {
      if (uid) return usuarios.get(uid) ?? null;
      return [...usuarios.values()].find(u => u.correo === correo) ?? null;
    },
    async actualizarUsuario(uid, cambios) {
      if (cambios.email && [...usuarios.values()].some(u => u.correo === cambios.email)) return 'correo_en_uso';
      cambiosAuth.push({ uid, ...cambios });
      if (cambios.email) usuarios.get(uid).correo = cambios.email;
      return true;
    },
  };
  const limites = [];
  const soporte = crearSoporteRemoto({
    verificarToken: async t => {
      if (t !== 'valido') throw Object.assign(new Error(), { estado: 401 });
      return { sub: 'super1', admin };
    },
    admin: fake,
    limitar: async ({ key }) => { limites.push(key); return { success: true }; },
    ahora: () => AHORA,
  });
  return { soporte, fake, limites };
}
const pedir = (ruta, cuerpo, cabeceras = {}) => new Request(`https://w.invalid${ruta}`, {
  method: 'POST', body: JSON.stringify(cuerpo),
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...cabeceras },
});
const accion = cuerpo => pedir('/admin/soporte', cuerpo, { Authorization: 'Bearer valido' });

test('el código tiene 8 símbolos legibles y se normaliza lo que escribe el dueño', () => {
  for (let i = 0; i < 50; i++) assert.match(generarCodigo(), /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(normalizarCodigo(' k7pm-3qxd '), 'K7PM3QXD');
  for (const malo of ['K7PM3QX', 'K7PM3QXD9', 'K7PM-3Q0D', 'K7PM-3Q1D', 5, null]) assert.equal(normalizarCodigo(malo), null, String(malo));
});

test('solo el superadmin usa /admin/soporte', async () => {
  const sinAdmin = entorno({ admin: false });
  assert.equal((await sinAdmin.soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: UID }))).status, 403);
  const e = entorno();
  const sinToken = pedir('/admin/soporte', { accion: 'recuperacion', negocioId: UID });
  assert.equal((await e.soporte.accionAdmin(sinToken)).status, 401);
  assert.equal((await e.soporte.accionAdmin(accion({ accion: 'otra', negocioId: UID }))).status, 400);
  assert.equal((await e.soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: 'no/valido' }))).status, 400);
  assert.equal((await e.soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: 'noExiste' }))).status, 404);
  assert.equal(e.fake.auditoria.length, 0);
});

test('no actúa sobre negocios en borrado ni sobre cuentas de superadmin', async () => {
  for (const e of [entorno({ eliminacion: 'en_curso' }), entorno({ usuarioAdmin: true })]) {
    for (const a of ['recuperacion', 'desbloquear', 'resincronizar']) {
      assert.equal((await e.soporte.accionAdmin(accion({ accion: a, negocioId: UID }))).status, 409, a);
    }
  }
});

test('recuperación: el admin ve el código; el dueño lo canjea una sola vez y elige su clave', async () => {
  const { soporte, fake } = entorno();
  const r = await soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: UID }));
  assert.equal(r.status, 200);
  const { codigo, venceEn } = await r.json();
  assert.equal(Date.parse(venceEn) / 1000, AHORA + VIGENCIA_CODIGO);
  const control = fake.docs.get(`${RAIZ}/Recuperaciones/${UID}`).campos;
  // Se guarda solo el hash, nunca el código.
  assert.equal(control.codigoHash.stringValue, await hashCodigo(UID, normalizarCodigo(codigo)));
  assert.ok(!JSON.stringify(control).includes(codigo.replace('-', '')));
  assert.deepEqual(fake.auditoria, ['recuperacion']);

  const canje = await soporte.recuperar(pedir('/cuenta/recuperar',
    { correo: 'ANA@ejemplo.test', codigo: codigo.toLowerCase(), clave: 'nueva-clave' }));
  assert.equal(canje.status, 200);
  assert.deepEqual(fake.cambiosAuth, [{ uid: UID, password: 'nueva-clave', validSince: String(AHORA) }]);
  assert.equal(fake.docs.has(`${RAIZ}/Recuperaciones/${UID}`), false);
  assert.deepEqual(fake.auditoria, ['recuperacion', 'recuperacion_usada']);
  // Segundo uso del mismo código: rechazado.
  const otra = await soporte.recuperar(pedir('/cuenta/recuperar', { correo: 'ana@ejemplo.test', codigo, clave: 'otra-clave' }));
  assert.equal(otra.status, 400);
  assert.equal(fake.cambiosAuth.length, 1);
});

test('recuperación: respuesta única para correo inexistente, código malo, vencido o agotado', async () => {
  const { soporte, fake } = entorno();
  const { codigo } = await (await soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: UID }))).json();
  const respuestas = [];
  respuestas.push(await soporte.recuperar(pedir('/cuenta/recuperar', { correo: 'nadie@ejemplo.test', codigo, clave: 'clave-123' })));
  for (let i = 0; i < MAX_INTENTOS_CODIGO; i++) {
    respuestas.push(await soporte.recuperar(pedir('/cuenta/recuperar', { correo: 'ana@ejemplo.test', codigo: 'ZZZZ-ZZZZ', clave: 'clave-123' })));
  }
  for (const r of respuestas) {
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'codigo_invalido' });
  }
  // Tras 5 fallos el código se borra: ni el correcto sirve ya.
  assert.equal(fake.docs.has(`${RAIZ}/Recuperaciones/${UID}`), false);
  assert.equal((await soporte.recuperar(pedir('/cuenta/recuperar', { correo: 'ana@ejemplo.test', codigo, clave: 'clave-123' }))).status, 400);

  const vencido = entorno();
  const { codigo: c2 } = await (await vencido.soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: UID }))).json();
  vencido.fake.docs.get(`${RAIZ}/Recuperaciones/${UID}`).campos.venceEn = { timestampValue: new Date((AHORA - 1) * 1000).toISOString() };
  assert.equal((await vencido.soporte.recuperar(pedir('/cuenta/recuperar', { correo: 'ana@ejemplo.test', codigo: c2, clave: 'clave-123' }))).status, 400);
  assert.equal(vencido.fake.cambiosAuth.length, 0);
});

test('recuperación: un negocio suspendido no canjea; clave corta o campos extra se rechazan', async () => {
  const e = entorno();
  const { codigo } = await (await e.soporte.accionAdmin(accion({ accion: 'recuperacion', negocioId: UID }))).json();
  e.fake.docs.get(`${RAIZ}/Negocios/${UID}`).campos.estado = { stringValue: 'suspendido' };
  assert.equal((await e.soporte.recuperar(pedir('/cuenta/recuperar', { correo: 'ana@ejemplo.test', codigo, clave: 'clave-123' }))).status, 400);
  for (const cuerpo of [
    { correo: 'ana@ejemplo.test', codigo, clave: '12345' },
    // Mínimo de 8, igual que la política de contraseñas de Firebase Auth.
    { correo: 'ana@ejemplo.test', codigo, clave: '1234567' },
    { correo: 'ana@ejemplo.test', codigo, clave: 'clave-123', extra: 1 },
    { correo: 'ana@ejemplo.test', codigo },
  ]) assert.equal((await e.soporte.recuperar(pedir('/cuenta/recuperar', cuerpo))).status, 400);
  assert.equal(e.fake.cambiosAuth.length, 0);
});

test('correo: cambia Auth y Negocios.correo; rechaza uno en uso o el mismo', async () => {
  const { soporte, fake } = entorno();
  assert.equal((await soporte.accionAdmin(accion({ accion: 'correo', negocioId: UID, correo: 'ocupado@ejemplo.test' }))).status, 409);
  assert.equal((await soporte.accionAdmin(accion({ accion: 'correo', negocioId: UID, correo: 'ana@ejemplo.test' }))).status, 409);
  assert.equal((await soporte.accionAdmin(accion({ accion: 'correo', negocioId: UID, correo: 'no-es-correo' }))).status, 400);
  const r = await soporte.accionAdmin(accion({ accion: 'correo', negocioId: UID, correo: ' Nuevo@Ejemplo.test ' }));
  assert.equal(r.status, 200);
  assert.deepEqual(fake.cambiosAuth, [{ uid: UID, email: 'nuevo@ejemplo.test', emailVerified: false }]);
  const negocio = fake.docs.get(`${RAIZ}/Negocios/${UID}`).campos;
  assert.equal(negocio.correo.stringValue, 'nuevo@ejemplo.test');
  assert.equal(negocio.estado.stringValue, 'activo', 'solo cambia el correo');
  assert.deepEqual(fake.auditoria, ['correo']);
  // La auditoría no guarda correos (LOPDP).
  assert.ok(![...fake.docs.entries()].some(([n, d]) => n.includes('AuditoriaSoporte') && JSON.stringify(d).includes('@')));
});

test('desbloqueo por negocio o por alerta; la app consulta si su bloqueo fue anulado', async () => {
  const { soporte, fake } = entorno();
  const consultar = desde => soporte.estadoBloqueo(pedir('/seguridad/estado-bloqueo',
    { correo: 'ana@ejemplo.test', tipoAcceso: 'app_dueno_negocio', desde }));
  assert.deepEqual(await (await consultar(AHORA - 60)).json(), { desbloqueado: false });

  assert.equal((await soporte.accionAdmin(accion({ accion: 'desbloquear', negocioId: UID }))).status, 200);
  const marca = fake.docs.get(`${RAIZ}/BloqueosAcceso/${await idBloqueo('ana@ejemplo.test', 'app_dueno_negocio')}`);
  assert.ok(marca.campos.desbloqueadoEn);
  assert.ok(!JSON.stringify(marca).includes('ana@'), 'el ID y los campos no llevan el correo');
  assert.deepEqual(await (await consultar(AHORA - 60)).json(), { desbloqueado: true });
  // Un bloqueo que empezó después del desbloqueo sigue vigente.
  assert.deepEqual(await (await consultar(AHORA + 30)).json(), { desbloqueado: false });

  const porAlerta = await soporte.accionAdmin(accion({ accion: 'desbloquear', alertaId: ALERTA }));
  assert.equal(porAlerta.status, 200);
  const alerta = fake.docs.get(`${RAIZ}/AlertasSeguridad/${ALERTA}`).campos;
  assert.equal(alerta.estado.stringValue, 'atendida');
  assert.equal(alerta.correo.stringValue, '');
  assert.equal(alerta.atendidaPor.stringValue, 'super1');
  assert.ok(alerta.atendidaEn);
  // Atendida: no se desbloquea otra vez desde ella.
  assert.equal((await soporte.accionAdmin(accion({ accion: 'desbloquear', alertaId: ALERTA }))).status, 409);
  assert.deepEqual(fake.auditoria, ['desbloquear', 'desbloquear']);
});

test('estado-bloqueo valida el cuerpo y usa el límite por IP', async () => {
  const { soporte, limites } = entorno();
  for (const cuerpo of [
    { correo: 'ana@ejemplo.test', tipoAcceso: 'otro', desde: AHORA },
    { correo: 'ana@ejemplo.test', tipoAcceso: 'panel_admin', desde: AHORA + 3600 },
    { correo: 'ana@ejemplo.test', tipoAcceso: 'panel_admin', desde: 'ayer' },
    { correo: 'ana@ejemplo.test', tipoAcceso: 'panel_admin' },
  ]) assert.equal((await soporte.estadoBloqueo(pedir('/seguridad/estado-bloqueo', cuerpo))).status, 400);
  assert.ok(limites.every(k => k === 'bloqueo:203.0.113.9'));
});

test('resincronizar marca la hora del servidor en el negocio sin tocar otros campos', async () => {
  const { soporte, fake } = entorno();
  assert.equal((await soporte.accionAdmin(accion({ accion: 'resincronizar', negocioId: UID }))).status, 200);
  const negocio = fake.docs.get(`${RAIZ}/Negocios/${UID}`).campos;
  assert.ok(negocio.resincronizarEn.timestampValue);
  assert.equal(negocio.correo.stringValue, 'ana@ejemplo.test');
  assert.deepEqual(fake.auditoria, ['resincronizar']);
});

test('Worker: /cuenta/recuperar rechaza navegadores; /admin/soporte exige origen permitido', async () => {
  const w = crearWorker({ solicitar: async () => new Response('{}', { status: 500 }) });
  const env = { ORIGENES_WEB: '["https://eventaflex.web.app"]', FIREBASE_PROJECT_ID: 'demo-eventaflex' };
  const conOrigen = await w.fetch(pedir('/cuenta/recuperar', {}, { Origin: 'https://eventaflex.web.app' }), env);
  assert.equal(conOrigen.status, 403);
  const ajeno = await w.fetch(pedir('/admin/soporte', {}, { Origin: 'https://malicioso.test' }), env);
  assert.equal(ajeno.status, 403);
  const previo = await w.fetch(new Request('https://w.invalid/admin/soporte', { method: 'OPTIONS', headers: {
    Origin: 'https://eventaflex.web.app', 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization, content-type' } }), env);
  assert.equal(previo.status, 204);
  assert.equal(previo.headers.get('Access-Control-Allow-Origin'), 'https://eventaflex.web.app');
  assert.match(previo.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  assert.equal(previo.headers.get('Cache-Control'), 'private, no-store');
});
