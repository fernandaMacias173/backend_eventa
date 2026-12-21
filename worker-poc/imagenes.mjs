import { ErrorHttp } from './token.mjs';
import { leerLimitado } from './logo.mjs';
import { prefiltroPng } from './prefiltro_png.mjs';
import { prefiltroJpeg } from './prefiltro_jpeg.mjs';

// v2.31 (DERCAS 12.2, 12.7 y 22.2): imágenes privadas del Portafolio (JPEG) y
// de la Maqueta (PNG con transparencia), para el teléfono y la App Web.
//
//   GET    /negocios/{uid}/portafolio/{id}.jpg   → bytes de la imagen
//   PUT    /negocios/{uid}/portafolio/{id}.jpg   → { fotoPath } (ruta relativa)
//   DELETE /negocios/{uid}/portafolio/{id}.jpg   → 204
//   (igual con /maqueta/{id}.png)
//
// Mismas comprobaciones que el logo: ID token del dueño (nunca superadmin) y
// lectura de su propio `Negocios/{uid}` con SU token, así las reglas exigen
// negocio activo y, en una sesión web, `accesoWeb`. Subir o borrar además se
// niega con un borrado de cuenta en curso. Las fotos del espacio del cliente
// no tienen ruta: nunca se suben.
export const LIMITE_IMAGEN = 1000000;
export const LADO_MAXIMO = 2048;
export const RUTA_IMAGEN = /^\/negocios\/([A-Za-z0-9_-]{1,128})\/(portafolio|maqueta)\/([A-Za-z0-9_-]{1,128})\.(jpg|png)$/;
const TIPOS = { portafolio: { extension: 'jpg', mime: 'image/jpeg' }, maqueta: { extension: 'png', mime: 'image/png' } };
const cabecerasPrivadas = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Authorization' };

/** Ruta pedida o null. La extensión debe coincidir con la carpeta. */
export function rutaImagen(pathname) {
  const m = RUTA_IMAGEN.exec(pathname);
  if (!m || TIPOS[m[2]].extension !== m[4]) return null;
  return { uid: m[1], carpeta: m[2], id: m[3], ...TIPOS[m[2]], publicId: `negocios/${m[1]}/${m[2]}/${m[3]}` };
}

export function validarImagen(bytes, mime) {
  const opciones = { maxLado: LADO_MAXIMO, maxBytes: LIMITE_IMAGEN };
  return mime === 'image/png' ? prefiltroPng(bytes, opciones) : prefiltroJpeg(bytes, opciones);
}

export function crearImagenesPrivadas({ verificarToken, consultarEstado, enEliminacion, leer, subir, borrar }) {
  return async solicitud => {
    try {
      const url = new URL(solicitud.url);
      const ruta = rutaImagen(url.pathname);
      if (!ruta || url.search || url.hash || /%|\\/.test(solicitud.url)) throw new ErrorHttp(404);
      if (!['GET', 'PUT', 'DELETE'].includes(solicitud.method)) throw new ErrorHttp(405);
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(solicitud.headers.get('Authorization') ?? '')?.[1];
      if (!token) throw new ErrorHttp(401);
      const datos = await verificarToken(token);
      if (datos.admin === true || datos.sub !== ruta.uid) throw new ErrorHttp(403);
      if (await consultarEstado({ uid: datos.sub, token }) !== 'activo') throw new ErrorHttp(403);

      if (solicitud.method === 'GET') {
        const bytes = await leer(ruta);
        if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > LIMITE_IMAGEN) throw new ErrorHttp(502);
        return new Response(bytes, { headers: { ...cabecerasPrivadas, 'Content-Type': ruta.mime } });
      }
      if (await enEliminacion(datos.sub)) throw new ErrorHttp(409);
      if (solicitud.method === 'DELETE') {
        await borrar(ruta);
        return new Response(null, { status: 204, headers: cabecerasPrivadas });
      }
      if (solicitud.headers.get('Content-Type') !== ruta.mime || solicitud.headers.has('Content-Encoding')) {
        throw new ErrorHttp(415);
      }
      const bytes = await leerLimitado(solicitud, LIMITE_IMAGEN);
      const dimensiones = validarImagen(bytes, ruta.mime);
      await subir({ ...ruta, bytes, dimensiones });
      return Response.json({ fotoPath: `${ruta.publicId}.${ruta.extension}` }, { headers: cabecerasPrivadas });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return new Response('Solicitud no disponible o no autorizada', {
        status: estado, headers: { ...cabecerasPrivadas, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  };
}
