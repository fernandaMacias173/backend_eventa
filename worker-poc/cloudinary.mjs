import { ErrorHttp } from './token.mjs';
import { leerLimitado, LIMITE_LOGO } from './logo.mjs';
import { prefiltroPng } from './prefiltro_png.mjs';

function configurar({ cloudName, apiSecret, apiKey }) {
  if (typeof cloudName !== 'string' || !/^[a-z0-9_-]{1,100}$/.test(cloudName) ||
      typeof apiKey !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(apiKey) ||
      typeof apiSecret !== 'string' || !apiSecret || apiSecret.length > 4096) {
    throw new Error('Configuracion privada incompleta');
  }
}
function referencia(publicId, tipo) {
  if (tipo !== 'authenticated' || typeof publicId !== 'string' ||
      !/^negocios\/[A-Za-z0-9_-]{1,128}\/logo\/logo$/.test(publicId)) throw new ErrorHttp(403);
}
async function firmar(campos, secreto) {
  // Valores solo del servidor y sin &; coincide con firma API SHA256 de Cloudinary.
  const cadena = Object.keys(campos).sort().map(k => `${k}=${campos[k]}`).join('&');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(cadena + secreto)));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function tiempo(ahora) {
  const valor = Math.floor(ahora());
  if (!Number.isSafeInteger(valor) || valor < 0) throw new ErrorHttp(503);
  return valor;
}

// Canal interno de servidor: el handler autentica ANTES de llamar estos adaptadores.
// Download API firmado evita la URL CDN estable sin versión tras sobrescribir logo.
export function crearLecturaCloudinary({ cloudName, apiKey, apiSecret, solicitar = fetch,
  ahora = () => Date.now() / 1000 }) {
  configurar({ cloudName, apiKey, apiSecret });
  return async ({ publicId, tipo }) => {
    referencia(publicId, tipo);
    try {
      const timestamp = tiempo(ahora);
      const campos = { expires_at: String(timestamp + 60), format: 'png', public_id: publicId,
        timestamp: String(timestamp), type: 'authenticated' };
      const query = new URLSearchParams({ ...campos, api_key: apiKey, signature: await firmar(campos, apiSecret) });
      const respuesta = await solicitar(`https://api.cloudinary.com/v1_1/${cloudName}/image/download?${query}`, {
        redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { Accept: 'image/png', 'Cache-Control': 'no-store' },
      });
      if (respuesta.status !== 200 || respuesta.redirected ||
          respuesta.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'image/png') {
        await respuesta.body?.cancel(); throw new ErrorHttp(502);
      }
      const bytes = await leerLimitado(respuesta, LIMITE_LOGO);
      prefiltroPng(bytes); // Rechaza también cabecera/dimensiones inesperadas del proveedor.
      return bytes;
    } catch { throw new ErrorHttp(502); }
  };
}

export function crearSubidaCloudinary({ cloudName, apiKey, apiSecret, preset, solicitar = fetch,
  ahora = () => Date.now() / 1000 }) {
  configurar({ cloudName, apiKey, apiSecret });
  if (typeof preset !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(preset)) throw new Error('Preset no configurado');
  return async ({ uid, bytes }) => {
    const publicId = `negocios/${uid}/logo/logo`;
    referencia(publicId, 'authenticated');
    if (!(bytes instanceof Uint8Array) || bytes.length > LIMITE_LOGO) throw new ErrorHttp(413);
    const copia = Uint8Array.from(bytes);
    const cabecera = prefiltroPng(copia);
    try {
      const campos = { allowed_formats: 'png', invalidate: 'true', overwrite: 'true',
        public_id: publicId, timestamp: String(tiempo(ahora)), type: 'authenticated', upload_preset: preset };
      const formulario = new FormData();
      for (const [clave, valor] of Object.entries(campos)) formulario.set(clave, valor);
      formulario.set('file', new Blob([copia], { type: 'image/png' }), 'logo.png');
      formulario.set('api_key', apiKey);
      formulario.set('signature', await firmar(campos, apiSecret));
      const respuesta = await solicitar(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST', body: formulario, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
      if (respuesta.status !== 200 || respuesta.redirected ||
          !/^application\/json(?:;|$)/i.test(respuesta.headers.get('Content-Type') ?? '')) {
        await respuesta.body?.cancel(); throw new ErrorHttp(502);
      }
      const resultado = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await leerLimitado(respuesta, 65536)));
      if (resultado.public_id !== publicId || resultado.type !== 'authenticated' ||
          resultado.resource_type !== 'image' || resultado.format !== 'png' ||
          !Number.isSafeInteger(resultado.bytes) || resultado.bytes < 1 || resultado.bytes > LIMITE_LOGO ||
          resultado.width !== cabecera.ancho || resultado.height !== cabecera.alto) throw new ErrorHttp(502);
      // No escribe Firestore ni devuelve URLs/firma/metadata cruda. Sin compensación destructiva.
      return { publicId };
    } catch { throw new ErrorHttp(502); }
  };
}

