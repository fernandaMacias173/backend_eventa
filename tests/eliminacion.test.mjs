// B4 (DERCAS 18, 22.1 y 24): protocolo de borrado total con dobles en memoria.
// Sin red ni credenciales reales. La prueba contra los emuladores está en
// eliminacion_emulador.test.mjs (npm run test:b4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearEliminacion, prefijosImagenes, VENTANA_REAUTENTICACION } from '../worker-poc/eliminacion.mjs';
import { crearBorradoCloudinary } from '../worker-poc/cloudinary.mjs';
import { crearTokenServicio, ALCANCES } from '../worker-poc/google_oauth.mjs';
import { ErrorHttp } from '../worker-poc/token.mjs';

const RAIZ = 'projects/demo/databases/(default)/documents';
const AHORA = 1_800_000_000;

/** Firestore administrativo en memoria con updateTime y precondiciones. */
function adminFalso(semilla = {}) {
  const docs = new Map(Object.entries(semilla).map(([r, campos]) => [`${RAIZ}/${r}`, { campos, v: 1 }]));
  let reloj = 1;
  const log = [];
  return {
    docs, log, usuarios: new Set(['dueno']),
    falla: null,
    nombre: r => `${RAIZ}/${r}`,
    async obtener(r) {
      const d = docs.get(`${RAIZ}/${r}`);
      return d ? { campos: d.campos, actualizado: String(d.v) } : null;
    },
    async confirmar(escrituras) {
      if (this.falla?.('confirmar')) throw new ErrorHttp(503);
      for (const e of escrituras) {
        const n = e.delete ?? e.update.name;
        const actual = docs.get(n);
        if (e.currentDocument?.exists === false && actual) return false;
        if (e.currentDocument?.updateTime && (!actual || String(actual.v) !== e.currentDocument.updateTime)) return false;
      }
      const resultados = [];
      for (const e of escrituras) {
        reloj++;
        if (e.delete) { docs.delete(e.delete); log.push(`borrar:${e.delete.slice(RAIZ.length + 1)}`); resultados.push({}); continue; }
        const actual = docs.get(e.update.name);
        const campos = { ...(e.updateMask ? actual?.campos : {}), ...e.update.fields };
        for (const t of e.updateTransforms ?? []) {
          if (t.setToServerValue) campos[t.fieldPath] = { timestampValue: `t${reloj}` };
          if (t.increment) campos[t.fieldPath] = { integerValue: String(Number(campos[t.fieldPath]?.integerValue ?? 0) + 1) };
        }
        docs.set(e.update.name, { campos, v: reloj + 1000 });
        resultados.push({ updateTime: String(reloj + 1000) });
      }
      return resultados;
    },
    async descendientes(r, limite) {
      return [...docs.keys()].filter(n => n.startsWith(`${RAIZ}/${r}/`)).sort().slice(0, limite);
    },
    async soportes(uid, limite) {
      return [...docs.entries()].filter(([n, d]) => n.startsWith(`${RAIZ}/Soporte/`) &&
        d.campos.negocioId?.stringValue === uid).map(([n]) => n).slice(0, limite);
    },
    async borrarUsuario(uid) {
      if (this.falla?.('auth')) throw new ErrorHttp(503);
      log.push(`auth:${uid}`); this.usuarios.delete(uid);
    },
  };
}
/** Cloudinary en memoria: borra por prefijo, de a `lote` por llamada. */
function imagenesFalsas(ids, lote = 1000) {
  const restantes = new Set(ids);
  const llamadas = [];
  const borrar = async ({ tipo, prefijo }) => {
    llamadas.push(`${tipo}:${prefijo}`);
    if (borrar.falla) { borrar.falla = false; throw new ErrorHttp(502); }
    const coinciden = [...restantes].filter(x => x.startsWith(`${tipo}:${prefijo}`));
    coinciden.slice(0, lote).forEach(x => restantes.delete(x));
    return { parcial: coinciden.length > lote };
  };
  return Object.assign(borrar, { restantes, llamadas, falla: false });
}
const s = v => ({ stringValue: v });
const semilla = () => ({
  'Negocios/dueno': { nombre: s('Dulces'), estado: s('activo') },
  'Negocios/dueno/Clientes/c1': { nombre: s('Cliente') },
  'Negocios/dueno/Eventos/e1': { estado: s('confirmado') },
  'Negocios/dueno/Eventos/e1/Gastos/g1': { concepto: s('Harina') },
  'Negocios/dueno/Inventario/i1': { nombre: s('Silla') },
  'Negocios/otro': { nombre: s('Otro'), estado: s('activo') },
  'Negocios/otro/Clientes/c1': { nombre: s('Ajeno') },
  'Soporte/t1': { negocioId: s('dueno') },
  'Soporte/t2': { negocioId: s('otro') },
});
const fotos = () => [
  'upload:eventaflex/logos/dueno_1', 'upload:eventaflex/catalogo/dueno_cat_1',
  'authenticated:negocios/dueno/logo/logo', 'upload:eventaflex/logos/duenoX_1', 'upload:eventaflex/logos/otro_1',
];
const token = (extra = {}) => ({ sub: 'dueno', auth_time: AHORA - 60, ...extra });
function preparar({ datos = token(), admin = adminFalso(semilla()), imagenes = imagenesFalsas(fotos()) } = {}) {
  const manejar = crearEliminacion({
    verificarToken: async t => { if (t !== 'valido') throw new ErrorHttp(401); return datos; },
    admin, borrarImagenes: imagenes, ahora: () => AHORA,
  });
  const pedir = (auth = 'Bearer valido', method = 'POST') =>
    manejar(new Request('https://w.invalid/cuenta/eliminar', { method, headers: auth ? { Authorization: auth } : {} }));
  return { pedir, admin, imagenes, datos };
}
async function hastaCompletar(pedir, max = 20) {
  for (let i = 0; i < max; i++) {
    const r = await pedir();
    const cuerpo = await r.json();
    if (cuerpo.estado === 'completada') return { r, cuerpo, llamadas: i + 1 };
  }
  throw new Error('No terminó');
}
const control = admin => admin.docs.get(`${RAIZ}/Eliminaciones/dueno`)?.campos;

