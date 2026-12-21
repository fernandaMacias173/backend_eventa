import { crearVerificadorFirebase } from '../worker-poc/claves_firebase.mjs';
import { crearConsultaEstado, crearPocLogo } from '../worker-poc/logo.mjs';
import { crearBorradoCloudinary, crearImagenesCloudinary, crearLecturaCloudinary, crearSubidaCloudinary } from '../worker-poc/cloudinary.mjs';
import { crearImagenesPrivadas, rutaImagen, validarImagen } from '../worker-poc/imagenes.mjs';
import { crearAlertaIntentos } from '../worker-poc/alertas.mjs';
import { crearEliminacion } from '../worker-poc/eliminacion.mjs';
import { crearFirebaseAdmin } from '../worker-poc/firebase_admin.mjs';
import { crearFirmanteSesionWeb, crearTokenServicio } from '../worker-poc/google_oauth.mjs';
import { crearSesionWeb } from '../worker-poc/sesion_web.mjs';
import { crearSoporteRemoto } from '../worker-poc/soporte_remoto.mjs';
import { crearVerificacionNegocio } from '../worker-poc/verificacion_negocio.mjs';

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
  let proyectoAnterior, verificarToken, tokenServicio, correoServicio;
  function verificador(env) {
    if (!verificarToken || proyectoAnterior !== env.FIREBASE_PROJECT_ID) {
      verificarToken = crearVerificadorFirebase({ proyecto: env.FIREBASE_PROJECT_ID, solicitar, ahora });
      proyectoAnterior = env.FIREBASE_PROJECT_ID;
    }
    return verificarToken;
  }
  function adminFirebase(env) {
    if (!tokenServicio || correoServicio !== env.FIREBASE_SA_CORREO) {
      tokenServicio = crearTokenServicio({ correo: env.FIREBASE_SA_CORREO, clavePrivada: env.FIREBASE_SA_CLAVE, solicitar, ahora });
      correoServicio = env.FIREBASE_SA_CORREO;
    }
    return crearFirebaseAdmin({ proyecto: env.FIREBASE_PROJECT_ID, obtenerToken: tokenServicio, solicitar });
  }
  // POST con CORS: la app móvil llega sin Origin; el panel web, desde un
  // origen de ORIGENES_WEB (con preflight). `cabeceras`: las que admite.
  async function conCors(request, env, cabeceras, manejar) {
    const solicitante = request.headers.get('Origin');
    let permitido;
    if (solicitante !== null) {
      const lista = JSON.parse(env.ORIGENES_WEB ?? '[]');
      if (!Array.isArray(lista) || lista.length > 20) throw new Error('CORS invalido');
      if (!new Set(lista.map(valor => origen(valor, true))).has(solicitante)) return finalizar(respuestaError(403));
      permitido = solicitante;
    }
    if (request.method === 'OPTIONS') {
      const headers = (request.headers.get('Access-Control-Request-Headers') ?? '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
      if (!permitido || request.headers.get('Access-Control-Request-Method') !== 'POST' ||
          headers.some(h => !cabeceras.includes(h))) return finalizar(respuestaError(403));
      return finalizar(new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': cabeceras.map(h => h === 'content-type' ? 'Content-Type' : 'Authorization').join(', '),
      } }), permitido);
    }
    return finalizar(await manejar(request), permitido);
  }
  const limitador = env => env.LIMITE_ALERTAS ? opciones => env.LIMITE_ALERTAS.limit(opciones) : undefined;
  // v2.21: alerta de intentos fallidos (app y panel).
  async function alertaIntentos(request, env) {
    return conCors(request, env, ['content-type'], solicitud =>
      crearAlertaIntentos({ admin: adminFirebase(env), limitar: limitador(env), ahora: () => ahora() / 1000 })(solicitud));
  }
  // v2.27: soporte técnico remoto (soporte_remoto.mjs).
  function soporteRemoto(env) {
    return crearSoporteRemoto({ verificarToken: verificador(env), admin: adminFirebase(env),
      limitar: limitador(env), ahora: () => ahora() / 1000 });
  }
  // v2.30: entrada a la App Web de clientes, con acceso pagado (sesion_web.mjs).
  function sesionWeb(env) {
    return crearSesionWeb({ verificarToken: verificador(env), admin: adminFirebase(env),
      firmarSesion: crearFirmanteSesionWeb({ correo: env.FIREBASE_SA_CORREO, clavePrivada: env.FIREBASE_SA_CLAVE, ahora }),
      limitar: limitador(env), whatsapp: env.SOPORTE_WHATSAPP, ahora: () => ahora() / 1000 });
  }
  // B4: borrado total (DERCAS 18 y 24). Solo apps móviles: sin CORS.
  async function eliminarCuenta(request, env) {
    const admin = adminFirebase(env);
    const borrarImagenes = crearBorradoCloudinary({ cloudName: env.CLOUDINARY_CLOUD_NAME,
      apiKey: env.CLOUDINARY_API_KEY, apiSecret: env.CLOUDINARY_API_SECRET, solicitar });
    return crearEliminacion({ verificarToken: verificador(env), admin, borrarImagenes,
      ahora: () => ahora() / 1000 })(request);
  }
  // v2.31: imágenes privadas del Portafolio y la Maqueta (imagenes.mjs).
  // Sin Origin (app móvil) o desde ORIGENES_WEB (App Web), con preflight.
  async function imagenes(request, env) {
    const solicitante = request.headers.get('Origin');
    let permitido;
    if (solicitante !== null) {
      const lista = JSON.parse(env.ORIGENES_WEB ?? '[]');
      if (!Array.isArray(lista) || lista.length > 20) throw new Error('CORS invalido');
      if (!new Set(lista.map(valor => origen(valor, true))).has(solicitante)) return finalizar(respuestaError(403));
      permitido = solicitante;
    }
    if (request.method === 'OPTIONS') {
      const headers = (request.headers.get('Access-Control-Request-Headers') ?? '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
      if (!permitido || !['GET', 'PUT', 'DELETE'].includes(request.headers.get('Access-Control-Request-Method')) ||
          headers.some(h => !['authorization', 'content-type'].includes(h))) return finalizar(respuestaError(403));
      return finalizar(new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      } }), permitido);
    }
    const nube = crearImagenesCloudinary({ cloudName: env.CLOUDINARY_CLOUD_NAME, apiKey: env.CLOUDINARY_API_KEY,
      apiSecret: env.CLOUDINARY_API_SECRET, preset: env.CLOUDINARY_UPLOAD_PRESET, solicitar,
      ahora: () => ahora() / 1000, validar: validarImagen });
    const admin = adminFirebase(env);
    const manejar = crearImagenesPrivadas({
      verificarToken: verificador(env),
      consultarEstado: crearConsultaEstado({ proyecto: env.FIREBASE_PROJECT_ID, solicitar }),
      enEliminacion: async uid => {
        const borrado = await admin.obtener(`Eliminaciones/${uid}`);
        return borrado !== null && borrado.campos.estado?.stringValue !== 'fallida';
      },
      leer: nube.leer, subir: nube.subir, borrar: nube.borrar,
    });
    return finalizar(await manejar(request), permitido);
  }
  return {
    async fetch(request, env) {
      let respuesta, origenPermitido;
      try {
        // B4 (apps móviles, sin Origin): no depende de la configuración del logo.
        const ruta = new URL(request.url);
        if (ruta.pathname === '/cuenta/eliminar') {
          if (ruta.search || ruta.hash || request.headers.get('Origin') !== null) return finalizar(respuestaError(403));
          return finalizar(await eliminarCuenta(request, env));
        }
        if (ruta.pathname === '/seguridad/alerta-intentos') {
          if (ruta.search || ruta.hash) return finalizar(respuestaError(404));
          return await alertaIntentos(request, env);
        }
        // v2.27: el canje del código es solo para la app móvil (sin Origin).
        if (ruta.pathname === '/cuenta/recuperar') {
          if (ruta.search || ruta.hash || request.headers.get('Origin') !== null) return finalizar(respuestaError(403));
          return finalizar(await soporteRemoto(env).recuperar(request));
        }
        // v2.27: verificación previa a "Recuperar por WhatsApp" (solo la app móvil).
        if (ruta.pathname === '/cuenta/verificar-negocio') {
          if (ruta.search || ruta.hash || request.headers.get('Origin') !== null) return finalizar(respuestaError(403));
          return finalizar(await crearVerificacionNegocio({ admin: adminFirebase(env), limitar: limitador(env),
            whatsapp: env.SOPORTE_WHATSAPP, ahora: () => ahora() / 1000 })(request));
        }
        if (ruta.pathname === '/seguridad/estado-bloqueo') {
          if (ruta.search || ruta.hash) return finalizar(respuestaError(404));
          return await conCors(request, env, ['content-type'], s => soporteRemoto(env).estadoBloqueo(s));
        }
        // v2.30: solo desde el navegador (Origin obligatorio y autorizado).
        if (ruta.pathname === '/cuenta/sesion-web') {
          if (ruta.search || ruta.hash) return finalizar(respuestaError(404));
          if (request.headers.get('Origin') === null) return finalizar(respuestaError(403));
          return await conCors(request, env, ['authorization', 'content-type'], s => sesionWeb(env)(s));
        }
        if (rutaImagen(ruta.pathname)) return await imagenes(request, env);
        if (ruta.pathname === '/admin/soporte') {
          if (ruta.search || ruta.hash) return finalizar(respuestaError(404));
          return await conCors(request, env, ['authorization', 'content-type'], s => soporteRemoto(env).accionAdmin(s));
        }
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
          verificador(env);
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
