// v2.31 (DERCAS 22.2): imágenes privadas del Portafolio (JPEG) y la Maqueta
// (PNG). Dependencias falsas: sin red, sin Cloudinary ni Firebase reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearImagenesPrivadas, rutaImagen, validarImagen, LIMITE_IMAGEN } from '../worker-poc/imagenes.mjs';
import { prefiltroJpeg } from '../worker-poc/prefiltro_jpeg.mjs';
import { prefiltroPng } from '../worker-poc/prefiltro_png.mjs';
import { crearImagenesCloudinary } from '../worker-poc/cloudinary.mjs';
import { ErrorHttp } from '../worker-poc/token.mjs';
import { crearWorker } from '../worker/index.mjs';
import { cabeceraSintetica } from './fixtures/png_sintetico.mjs';

/** JPEG sintético: SOI, APP0, SOF0 con dimensiones, relleno y EOI. */
function jpeg({ ancho = 640, alto = 480, relleno = 200 } = {}) {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const sof = [0xff, 0xc0, 0x00, 0x11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 3,
    1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const sos = [0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...sof, ...sos, ...new Array(relleno).fill(0x55), 0xff, 0xd9]);
}
const png = (lado = 800) => {
  const b = cabeceraSintetica({ ancho: lado, alto: lado });
  const salida = new Uint8Array(400); salida.set(b); return salida;
};

test('rutas: solo Portafolio .jpg y Maqueta .png, con ids seguros', () => {
  assert.deepEqual(rutaImagen('/negocios/a/portafolio/p1.jpg'),
    { uid: 'a', carpeta: 'portafolio', id: 'p1', extension: 'jpg', mime: 'image/jpeg', publicId: 'negocios/a/portafolio/p1' });
  assert.equal(rutaImagen('/negocios/a/maqueta/recorte_i.png').mime, 'image/png');
  for (const malo of ['/negocios/a/portafolio/p1.png', '/negocios/a/maqueta/m.jpg', '/negocios/a/fondos/f.jpg',
    '/negocios/a/logo/logo.png', '/negocios/a/portafolio/con.punto.jpg', '/negocios/a/portafolio/../b.jpg',
    '/negocios/a b/portafolio/p.jpg']) assert.equal(rutaImagen(malo), null, malo);
});

test('prefiltros: JPEG y PNG hasta 2048 px y 1 000 000 bytes; el logo conserva 256 px', () => {
  assert.deepEqual(prefiltroJpeg(jpeg()), { ancho: 640, alto: 480 });
  assert.deepEqual(prefiltroJpeg(jpeg({ ancho: 2048, alto: 1 })), { ancho: 2048, alto: 1 });
  for (const malo of [jpeg({ ancho: 2049 }), jpeg({ alto: 0 }), jpeg({ relleno: LIMITE_IMAGEN }),
    Uint8Array.from([0xff, 0xd8, ...new Array(200).fill(0)]), new TextEncoder().encode('<svg/>'.repeat(40))]) {
    assert.throws(() => prefiltroJpeg(malo));
  }
  const sinEoi = jpeg(); sinEoi[sinEoi.length - 1] = 0;
  assert.throws(() => prefiltroJpeg(sinEoi));
  assert.deepEqual(validarImagen(png(2048), 'image/png'), { ancho: 2048, alto: 2048 });
  assert.throws(() => validarImagen(png(2049), 'image/png'));
  assert.throws(() => prefiltroPng(png(800)), 'el logo sigue limitado a 256 px');
  assert.throws(() => validarImagen(jpeg(), 'image/png'));
  assert.throws(() => validarImagen(png(), 'image/jpeg'));
});

function montar({ estado = 'activo', borrando = false, admin = false, sub = 'a' } = {}) {
  const llamadas = [];
  const manejar = crearImagenesPrivadas({
    verificarToken: async t => { if (t !== 'ok') throw new ErrorHttp(401); return { sub, admin }; },
    consultarEstado: async ({ uid, token }) => { llamadas.push(['estado', uid, token]); return estado; },
    enEliminacion: async () => borrando,
    leer: async r => { llamadas.push(['leer', r.publicId]); return r.mime === 'image/png' ? png() : jpeg(); },
    subir: async r => { llamadas.push(['subir', r.publicId, r.bytes.length, r.dimensiones]); },
    borrar: async r => { llamadas.push(['borrar', r.publicId]); },
  });
  return { manejar, llamadas };
}
const pedir = (ruta, { metodo = 'GET', token = 'ok', tipo, cuerpo } = {}) => new Request(`https://w.invalid${ruta}`, {
  method: metodo, body: cuerpo, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(tipo ? { 'Content-Type': tipo } : {}) },
});