test('rechaza sin token, otro método, superadmin, sesión antigua y negocio suspendido', async () => {
  const { pedir } = preparar();
  assert.equal((await pedir(null)).status, 401);
  assert.equal((await pedir('Bearer malo')).status, 401);
  assert.equal((await pedir('Bearer valido', 'GET')).status, 405);
  assert.equal((await preparar({ datos: token({ admin: true }) }).pedir()).status, 403);
  const viejo = preparar({ datos: token({ auth_time: AHORA - VENTANA_REAUTENTICACION - 1 }) });
  const r = await viejo.pedir();
  assert.equal(r.status, 401);
  assert.deepEqual(await r.json(), { error: 'reautenticacion' });
  assert.equal(control(viejo.admin), undefined);
  const semillaSusp = semilla();
  semillaSusp['Negocios/dueno'].estado = s('suspendido');
  const susp = preparar({ admin: adminFalso(semillaSusp) });
  assert.equal((await susp.pedir()).status, 403);
  assert.equal(control(susp.admin), undefined);
});

test('borra imágenes, descendientes, documento, Soporte y Auth al final; solo del dueño', async () => {
  const { pedir, admin, imagenes } = preparar();
  const { r, cuerpo } = await hastaCompletar(pedir);
  assert.equal(r.status, 200);
  assert.deepEqual(cuerpo, { estado: 'completada', paso: 'auth' });
  // Nada del dueño queda; lo ajeno sigue intacto.
  const quedan = [...admin.docs.keys()].map(n => n.slice(RAIZ.length + 1)).sort();
  assert.deepEqual(quedan, ['Eliminaciones/dueno', 'Negocios/otro', 'Negocios/otro/Clientes/c1', 'Soporte/t2']);
  assert.deepEqual([...imagenes.restantes].sort(), ['upload:eventaflex/logos/duenoX_1', 'upload:eventaflex/logos/otro_1']);
  // Orden: Auth es lo último; el documento principal después de sus subcolecciones.
  assert.equal(admin.log.at(-1), 'auth:dueno');
  assert.ok(admin.log.indexOf('borrar:Negocios/dueno') > admin.log.indexOf('borrar:Negocios/dueno/Eventos/e1/Gastos/g1'));
  assert.ok(!admin.usuarios.has('dueno'));
  // Registro anónimo: solo los campos del DERCAS 22.1.
  const c = control(admin);
  assert.deepEqual(Object.keys(c).sort(), ['actualizadoEn', 'estado', 'intentos', 'paso', 'solicitadaEn']);
  assert.equal(c.estado.stringValue, 'completada');
  assert.ok(Number(c.intentos.integerValue) >= 1);
  // Idempotente: otra llamada no repite nada.
  const antes = admin.log.length;
  assert.deepEqual(await (await pedir()).json(), { estado: 'completada', paso: 'auth' });
  assert.equal(admin.log.length, antes);
});

test('interrupción: queda bloqueado (en_proceso) y se reanuda sin reautenticar', async () => {
  const admin = adminFalso(semilla());
  const imagenes = imagenesFalsas(fotos());
  imagenes.falla = true;
  const primero = preparar({ admin, imagenes });
  const r = await primero.pedir();
  assert.equal(r.status, 502);
  assert.equal(control(admin).estado.stringValue, 'en_proceso'); // escrituras siguen bloqueadas
  // Más tarde, con una sesión ya no reciente: continúa donde quedó.
  const luego = preparar({ admin, imagenes, datos: token({ auth_time: AHORA - 3600 }) });
  admin.falla = (op) => op === 'auth' && !admin.yaFallo && (admin.yaFallo = true);
  let respuesta;
  for (let i = 0; i < 10; i++) {
    respuesta = await luego.pedir();
    if (respuesta.status !== 200) continue;
    if ((await respuesta.json()).estado === 'completada') break;
  }
  assert.equal(control(admin).estado.stringValue, 'completada');
  assert.ok(!admin.usuarios.has('dueno'));
  assert.ok(admin.yaFallo, 'probó también un fallo al borrar Auth');
});

