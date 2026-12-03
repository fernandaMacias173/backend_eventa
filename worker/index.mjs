import { crearVerificadorFirebase } from '../worker-poc/claves_firebase.mjs';
import { crearConsultaEstado, crearPocLogo } from '../worker-poc/logo.mjs';
import { crearLecturaCloudinary, crearSubidaCloudinary } from '../worker-poc/cloudinary.mjs';

function origen(valor, permitirLocal = false) {
  if (typeof valor !== 'string' || !valor) throw new Error('Origen pendiente');
  const url = new URL(valor);
  if (url.origin !== valor || url.username || url.password ||
      (url.protocol !== 'https:' && !(permitirLocal && url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('Origen invalido');
  return valor;
}
function respuestaError(estado) {
  return new Response('Solicitud no disponible o no autorizada', { status: estado });
}

export function crearWorker({ solicitar = fetch, ahora = Date.now } = {}) {
  let proyectoAnterior, verificarToken;
  return {
    async fetch(request, env) {
      console.log('ENV', Object.keys(env));
      let respuesta, origenPermitido;
      try {
        const origenPublico = origen(env.ORIGEN_PUBLICO);
        const lista = JSON.parse(env.ORIGENES_WEB ?? '[]');
        if (!Array.isArray(lista) || lista.length > 20) throw new Error('CORS invalido');
        const permitidos = new Set(lista.map(valor => origen(valor, true)));
        const solicitante = request.headers.get('Origin');
        if (solicitante !== null) {
          if (!permitidos.has(solicitante)) return finalizar(respuestaError(403));
          origenPermitido = solicitante;
        }
        const url = new URL(request.url);
        if (!/^\/negocios\/[A-Za-z0-9_-]{1,128}\/logo\/logo\.png$/.test(url.pathname) ||
            url.search || url.hash || /%|\\/.test(request.url)) return finalizar(respuestaError(404), origenPermitido);
        if (request.method === 'OPTIONS') {
          const metodo = request.headers.get('Access-Control-Request-Method');
          const headers = (request.headers.get('Access-Control-Request-Headers') ?? '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
          if (!origenPermitido || !['GET', 'PUT'].includes(metodo) ||
              headers.some(h => !['authorization', 'content-type'].includes(h))) respuesta = respuestaError(403);
          else respuesta = new Response(null, { status: 204, headers: {
            'Access-Control-Allow-Methods': 'GET, PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          } });
        } else {
          // Configuración incompleta falla antes de tocar Firebase/Cloudinary.
          const config = { cloudName: env.CLOUDINARY_CLOUD_NAME, apiKey: env.CLOUDINARY_API_KEY,
            apiSecret: env.CLOUDINARY_API_SECRET, preset: env.CLOUDINARY_UPLOAD_PRESET, solicitar, ahora: () => ahora() / 1000 };
          const obtenerLogo = crearLecturaCloudinary(config), subirLogo = crearSubidaCloudinary(config);
          if (!verificarToken || proyectoAnterior !== env.FIREBASE_PROJECT_ID) {
            verificarToken = crearVerificadorFirebase({ proyecto: env.FIREBASE_PROJECT_ID, solicitar, ahora });
            proyectoAnterior = env.FIREBASE_PROJECT_ID;
          }
          const consultarEstado = crearConsultaEstado({ proyecto: env.FIREBASE_PROJECT_ID, solicitar });
          respuesta = await crearPocLogo({ verificarToken, consultarEstado, obtenerLogo, subirLogo, origenPublico })(request);
        }
      } catch { respuesta = respuestaError(503); }
      return finalizar(respuesta, origenPermitido);
    },
  };
}
function finalizar(respuesta, permitido) {
  const headers = new Headers(respuesta.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Vary', 'Authorization, Origin');
  if (permitido) headers.set('Access-Control-Allow-Origin', permitido);
  return new Response(respuesta.body, { status: respuesta.status, headers });
}
export default crearWorker();
