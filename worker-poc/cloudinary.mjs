import { ErrorHttp } from './token.mjs';
import { leerLimitado, LIMITE_LOGO } from './logo.mjs';

function configurar({ cloudName, apiSecret }) {
  if (typeof cloudName !== 'string' || !/^[a-z0-9_-]{1,100}$/.test(cloudName) ||
      typeof apiSecret !== 'string' || !apiSecret || apiSecret.length > 4096) {
    throw new Error('Configuracion privada incompleta');
  }
}

function validarReferencia(publicId, tipo) {
  if (tipo !== 'authenticated' || typeof publicId !== 'string' ||
      !/^negocios\/[A-Za-z0-9_-]{1,128}\/logo\/logo$/.test(publicId)) throw new ErrorHttp(403);
}

async function digest(texto) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto)));
}

// Secreto y firma solo existen en el cierre servidor y fetch de salida.
export function crearLecturaCloudinary({ cloudName, apiSecret, solicitar = fetch }) {
  configurar({ cloudName, apiSecret });
  return async ({ publicId, tipo }) => {
    validarReferencia(publicId, tipo);
    try {
      const recurso = `${publicId}.png`;
      const hash = await digest(recurso + apiSecret);
      const firma = btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 8);
      const respuesta = await solicitar(
        `https://res.cloudinary.com/${cloudName}/image/authenticated/s--${firma}--/${recurso}`, {
          redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
          headers: { 'Accept': 'image/png', 'Cache-Control': 'no-store' },
        });
      if (respuesta.status !== 200 || respuesta.redirected ||
          respuesta.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'image/png') {
        await respuesta.body?.cancel();
        throw new ErrorHttp(502);
      }
      // Consume stream con cota, no confía en Content-Length ni reenvía cabeceras.
      return await leerLimitado(respuesta, LIMITE_LOGO);
    } catch {
      // No propagar URL firmada, apiSecret, cuerpo de error ni cabeceras proveedor.
      throw new ErrorHttp(502);
    }
  };
}

// Adaptador aislado, NO conectado al PUT de la POC. Falta validador real aprobado.
// No hay flag de bypass, validador por defecto, preset unsigned ni firma para cliente.
export function crearSubidaCloudinary({ cloudName, apiKey, apiSecret, verificarToken,
  consultarEstado, validarPng, solicitar = fetch, ahora = () => Date.now() / 1000 }) {
  configurar({ cloudName, apiSecret });
  if (typeof apiKey !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(apiKey) ||
      [verificarToken, consultarEstado, validarPng].some(funcion => typeof funcion !== 'function')) {
    throw new Error('Dependencias privadas de subida incompletas');
  }
  async function subir({ uid, token, bytes }) {
    const datos = await verificarToken(token);
    if (datos.admin === true || datos.sub !== uid || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) {
      throw new ErrorHttp(403);
    }
    if (await consultarEstado({ uid, token }) !== 'activo') throw new ErrorHttp(403);
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new ErrorHttp(415);
    if (bytes.length > LIMITE_LOGO) throw new ErrorHttp(413);
    // Snapshot privado: cambios concurrentes del llamador no alteran el archivo.
    const copia = Uint8Array.from(bytes);
    try {
      // Validador solo inspecciona una copia; no puede mutar el snapshot subido.
      if (await validarPng(copia.slice()) !== true) throw new ErrorHttp(415);
    } catch { throw new ErrorHttp(415); }
    const publicId = `negocios/${uid}/logo/logo`;
    const tiempo = Math.floor(ahora());
    if (!Number.isSafeInteger(tiempo) || tiempo < 0) throw new ErrorHttp(503);
    try {
      const campos = { allowed_formats: 'png', invalidate: 'true', overwrite: 'true',
        public_id: publicId, timestamp: String(tiempo), type: 'authenticated' };
      const cadena = Object.keys(campos).sort().map(clave => `${clave}=${campos[clave]}`).join('&');
      const firma = [...await digest(cadena + apiSecret)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      const formulario = new FormData();
      for (const [clave, valor] of Object.entries(campos)) formulario.set(clave, valor);
      formulario.set('file', new Blob([copia], { type: 'image/png' }), 'logo.png');
      formulario.set('api_key', apiKey);
      formulario.set('signature', firma);
      const respuesta = await solicitar(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST', body: formulario, redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (respuesta.status !== 200 || respuesta.redirected ||
          !/^application\/json(?:;|$)/i.test(respuesta.headers.get('Content-Type') ?? '')) {
        await respuesta.body?.cancel();
        throw new ErrorHttp(502);
      }
      const resultado = JSON.parse(new TextDecoder('utf-8', { fatal: true })
        .decode(await leerLimitado(respuesta, 65536)));
      if (resultado.public_id !== publicId || resultado.type !== 'authenticated' ||
          resultado.resource_type !== 'image' || resultado.format !== 'png' ||
          !Number.isSafeInteger(resultado.bytes) || resultado.bytes < 1 || resultado.bytes > LIMITE_LOGO) {
        throw new ErrorHttp(502);
      }
      // Nunca devolver secure_url, url, firma o respuesta cruda. No escribe logoPath.
      return { publicId };
    } catch { throw new ErrorHttp(502); }
  }
  return async entrada => {
    try { return await subir(entrada); }
    catch (error) {
      if (error instanceof ErrorHttp) throw new ErrorHttp(error.estado);
      throw new ErrorHttp(503);
    }
  };
}