test('dueño activo: sube, lee y borra; fotoPath es la ruta relativa', async () => {
  const { manejar, llamadas } = montar();
  const subida = await manejar(pedir('/negocios/a/portafolio/p1.jpg', { metodo: 'PUT', tipo: 'image/jpeg', cuerpo: jpeg() }));
  assert.equal(subida.status, 200);
  assert.deepEqual(await subida.json(), { fotoPath: 'negocios/a/portafolio/p1.jpg' });
  assert.equal(subida.headers.get('Cache-Control'), 'private, no-store');
  const leida = await manejar(pedir('/negocios/a/maqueta/recorte_i.png'));
  assert.equal(leida.status, 200);
  assert.equal(leida.headers.get('Content-Type'), 'image/png');
  const borrada = await manejar(pedir('/negocios/a/maqueta/recorte_i.png', { metodo: 'DELETE' }));
  assert.equal(borrada.status, 204);
  assert.deepEqual(llamadas.filter(l => l[0] !== 'estado').map(l => l.slice(0, 2)),
    [['subir', 'negocios/a/portafolio/p1'], ['leer', 'negocios/a/maqueta/recorte_i'], ['borrar', 'negocios/a/maqueta/recorte_i']]);
  // El estado se consulta con el token del dueño: las reglas aplican accesoWeb a la sesión web.
  assert.ok(llamadas.filter(l => l[0] === 'estado').every(l => l[1] === 'a' && l[2] === 'ok'));
});

test('rechazos: otro negocio, superadmin, suspendido o sin acceso web, borrado en curso y sin token', async () => {
  const casos = [
    [montar({ sub: 'b' }), pedir('/negocios/a/portafolio/p1.jpg'), 403],
    [montar({ admin: true }), pedir('/negocios/a/portafolio/p1.jpg'), 403],
    // consultarEstado devuelve otra cosa si las reglas niegan la lectura (sesión web sin accesoWeb).
    [montar({ estado: 'suspendido' }), pedir('/negocios/a/portafolio/p1.jpg'), 403],
    [montar({ estado: null }), pedir('/negocios/a/maqueta/m.png'), 403],
    [montar({ borrando: true }), pedir('/negocios/a/portafolio/p1.jpg', { metodo: 'PUT', tipo: 'image/jpeg', cuerpo: jpeg() }), 409],
    [montar({ borrando: true }), pedir('/negocios/a/maqueta/m.png', { metodo: 'DELETE' }), 409],
    [montar(), pedir('/negocios/a/portafolio/p1.jpg', { token: '' }), 401],
    [montar(), pedir('/negocios/a/portafolio/p1.jpg', { token: 'malo' }), 401],
    [montar(), pedir('/negocios/a/portafolio/p1.jpg?x=1'), 404],
    [montar(), pedir('/negocios/a/fondos/f1.jpg'), 404],
    [montar(), pedir('/negocios/a/portafolio/p1.jpg', { metodo: 'POST', cuerpo: jpeg() }), 405],
  ];
  for (const [{ manejar, llamadas }, solicitud, esperado] of casos) {
    const r = await manejar(solicitud);
    assert.equal(r.status, esperado, `${solicitud.method} ${solicitud.url}`);
    assert.ok(!llamadas.some(l => ['subir', 'leer', 'borrar'].includes(l[0])), 'no toca Cloudinary');
  }
  // Un GET sigue permitido durante el borrado (solo se bloquean escrituras).
  assert.equal((await montar({ borrando: true }).manejar(pedir('/negocios/a/portafolio/p1.jpg'))).status, 200);
});

