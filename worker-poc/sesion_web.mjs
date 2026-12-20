// v2.30 (DERCAS 24.3): entrada a la App Web de clientes, una función de pago.
// POST /cuenta/sesion-web desde un origen de ORIGENES_WEB, sin cuerpo y con
// `Authorization: Bearer <ID token>` recién obtenido con correo y contraseña.
//
//  - Si el negocio está activo y tiene `accesoWeb: true`, responde
//    { estado: 'autorizada', token }: un custom token con `canal: 'web'`. Las
//    reglas de Firestore vuelven a exigir `accesoWeb` en cada operación, así
//    que quitar el acceso o suspender el negocio corta también las sesiones abiertas.
//  - Si no, responde 403 con el motivo y, cuando existe, el WhatsApp de soporte
//    (secreto `SOPORTE_WHATSAPP`). Nunca devuelve datos del negocio.
//
// Límite conocido: quien entre directo a Firebase Auth con un cliente propio
// obtiene una sesión sin marca (como la app móvil) y solo ve sus propios datos.
// Se cerrará con App Check al publicar la app en Play Store.
import { ErrorHttp } from './token.mjs';

/** Antigüedad máxima del inicio de sesión con contraseña que se acepta. */
export const MAX_ANTIGUEDAD_LOGIN = 5 * 60;
const cabeceras = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const responder = (estado, cuerpo) => Response.json(cuerpo, { status: estado, headers: cabeceras });

export function crearSesionWeb({ verificarToken, admin, firmarSesion, limitar, whatsapp, ahora = () => Date.now() / 1000 }) {
  const contacto = /^\d{8,15}$/.test(whatsapp ?? '') ? { whatsapp } : {};
  return async solicitud => {
    try {
      if (solicitud.method !== 'POST') throw new ErrorHttp(405);
      if (!limitar) throw new ErrorHttp(503);
      const { success } = await limitar({ key: `sesion-web:${solicitud.headers.get('CF-Connecting-IP') ?? ''}` });
      if (!success) return responder(429, { error: 'demasiadas_solicitudes' });

      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(solicitud.headers.get('Authorization') ?? '')?.[1];
      if (!token) throw new ErrorHttp(401);
      const sesion = await verificarToken(token);
      // Solo un inicio reciente con contraseña: un token viejo o robado no abre la web.
      if (sesion.firebase?.sign_in_provider !== 'password' ||
          ahora() - sesion.auth_time > MAX_ANTIGUEDAD_LOGIN) throw new ErrorHttp(401);
      if (sesion.admin === true) return responder(403, { error: 'cuenta_no_permitida' });

      const uid = sesion.sub;
      const usuario = await admin.buscarUsuario({ uid });
      if (!usuario || usuario.admin || usuario.deshabilitado) return responder(403, { error: 'cuenta_no_permitida' });
      const negocio = await admin.obtener(`Negocios/${uid}`);
      if (!negocio) return responder(403, { error: 'sin_negocio' });
      const borrado = await admin.obtener(`Eliminaciones/${uid}`);
      if (borrado && borrado.campos.estado?.stringValue !== 'fallida') return responder(403, { error: 'en_eliminacion' });
      // La suspensión va primero: pagar el acceso web no reactiva el negocio.
      if (negocio.campos.estado?.stringValue !== 'activo') return responder(403, { error: 'suspendido', ...contacto });
      if (negocio.campos.accesoWeb?.booleanValue !== true) return responder(403, { error: 'sin_acceso_web', ...contacto });

      return responder(200, { estado: 'autorizada', token: await firmarSesion(uid) });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return responder(estado, { error: 'no_disponible' });
    }
  };
}
