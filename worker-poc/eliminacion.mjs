// B4 (DERCAS 18, 22.1, 23 y 24; decisión 2026-12-06, opción a): borrado total
// de la cuenta ejecutado por el Worker.
//
// Protocolo (idempotente y reanudable):
//  - POST /cuenta/eliminar con `Authorization: Bearer <ID token>`.
//  - Inicio: exige reautenticación reciente (auth_time ≤ 5 min), rechaza admin
//    y negocios suspendidos, y crea `Eliminaciones/{uid}` (sin datos
//    personales). Desde ese momento las reglas bloquean escrituras del dueño.
//  - Cada llamada avanza un lote acotado (límite de subpeticiones de Workers
//    Free) y responde `{ estado, paso }`. La app repite la llamada hasta
//    `completada`. Si se interrumpe, la siguiente llamada continúa donde quedó
//    sin reabrir escrituras.
//  - Pasos: inicio → imagenes → subcolecciones (todos los descendientes de
//    Negocios/{uid} y el documento) → soporte → auth (barrido final de
//    imágenes para subidas en vuelo y, al final, el usuario de Auth).
//  - Las APIs administrativas omiten las reglas: aquí se reproducen
//    explícitamente propietario (uid del token), admin, suspensión y bloqueo.
import { ErrorHttp } from './token.mjs';

export const VENTANA_REAUTENTICACION = 300;
export const LOTE_DOCUMENTOS = 300;
// Presupuesto: ≤ 4 subpeticiones por unidad + ~7 fijas, bajo el límite de 50 de Workers Free.
const MAX_UNIDADES = 8;
const PASOS = ['inicio', 'imagenes', 'subcolecciones', 'soporte', 'auth'];
const cabeceras = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Authorization' };

/** Prefijos de Cloudinary del negocio (DERCAS 22.2): derivados solo del uid. */
export function prefijosImagenes(uid) {
  return [
    { tipo: 'upload', prefijo: `eventaflex/logos/${uid}_` },
    { tipo: 'upload', prefijo: `eventaflex/catalogo/${uid}_` },
    { tipo: 'authenticated', prefijo: `negocios/${uid}/` },
  ];
}

const texto = v => ({ stringValue: v });
const responder = (estado, cuerpo) => Response.json(cuerpo, { status: estado, headers: cabeceras });

export function crearEliminacion({ verificarToken, admin, borrarImagenes, ahora = () => Date.now() / 1000 }) {
  return async solicitud => {
    try {
      if (solicitud.method !== 'POST') throw new ErrorHttp(405);
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(solicitud.headers.get('Authorization') ?? '')?.[1];
      if (!token) throw new ErrorHttp(401);
      const datos = await verificarToken(token);
      // RN-04: el superadministrador nunca borra cuentas, ni la suya por esta vía.
      if (datos.admin === true) throw new ErrorHttp(403);
      const uid = datos.sub;
      const rutaControl = `Eliminaciones/${uid}`;
      const nombreControl = admin.nombre(rutaControl);

      let control = await admin.obtener(rutaControl);
      if (control?.campos.estado?.stringValue === 'completada') {
        return responder(200, { estado: 'completada', paso: 'auth' });
      }
      if (!control || control.campos.estado?.stringValue === 'fallida') {
        // Iniciar o reintentar tras `fallida`: identidad confirmada hace poco.
        if (!Number.isSafeInteger(datos.auth_time) || ahora() - datos.auth_time > VENTANA_REAUTENTICACION) {
          return responder(401, { error: 'reautenticacion' });
        }
        const negocio = await admin.obtener(`Negocios/${uid}`);
        if (negocio && negocio.campos.estado?.stringValue !== 'activo') throw new ErrorHttp(403);
        const escritura = control
          ? { update: { name: nombreControl, fields: { estado: texto('solicitada') } },
              updateMask: { fieldPaths: ['estado'] }, currentDocument: { updateTime: control.actualizado },
              updateTransforms: [{ fieldPath: 'actualizadoEn', setToServerValue: 'REQUEST_TIME' }] }
          : { update: { name: nombreControl, fields: {
                estado: texto('solicitada'), paso: texto('inicio'), intentos: { integerValue: '0' } } },
              currentDocument: { exists: false },
              updateTransforms: [
                { fieldPath: 'solicitadaEn', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'actualizadoEn', setToServerValue: 'REQUEST_TIME' },
              ] };
        await admin.confirmar([escritura]);
        // Releer: si otra llamada ganó la carrera, se continúa con su estado.
        control = await admin.obtener(rutaControl);
        if (!control) throw new ErrorHttp(503);
      }

      let paso = PASOS.includes(control.campos.paso?.stringValue) ? control.campos.paso.stringValue : 'inicio';
      let version = control.actualizado;
      let primeraEscritura = true;
      let completada = false;

      // Guarda el avance con precondición: si otra llamada avanzó, se detiene.
      async function guardar(nuevoPaso, estado = 'en_proceso') {
        const transformaciones = [{ fieldPath: 'actualizadoEn', setToServerValue: 'REQUEST_TIME' }];
        if (primeraEscritura) transformaciones.push({ fieldPath: 'intentos', increment: { integerValue: '1' } });
        const r = await admin.confirmar([{
          update: { name: nombreControl, fields: { estado: texto(estado), paso: texto(nuevoPaso) } },
          updateMask: { fieldPaths: ['estado', 'paso'] },
          currentDocument: { updateTime: version },
          updateTransforms: transformaciones,
        }]);
        if (r === false) return false;
        primeraEscritura = false;
        version = r[0]?.updateTime ?? version;
        paso = nuevoPaso;
        return true;
      }
      async function barrerImagenes() {
        let parcial = false;
        for (const p of prefijosImagenes(uid)) parcial = (await borrarImagenes(p)).parcial || parcial;
        return !parcial;
      }
      const borrar = nombres => admin.confirmar(nombres.map(n => ({ delete: n })));

      // Marca en_proceso al empezar (y cuenta el intento).
      if (!await guardar(paso)) return responder(409, { estado: 'en_proceso', paso });

      for (let unidad = 0; unidad < MAX_UNIDADES && !completada; unidad++) {
        let siguiente = paso;
        if (paso === 'inicio') {
          siguiente = 'imagenes';
        } else if (paso === 'imagenes') {
          if (await barrerImagenes()) siguiente = 'subcolecciones';
        } else if (paso === 'subcolecciones') {
          const nombres = await admin.descendientes(`Negocios/${uid}`, LOTE_DOCUMENTOS);
          if (nombres.length) await borrar(nombres);
          else { await borrar([admin.nombre(`Negocios/${uid}`)]); siguiente = 'soporte'; }
        } else if (paso === 'soporte') {
          const nombres = await admin.soportes(uid, LOTE_DOCUMENTOS);
          if (nombres.length) await borrar(nombres);
          else siguiente = 'auth';
        } else if (paso === 'auth') {
          // Barrido final: imágenes de subidas que estaban en vuelo.
          if (await barrerImagenes()) {
            await admin.borrarUsuario(uid);
            if (!await guardar('auth', 'completada')) return responder(409, { estado: 'en_proceso', paso });
            completada = true;
            break;
          }
        }
        if (siguiente !== paso && !await guardar(siguiente)) return responder(409, { estado: 'en_proceso', paso });
      }
      return responder(200, { estado: completada ? 'completada' : 'en_proceso', paso });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      // Sin detalles internos, tokens ni datos en la respuesta.
      return responder(estado, { error: 'no_disponible' });
    }
  };
}
