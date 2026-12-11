// v2.27 (DERCAS 7.4, 22.1, 23 y 24): soporte técnico remoto del superadmin.
//
// Rutas (todas POST con JSON, respuestas sin caché):
//  - /admin/soporte (panel web, `Authorization: Bearer <ID token>` con el
//    claim admin). Acciones sobre UN negocio, sin leer sus subcolecciones:
//      * recuperacion: código de un solo uso para que el dueño elija una
//        contraseña nueva. El superadmin ve el código, nunca la contraseña.
//      * correo: cambia el correo de acceso (Auth y `Negocios.correo`).
//      * desbloquear: anula el bloqueo por intentos fallidos (por negocio o
//        por alerta; la alerta queda atendida y sin correo, LOPDP).
//      * resincronizar: marca `Negocios.resincronizarEn` para que la app
//        reconecte y limpie su caché local.
//  - /cuenta/recuperar (app móvil, sin sesión): canjea el código y fija la
//    contraseña elegida por el dueño; cierra las sesiones anteriores.
//  - /seguridad/estado-bloqueo (app y panel, sin sesión): dice si el bloqueo
//    iniciado en `desde` ya fue anulado por soporte.
//
// Las APIs administrativas omiten las reglas: aquí se exige explícitamente el
// claim admin, que el negocio exista y no esté en borrado, y que nadie use
// estas rutas sobre la cuenta de un superadministrador. Cada acción del
// superadmin deja un registro sin datos personales en `AuditoriaSoporte`.
import { ErrorHttp } from './token.mjs';
import { normalizarCorreo, TIPOS_ACCESO } from './alertas.mjs';

export const VIGENCIA_CODIGO = 30 * 60;
export const MAX_INTENTOS_CODIGO = 5;
export const ACCIONES = ['recuperacion', 'correo', 'desbloquear', 'resincronizar'];
const MAX_CUERPO = 1024;
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const ID_ALERTA = /^[0-9a-f]{40}$/;
// 31 símbolos sin 0/O ni 1/I/L (se dictan bien por teléfono).
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const cabeceras = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Authorization' };
const responder = (estado, cuerpo) => Response.json(cuerpo, { status: estado, headers: cabeceras });
const texto = v => ({ stringValue: v });
const ahoraServidor = campo => ({ fieldPath: campo, setToServerValue: 'REQUEST_TIME' });

async function sha256(valor) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor)));
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Comparación en tiempo constante de dos hex de igual largo. */
function iguales(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Código de 8 símbolos legible por teléfono, como "K7PM-3QXD". */
export function generarCodigo(azar = n => crypto.getRandomValues(new Uint8Array(n))) {
  let c = '';
  // Rechazo de bytes ≥ 248 (8 × 31): cada símbolo es igual de probable.
  while (c.length < 8) {
    for (const x of azar(16)) if (x < 248 && c.length < 8) c += ALFABETO[x % 31];
  }
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
/** Normaliza lo que escribe el dueño: sin guion ni espacios, en mayúsculas. */
export function normalizarCodigo(valor) {
  if (typeof valor !== 'string') return null;
  const c = valor.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z2-9]{8}$/.test(c) ? c : null;
}
export const hashCodigo = (uid, codigo) => sha256(`recuperacion:${uid}:${codigo}`);
/** ID del registro de desbloqueo: sin el correo en claro. */
export async function idBloqueo(correo, tipo) {
  return (await sha256(`bloqueo:${tipo}:${correo}`)).slice(0, 40);
}

async function leerJson(solicitud, claves) {
  if (solicitud.method !== 'POST') throw new ErrorHttp(405);
  if (!/^application\/json\b/i.test(solicitud.headers.get('Content-Type') ?? '')) throw new ErrorHttp(415);
  const cuerpo = await solicitud.text();
  if (cuerpo.length > MAX_CUERPO) throw new ErrorHttp(413);
  let datos;
  try { datos = JSON.parse(cuerpo); } catch { throw new ErrorHttp(400); }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos) ||
      Object.keys(datos).some(k => !claves.includes(k))) throw new ErrorHttp(400);
  return datos;
}