test('subida en vuelo: una imagen que llega después del paso de imágenes se barre antes de Auth', async () => {
  const { pedir, admin, imagenes } = preparar();
  let inyectada = false;
  const original = admin.descendientes.bind(admin);
  admin.descendientes = async (...a) => {
    if (!inyectada) { inyectada = true; imagenes.restantes.add('upload:eventaflex/catalogo/dueno_cat_tarde'); }
    return original(...a);
  };
  await hastaCompletar(pedir);
  assert.ok(inyectada);
  assert.ok(![...imagenes.restantes].some(x => x.includes('/dueno_')));
});

test('lotes: muchas imágenes y documentos se procesan en varias llamadas acotadas', async () => {
  const datos = semilla();
  for (let i = 0; i < 900; i++) datos[`Negocios/dueno/Clientes/x${String(i).padStart(4, '0')}`] = { nombre: s('C') };
  const muchas = Array.from({ length: 2500 }, (_, i) => `upload:eventaflex/catalogo/dueno_cat_${i}`);
  const { pedir, admin, imagenes } = preparar({ admin: adminFalso(datos), imagenes: imagenesFalsas(muchas, 1000) });
  const { llamadas } = await hastaCompletar(pedir);
  assert.ok(llamadas >= 1);
  assert.equal(imagenes.restantes.size, 0);
  assert.ok(![...admin.docs.keys()].some(n => n.includes('/Negocios/dueno')));
  // Ninguna llamada supera el presupuesto: ≤ 8 unidades × 3 prefijos de imágenes.
  assert.ok(imagenes.llamadas.length <= 3 * 8 * llamadas);
});

test('sin documento de negocio (cuenta sin registro completo) también se elimina', async () => {
  const datos = semilla();
  delete datos['Negocios/dueno'];
  const { pedir, admin } = preparar({ admin: adminFalso(datos) });
  await hastaCompletar(pedir);
  assert.ok(!admin.usuarios.has('dueno'));
});

test('Cloudinary: solo prefijos derivados del uid y con la Admin API', async () => {
  for (const p of prefijosImagenes('dueno')) assert.match(p.prefijo, /dueno[_/]$/);
  const urls = [];
  const borrar = crearBorradoCloudinary({ cloudName: 'nube', apiKey: 'k', apiSecret: 's', solicitar: async (url, op) => {
    urls.push([url, op.method, op.headers.Authorization]);
    return Response.json({ deleted: {}, partial: false });
  } });
  assert.deepEqual(await borrar({ tipo: 'upload', prefijo: 'eventaflex/logos/dueno_' }), { parcial: false });
  assert.equal(urls[0][1], 'DELETE');
  assert.match(urls[0][0], /^https:\/\/api\.cloudinary\.com\/v1_1\/nube\/resources\/image\/upload\?prefix=eventaflex%2Flogos%2Fdueno_&invalidate=true$/);
  assert.equal(urls[0][2], `Basic ${btoa('k:s')}`);
  for (const malo of ['eventaflex/logos/', 'eventaflex/', 'negocios/', 'otra/dueno_', 'negocios/../x/']) {
    await assert.rejects(borrar({ tipo: 'upload', prefijo: malo }), e => e.estado === 403);
  }
  await assert.rejects(borrar({ tipo: 'private', prefijo: 'negocios/dueno/' }), e => e.estado === 403);
});

test('OAuth de la cuenta de servicio: JWT RS256 válido, alcances mínimos y caché', async () => {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', par.privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\\n${pkcs8.match(/.{1,64}/g).join('\\n')}\\n-----END PRIVATE KEY-----\\n`;
  let pedidos = 0;
  const obtener = crearTokenServicio({ correo: 'b4@demo.iam.gserviceaccount.com', clavePrivada: pem, ahora: () => AHORA * 1000,
    solicitar: async (url, op) => {
      pedidos++;
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      const jwt = op.body.get('assertion');
      const [c, d, f] = jwt.split('.');
      const dec = x => Buffer.from(x, 'base64url');
      const datos = JSON.parse(dec(d));
      assert.deepEqual(JSON.parse(dec(c)), { alg: 'RS256', typ: 'JWT' });
      assert.equal(datos.scope, ALCANCES);
      assert.equal(datos.exp - datos.iat, 3600);
      assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', par.publicKey, dec(f), new TextEncoder().encode(`${c}.${d}`)));
      return Response.json({ access_token: 'acceso', expires_in: 3599 });
    } });
  assert.equal(await obtener(), 'acceso');
  assert.equal(await obtener(), 'acceso');
  assert.equal(pedidos, 1);
  assert.throws(() => crearTokenServicio({ correo: 'x@gmail.com', clavePrivada: pem }));
  const fallido = crearTokenServicio({ correo: 'b4@demo.iam.gserviceaccount.com', clavePrivada: pem,
    solicitar: async () => new Response('no', { status: 400 }) });
  await assert.rejects(fallido(), e => e.estado === 503);
});