// B4 (DERCAS 18 y 22.2): borrado por prefijo con la Admin API de Cloudinary
// (credenciales solo del Worker). Prefijos derivados del uid validado por el
// handler; nunca vienen del cliente. Devuelve `parcial` si quedan recursos.
export function crearBorradoCloudinary({ cloudName, apiKey, apiSecret, solicitar = fetch }) {
  configurar({ cloudName, apiKey, apiSecret });
  const autorizacion = `Basic ${btoa(`${apiKey}:${apiSecret}`)}`;
  return async ({ tipo, prefijo }) => {
    if (!['upload', 'authenticated'].includes(tipo) ||
        !/^(eventaflex\/(logos|catalogo)\/[A-Za-z0-9_-]{1,128}_|negocios\/[A-Za-z0-9_-]{1,128}\/)$/.test(prefijo)) {
      throw new ErrorHttp(403);
    }
    try {
      const query = new URLSearchParams({ prefix: prefijo, invalidate: 'true' });
      const r = await solicitar(`https://api.cloudinary.com/v1_1/${cloudName}/resources/image/${tipo}?${query}`, {
        method: 'DELETE', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { Authorization: autorizacion },
      });
      if (r.status !== 200) { await r.body?.cancel(); throw new ErrorHttp(502); }
      const datos = await r.json();
      return { parcial: datos.partial === true };
    } catch { throw new ErrorHttp(502); }
  };
}

// v2.31 (DERCAS 22.2): Portafolio (JPEG) y Maqueta (PNG) privados, siempre
// `authenticated`. El handler ya autenticó y derivó el public_id del uid.
const ID_IMAGEN = /^negocios\/[A-Za-z0-9_-]{1,128}\/(portafolio|maqueta)\/[A-Za-z0-9_-]{1,128}$/;
const FORMATO = { 'image/jpeg': 'jpg', 'image/png': 'png' };
function referenciaImagen(publicId, mime) {
  if (typeof publicId !== 'string' || !ID_IMAGEN.test(publicId) || !FORMATO[mime] ||
      (publicId.split('/')[2] === 'maqueta') !== (mime === 'image/png')) throw new ErrorHttp(403);
}

export function crearImagenesCloudinary({ cloudName, apiKey, apiSecret, preset, solicitar = fetch,
  ahora = () => Date.now() / 1000, limite = 1000000, validar }) {
  configurar({ cloudName, apiKey, apiSecret });
  if (typeof preset !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(preset)) throw new Error('Preset no configurado');
  const api = `https://api.cloudinary.com/v1_1/${cloudName}/image`;
  return {
    async leer({ publicId, mime }) {
      referenciaImagen(publicId, mime);
      try {
        const timestamp = tiempo(ahora);
        const campos = { expires_at: String(timestamp + 60), format: FORMATO[mime], public_id: publicId,
          timestamp: String(timestamp), type: 'authenticated' };
        const query = new URLSearchParams({ ...campos, api_key: apiKey, signature: await firmar(campos, apiSecret) });
        const r = await solicitar(`${api}/download?${query}`, {
          redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
          headers: { Accept: mime, 'Cache-Control': 'no-store' },
        });
        if (r.status !== 200 || r.redirected ||
            r.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== mime) {
          await r.body?.cancel(); throw new ErrorHttp(502);
        }
        const bytes = await leerLimitado(r, limite);
        validar(bytes, mime);
        return bytes;
      } catch { throw new ErrorHttp(502); }
    },
    async subir({ publicId, mime, bytes, dimensiones }) {
      referenciaImagen(publicId, mime);
      if (!(bytes instanceof Uint8Array) || bytes.length > limite) throw new ErrorHttp(413);
      const copia = Uint8Array.from(bytes);
      try {
        const campos = { allowed_formats: FORMATO[mime], invalidate: 'true', overwrite: 'true',
          public_id: publicId, timestamp: String(tiempo(ahora)), type: 'authenticated', upload_preset: preset };
        const formulario = new FormData();
        for (const [clave, valor] of Object.entries(campos)) formulario.set(clave, valor);
        formulario.set('file', new Blob([copia], { type: mime }), `imagen.${FORMATO[mime]}`);
        formulario.set('api_key', apiKey);
        formulario.set('signature', await firmar(campos, apiSecret));
        const r = await solicitar(`${api}/upload`, {
          method: 'POST', body: formulario, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000),
        });
        if (r.status !== 200 || r.redirected || !/^application\/json(?:;|$)/i.test(r.headers.get('Content-Type') ?? '')) {
          await r.body?.cancel(); throw new ErrorHttp(502);
        }
        const d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await leerLimitado(r, 65536)));
        if (d.public_id !== publicId || d.type !== 'authenticated' || d.resource_type !== 'image' ||
            d.format !== FORMATO[mime] || !Number.isSafeInteger(d.bytes) || d.bytes < 1 || d.bytes > limite ||
            d.width !== dimensiones.ancho || d.height !== dimensiones.alto) throw new ErrorHttp(502);
        return { publicId };
      } catch { throw new ErrorHttp(502); }
    },
    async borrar({ publicId, mime }) {
      referenciaImagen(publicId, mime);
      try {
        const campos = { invalidate: 'true', public_id: publicId, timestamp: String(tiempo(ahora)), type: 'authenticated' };
        const formulario = new FormData();
        for (const [clave, valor] of Object.entries(campos)) formulario.set(clave, valor);
        formulario.set('api_key', apiKey);
        formulario.set('signature', await firmar(campos, apiSecret));
        const r = await solicitar(`${api}/destroy`, {
          method: 'POST', body: formulario, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
        });
        if (r.status !== 200) { await r.body?.cancel(); throw new ErrorHttp(502); }
        const d = await r.json();
        // Borrar lo que ya no existe también deja el estado correcto.
        if (!['ok', 'not found'].includes(d.result)) throw new ErrorHttp(502);
      } catch { throw new ErrorHttp(502); }
    },
  };
}