test('subida: tipo, contenido real y tamaño', async () => {
  const { manejar, llamadas } = montar();
  const put = (ruta, tipo, cuerpo) => manejar(pedir(ruta, { metodo: 'PUT', tipo, cuerpo }));
  assert.equal((await put('/negocios/a/portafolio/p1.jpg', 'image/png', jpeg())).status, 415);
  assert.equal((await put('/negocios/a/portafolio/p1.jpg', 'image/jpeg', png())).status, 415);
  assert.equal((await put('/negocios/a/maqueta/m.png', 'image/png', jpeg())).status, 415);
  assert.equal((await put('/negocios/a/portafolio/p1.jpg', 'image/jpeg', new Uint8Array(LIMITE_IMAGEN + 1))).status, 413);
  assert.equal((await put('/negocios/a/maqueta/m.png', 'image/png', png(2049))).status, 415);
  assert.ok(!llamadas.some(l => l[0] === 'subir'));
  assert.equal((await put('/negocios/a/maqueta/m.png', 'image/png', png(800))).status, 200);
});

test('Cloudinary: siempre authenticated, firmado y con el public_id del handler', async () => {
  const pedidas = [];
  const solicitar = async (url, opciones = {}) => {
    pedidas.push({ url: String(url), cuerpo: opciones.body });
    if (String(url).includes('/download?')) return new Response(jpeg(), { headers: { 'Content-Type': 'image/jpeg' } });
    if (String(url).endsWith('/upload')) return Response.json({ public_id: 'negocios/a/portafolio/p1', type: 'authenticated',
      resource_type: 'image', format: 'jpg', bytes: 300, width: 640, height: 480 });
    return Response.json({ result: 'not found' });
  };
  const nube = crearImagenesCloudinary({ cloudName: 'cuenta-prueba', apiKey: 'clave', apiSecret: 'secreto',
    preset: 'preset', solicitar, ahora: () => 1700000000, validar: validarImagen });
  assert.equal((await nube.leer({ publicId: 'negocios/a/portafolio/p1', mime: 'image/jpeg' })).length, jpeg().length);
  await nube.subir({ publicId: 'negocios/a/portafolio/p1', mime: 'image/jpeg', bytes: jpeg(), dimensiones: { ancho: 640, alto: 480 } });
  await nube.borrar({ publicId: 'negocios/a/portafolio/p1', mime: 'image/jpeg' });
  const descarga = new URL(pedidas[0].url);
  assert.equal(descarga.searchParams.get('type'), 'authenticated');
  assert.ok(descarga.searchParams.get('signature'));
  assert.equal(pedidas[1].cuerpo.get('type'), 'authenticated');
  assert.equal(pedidas[1].cuerpo.get('allowed_formats'), 'jpg');
  assert.equal(pedidas[2].cuerpo.get('public_id'), 'negocios/a/portafolio/p1');
  // Rutas ajenas al contrato o formato cruzado: ni se llama.
  for (const [publicId, mime] of [['negocios/a/logo/logo', 'image/png'], ['negocios/a/maqueta/m', 'image/jpeg'],
    ['negocios/a/portafolio/p1', 'image/png'], ['eventaflex/logos/a', 'image/png']]) {
    await assert.rejects(nube.leer({ publicId, mime }));
  }
  assert.equal(pedidas.length, 3);
  // Respuesta inesperada del proveedor: error, nunca se acepta.
  const mala = crearImagenesCloudinary({ cloudName: 'cuenta-prueba', apiKey: 'clave', apiSecret: 'secreto', preset: 'preset',
    solicitar: async () => Response.json({ public_id: 'otro', type: 'upload' }), validar: validarImagen });
  await assert.rejects(mala.subir({ publicId: 'negocios/a/portafolio/p1', mime: 'image/jpeg', bytes: jpeg(),
    dimensiones: { ancho: 640, alto: 480 } }));
});

test('Worker: preflight de la App Web para GET, PUT y DELETE; otros orígenes no', async () => {
  const worker = crearWorker({ solicitar: async () => { throw new Error('sin red en esta prueba'); } });
  const env = { ORIGENES_WEB: '["https://eventaflex-app.web.app"]' };
  const preflight = (origen, metodo) => worker.fetch(new Request('https://w.invalid/negocios/a/portafolio/p1.jpg', {
    method: 'OPTIONS', headers: { Origin: origen, 'Access-Control-Request-Method': metodo,
      'Access-Control-Request-Headers': 'authorization, content-type' } }), env);
  for (const metodo of ['GET', 'PUT', 'DELETE']) {
    const r = await preflight('https://eventaflex-app.web.app', metodo);
    assert.equal(r.status, 204, metodo);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://eventaflex-app.web.app');
  }
  assert.equal((await preflight('https://otro.example', 'GET')).status, 403);
  assert.equal((await preflight('https://eventaflex-app.web.app', 'POST')).status, 403);
});
