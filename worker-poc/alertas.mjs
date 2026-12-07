// Alertas de intentos fallidos de acceso (DERCAS v2.21, 22.1 y 24).
//
// POST /seguridad/alerta-intentos con JSON { correo, tipoAcceso }.
//  - Se llama justo después de un bloqueo por intentos fallidos, sin sesión:
//    no hay token que verificar. Por eso:
//      * límite de peticiones por IP (binding de Cloudflare `LIMITE_ALERTAS`);
//        si falta el binding, la ruta falla cerrada (503);
//      * cuerpo pequeño y campos validados estrictamente;
//      * un solo documento por correo + tipo cada 15 minutos (ID derivado con
//        SHA-256): las repeticiones solo suman `reportes`, no crean más alertas.
//  - Escribe con la API administrativa (omite reglas). Ningún cliente puede
//    crear `AlertasSeguridad`; solo el superadmin las lee y las atiende.
//  - La respuesta es siempre la misma (202) para no revelar si el correo
//    existe ni si la alerta ya estaba registrada.
import { ErrorHttp } from './token.mjs';

export const TIPOS_ACCESO = ['app_dueno_negocio', 'panel_admin'];
export const VENTANA_ALERTA = 15 * 60;
const MAX_CUERPO = 1024;
const CORREO = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const cabeceras = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const responder = (estado, cuerpo) => Response.json(cuerpo, { status: estado, headers: cabeceras });

/** Correo normalizado o null si no es válido (máximo 100 caracteres). */
export function normalizarCorreo(valor) {
  if (typeof valor !== 'string') return null;
  const correo = valor.trim().toLowerCase();
  return correo.length <= 100 && CORREO.test(correo) ? correo : null;
}

/** ID estable por correo, tipo y ventana de 15 minutos (sin el correo en claro). */
export async function idAlerta(correo, tipo, segundos) {
  const ventana = Math.floor(segundos / VENTANA_ALERTA);
  const datos = new TextEncoder().encode(`${tipo}:${correo}:${ventana}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', datos));
  return [...hash.slice(0, 20)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function crearAlertaIntentos({ admin, limitar, ahora = () => Date.now() / 1000 }) {
  return async solicitud => {
    try {
      if (solicitud.method !== 'POST') throw new ErrorHttp(405);
      if (!/^application\/json\b/i.test(solicitud.headers.get('Content-Type') ?? '')) throw new ErrorHttp(415);
      const ip = solicitud.headers.get('CF-Connecting-IP') ?? '';
      if (!limitar) throw new ErrorHttp(503);
      const { success } = await limitar({ key: `alerta:${ip}` });
      if (!success) return responder(429, { error: 'demasiadas_solicitudes' });

      const texto = await solicitud.text();
      if (texto.length > MAX_CUERPO) throw new ErrorHttp(413);
      let datos;
      try { datos = JSON.parse(texto); } catch { throw new ErrorHttp(400); }
      if (!datos || typeof datos !== 'object' || Array.isArray(datos) ||
          Object.keys(datos).some(k => !['correo', 'tipoAcceso'].includes(k))) throw new ErrorHttp(400);
      const correo = normalizarCorreo(datos.correo);
      if (!correo || !TIPOS_ACCESO.includes(datos.tipoAcceso)) throw new ErrorHttp(400);

      const nombre = admin.nombre(`AlertasSeguridad/${await idAlerta(correo, datos.tipoAcceso, ahora())}`);
      const creada = await admin.confirmar([{
        update: { name: nombre, fields: {
          correo: { stringValue: correo },
          tipoAcceso: { stringValue: datos.tipoAcceso },
          estado: { stringValue: 'pendiente' },
          reportes: { integerValue: '1' },
        } },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'creadaEn', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'actualizadaEn', setToServerValue: 'REQUEST_TIME' },
        ],
      }]);
      if (creada === false) {
        // Ya existe en esta ventana: solo se cuenta la repetición.
        await admin.confirmar([{
          transform: { document: nombre, fieldTransforms: [
            { fieldPath: 'reportes', increment: { integerValue: '1' } },
            { fieldPath: 'actualizadaEn', setToServerValue: 'REQUEST_TIME' },
          ] },
          currentDocument: { exists: true },
        }]);
      }
      return responder(202, { estado: 'recibida' });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return responder(estado, { error: 'no_disponible' });
    }
  };
}