export function crearSoporteRemoto({ verificarToken, admin, limitar, ahora = () => Date.now() / 1000 }) {
  async function limite(solicitud, prefijo) {
    if (!limitar) throw new ErrorHttp(503);
    const ip = solicitud.headers.get('CF-Connecting-IP') ?? '';
    const { success } = await limitar({ key: `${prefijo}:${ip}` });
    return success;
  }
  function auditoria(accion, negocioId, adminUid) {
    return {
      update: { name: admin.nombre(`AuditoriaSoporte/${crypto.randomUUID().replace(/-/g, '')}`), fields: {
        accion: texto(accion), negocioId: texto(negocioId), adminUid: texto(adminUid),
      } },
      currentDocument: { exists: false },
      updateTransforms: [ahoraServidor('creadoEn')],
    };
  }
  /** Negocio existente, fuera de borrado y cuyo dueño no es superadmin. */
  async function negocioAtendible(uid) {
    if (!UID.test(uid ?? '')) throw new ErrorHttp(400);
    const negocio = await admin.obtener(`Negocios/${uid}`);
    if (!negocio) throw new ErrorHttp(404);
    const borrado = await admin.obtener(`Eliminaciones/${uid}`);
    if (borrado && borrado.campos.estado?.stringValue !== 'fallida') throw new ErrorHttp(409);
    const usuario = await admin.buscarUsuario({ uid });
    if (!usuario || usuario.admin) throw new ErrorHttp(409);
    return { negocio, usuario };
  }
  function marcaDesbloqueo(tipo, id) {
    return {
      update: { name: admin.nombre(`BloqueosAcceso/${id}`), fields: { tipoAcceso: texto(tipo) } },
      updateMask: { fieldPaths: ['tipoAcceso'] },
      updateTransforms: [ahoraServidor('desbloqueadoEn')],
    };
  }

  async function accionAdmin(solicitud) {
    try {
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(solicitud.headers.get('Authorization') ?? '')?.[1];
      if (!token) throw new ErrorHttp(401);
      const sesion = await verificarToken(token);
      if (sesion.admin !== true) throw new ErrorHttp(403);
      const datos = await leerJson(solicitud, ['accion', 'negocioId', 'alertaId', 'correo']);
      if (!ACCIONES.includes(datos.accion)) throw new ErrorHttp(400);
      const quien = sesion.sub;

      if (datos.accion === 'desbloquear' && datos.alertaId !== undefined) {
        if (datos.negocioId !== undefined || !ID_ALERTA.test(datos.alertaId)) throw new ErrorHttp(400);
        const ruta = `AlertasSeguridad/${datos.alertaId}`;
        const alerta = await admin.obtener(ruta);
        if (!alerta) throw new ErrorHttp(404);
        const correo = alerta.campos.correo?.stringValue ?? '';
        const tipo = alerta.campos.tipoAcceso?.stringValue;
        if (alerta.campos.estado?.stringValue !== 'pendiente' || !correo || !TIPOS_ACCESO.includes(tipo)) {
          return responder(409, { error: 'alerta_atendida' });
        }
        const ok = await admin.confirmar([
          marcaDesbloqueo(tipo, await idBloqueo(correo, tipo)),
          // Igual que al atenderla a mano (reglas v2.21): sin correo, con quién y cuándo.
          { update: { name: admin.nombre(ruta), fields: { estado: texto('atendida'), correo: texto(''), atendidaPor: texto(quien) } },
            updateMask: { fieldPaths: ['estado', 'correo', 'atendidaPor'] },
            updateTransforms: [ahoraServidor('atendidaEn')],
            currentDocument: { updateTime: alerta.actualizado } },
          auditoria('desbloquear', '', quien),
        ]);
        if (ok === false) return responder(409, { error: 'alerta_atendida' });
        return responder(200, { estado: 'desbloqueada' });
      }
      if (datos.alertaId !== undefined) throw new ErrorHttp(400);
      if (datos.accion !== 'correo' && datos.correo !== undefined) throw new ErrorHttp(400);

      const uid = datos.negocioId;
      const { usuario } = await negocioAtendible(uid);
      const nombreNegocio = admin.nombre(`Negocios/${uid}`);

      if (datos.accion === 'recuperacion') {
        const codigo = generarCodigo();
        const vence = new Date((ahora() + VIGENCIA_CODIGO) * 1000).toISOString();
        // Un código nuevo reemplaza al anterior (solo hay uno vigente).
        await admin.confirmar([
          { update: { name: admin.nombre(`Recuperaciones/${uid}`), fields: {
            codigoHash: texto(await hashCodigo(uid, normalizarCodigo(codigo))),
            venceEn: { timestampValue: vence },
            intentos: { integerValue: '0' },
            creadaPor: texto(quien),
          } }, updateTransforms: [ahoraServidor('creadaEn')] },
          auditoria('recuperacion', uid, quien),
        ]);
        return responder(200, { codigo, venceEn: vence });
      }
      if (datos.accion === 'correo') {
        const correo = normalizarCorreo(datos.correo);
        if (!correo) throw new ErrorHttp(400);
        if (correo === usuario.correo.toLowerCase()) return responder(409, { error: 'mismo_correo' });
        const r = await admin.actualizarUsuario(uid, { email: correo, emailVerified: false });
        if (r === 'correo_en_uso') return responder(409, { error: 'correo_en_uso' });
        await admin.confirmar([
          { update: { name: nombreNegocio, fields: { correo: texto(correo) } },
            updateMask: { fieldPaths: ['correo'] }, currentDocument: { exists: true } },
          auditoria('correo', uid, quien),
        ]);
        return responder(200, { estado: 'actualizado' });
      }
      if (datos.accion === 'desbloquear') {
        const correo = normalizarCorreo(usuario.correo);
        if (!correo) return responder(409, { error: 'sin_correo' });
        await admin.confirmar([
          marcaDesbloqueo('app_dueno_negocio', await idBloqueo(correo, 'app_dueno_negocio')),
          auditoria('desbloquear', uid, quien),
        ]);
        return responder(200, { estado: 'desbloqueada' });
      }
      // resincronizar
      await admin.confirmar([
        { transform: { document: nombreNegocio, fieldTransforms: [ahoraServidor('resincronizarEn')] },
          currentDocument: { exists: true } },
        auditoria('resincronizar', uid, quien),
      ]);
      return responder(200, { estado: 'enviada' });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return responder(estado, { error: 'no_disponible' });
    }
  }

  // Respuesta única ante cualquier fallo del canje: no revela si el correo
  // existe, si hay código, si venció o cuántos intentos quedan.
  const invalido = () => responder(400, { error: 'codigo_invalido' });

  async function recuperar(solicitud) {
    try {
      if (!await limite(solicitud, 'recuperar')) return responder(429, { error: 'demasiadas_solicitudes' });
      const datos = await leerJson(solicitud, ['correo', 'codigo', 'clave']);
      const correo = normalizarCorreo(datos.correo);
      const codigo = normalizarCodigo(datos.codigo);
      if (!correo || !codigo || typeof datos.clave !== 'string' ||
          datos.clave.length < 6 || datos.clave.length > 128) throw new ErrorHttp(400);

      const usuario = await admin.buscarUsuario({ correo });
      if (!usuario || usuario.admin || usuario.deshabilitado) return invalido();
      const uid = usuario.uid;
      const ruta = `Recuperaciones/${uid}`;
      const control = await admin.obtener(ruta);
      if (!control) return invalido();
      const nombre = admin.nombre(ruta);
      const vence = Date.parse(control.campos.venceEn?.timestampValue ?? '') / 1000;
      const intentos = Number(control.campos.intentos?.integerValue ?? MAX_INTENTOS_CODIGO);
      if (!(vence > ahora()) || intentos >= MAX_INTENTOS_CODIGO) {
        await admin.confirmar([{ delete: nombre, currentDocument: { updateTime: control.actualizado } }]);
        return invalido();
      }
      if (!iguales(await hashCodigo(uid, codigo), control.campos.codigoHash?.stringValue)) {
        await admin.confirmar([intentos + 1 >= MAX_INTENTOS_CODIGO
          ? { delete: nombre, currentDocument: { updateTime: control.actualizado } }
          : { transform: { document: nombre, fieldTransforms: [{ fieldPath: 'intentos', increment: { integerValue: '1' } }] },
            currentDocument: { updateTime: control.actualizado } }]);
        return invalido();
      }
      const negocio = await admin.obtener(`Negocios/${uid}`);
      const borrado = await admin.obtener(`Eliminaciones/${uid}`);
      if (negocio?.campos.estado?.stringValue !== 'activo' ||
          (borrado && borrado.campos.estado?.stringValue !== 'fallida')) return invalido();
      // Un solo uso: se consume antes de cambiar la clave; si otra petición
      // lo consumió primero, la precondición falla y esta no cambia nada.
      const consumido = await admin.confirmar([
        { delete: nombre, currentDocument: { updateTime: control.actualizado } },
        auditoria('recuperacion_usada', uid, ''),
      ]);
      if (consumido === false) return invalido();
      await admin.actualizarUsuario(uid, { password: datos.clave, validSince: String(Math.floor(ahora())) });
      return responder(200, { estado: 'actualizada' });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return responder(estado, { error: 'no_disponible' });
    }
  }

  async function estadoBloqueo(solicitud) {
    try {
      if (!await limite(solicitud, 'bloqueo')) return responder(429, { error: 'demasiadas_solicitudes' });
      const datos = await leerJson(solicitud, ['correo', 'tipoAcceso', 'desde']);
      const correo = normalizarCorreo(datos.correo);
      if (!correo || !TIPOS_ACCESO.includes(datos.tipoAcceso) ||
          !Number.isSafeInteger(datos.desde) || datos.desde < 0 || datos.desde > ahora() + 60) throw new ErrorHttp(400);
      const marca = await admin.obtener(`BloqueosAcceso/${await idBloqueo(correo, datos.tipoAcceso)}`);
      const en = Date.parse(marca?.campos.desbloqueadoEn?.timestampValue ?? '') / 1000;
      return responder(200, { desbloqueado: en >= datos.desde });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return responder(estado, { error: 'no_disponible' });
    }
  }

  return { accionAdmin, recuperar, estadoBloqueo };
}
