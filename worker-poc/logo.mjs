import { ErrorHttp } from './token.mjs';
import { prefiltroPng } from './prefiltro_png.mjs';

export const LIMITE_LOGO = 500000;
const cabecerasPrivadas = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Authorization',
};

// Lee bytes reales; Content-Length es solo un rechazo temprano, nunca la prueba.
export async function leerLimitado(mensaje, limite = LIMITE_LOGO) {
  const longitud = mensaje.headers.get('Content-Length');
  if (longitud !== null && (!/^\d+$/.test(longitud) || Number(longitud) > limite)) {
    throw new ErrorHttp(413);
  }
  if (!mensaje.body) throw new ErrorHttp(415);
  const lector = mensaje.body.getReader();
  const salida = new Uint8Array(limite);
  let total = 0;
  try {
    while (true) {
      const { value, done } = await lector.read();
      if (done) break;
      if (total + value.length > limite) throw new ErrorHttp(413);
      salida.set(value, total);
      total += value.length;
    }
  } catch (error) {
    await lector.cancel().catch(() => {});
    throw error;
  } finally { lector.releaseLock(); }
  if (!total) throw new ErrorHttp(415);
  return salida.slice(0, total);
}

// Únicamente consulta el documento propio, usando el token del dueño y sus reglas.
// No usa OAuth administrativo, no omite reglas ni funciona como API general.
export function crearConsultaEstado({ proyecto, solicitar = fetch }) {
  if (!/^[a-z][a-z0-9-]+$/.test(proyecto)) throw new Error('Proyecto no configurado');
  return async ({ uid, token }) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new ErrorHttp(403);
    const url = `https://firestore.googleapis.com/v1/projects/${proyecto}/databases/(default)/documents/Negocios/${uid}`;
    const respuesta = await solicitar(url, {
      headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if ([401, 403, 404].includes(respuesta.status)) throw new ErrorHttp(403);
    if (!respuesta.ok || respuesta.status !== 200) throw new ErrorHttp(503);
    const datos = JSON.parse(new TextDecoder().decode(await leerLimitado(respuesta, 1048576)));
    return datos.fields?.estado?.stringValue;
  };
}

// Núcleo HTTP compartido por el entrypoint real y pruebas con dependencias fake.
// origenPublico se valida en el entrypoint; jamás se construye logoPath desde Host.
export function crearPocLogo({ verificarToken, consultarEstado, obtenerLogo, subirLogo, origenPublico }) {
  return async solicitud => {
    try {
      const url = new URL(solicitud.url);
      const ruta = /^\/negocios\/([A-Za-z0-9_-]{1,128})\/logo\/logo\.png$/.exec(url.pathname);
      if (!ruta || url.search || url.hash || /%|\\/.test(solicitud.url)) throw new ErrorHttp(404);
      if (!['GET', 'PUT'].includes(solicitud.method)) throw new ErrorHttp(405);
      const autorizacion = solicitud.headers.get('Authorization') ?? '';
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(autorizacion)?.[1];
      if (!token) throw new ErrorHttp(401);
      const datos = await verificarToken(token);
      if (datos.admin === true || datos.sub !== ruta[1]) throw new ErrorHttp(403);
      if (await consultarEstado({ uid: datos.sub, token }) !== 'activo') throw new ErrorHttp(403);
      const publicId = `negocios/${datos.sub}/logo/logo`;
      if (solicitud.method === 'PUT') {
        if (solicitud.headers.get('Content-Type') !== 'image/png' ||
            solicitud.headers.has('Content-Encoding')) throw new ErrorHttp(415);
        if (!subirLogo || !origenPublico) throw new ErrorHttp(503);
        const bytes = await leerLimitado(solicitud);
        prefiltroPng(bytes);
        await subirLogo({ uid: datos.sub, bytes });
        return Response.json({ logoPath: `${origenPublico}/negocios/${datos.sub}/logo/logo.png` }, {
          headers: cabecerasPrivadas,
        });
      }
      if (!obtenerLogo) throw new ErrorHttp(503);
      const bytes = await obtenerLogo({ publicId, tipo: 'authenticated' });
      if (!(bytes instanceof Uint8Array) || bytes.length > LIMITE_LOGO || !bytes.length) {
        throw new ErrorHttp(502);
      }
      return new Response(bytes, { headers: { ...cabecerasPrivadas, 'Content-Type': 'image/png' } });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return new Response('Solicitud no disponible o no autorizada', {
        status: estado, headers: { ...cabecerasPrivadas, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  };
}
