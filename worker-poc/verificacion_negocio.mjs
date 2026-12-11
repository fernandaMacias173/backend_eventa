// v2.27 (DERCAS 7.4, 22.1 y 24): "No tengo acceso a mi correo (Recuperar por
// WhatsApp)". POST /cuenta/verificar-negocio con JSON { dato } (correo o
// teléfono del registro), desde la app móvil y sin sesión.
//
//  - Solo responde { existe: true, whatsapp } o { existe: false }. Nunca
//    devuelve el nombre ni otro dato del negocio (decisión de la responsable,
//    excepción consciente a la regla de no enumerar cuentas de v2.21, mitigada
//    con el límite por IP).
//  - El número de soporte vive en el secreto `SOPORTE_WHATSAPP` del Worker:
//    no está en la app, ni en el repositorio público, y solo se entrega a
//    quien escribió los datos de un negocio registrado y activo.
//  - Si existe, el Worker crea la solicitud en `Soporte` (categoría acceso,
//    prioridad crítica, origen `recuperacion_whatsapp`, enlazada al negocio)
//    para que el superadmin abra su ficha y genere el código. Una por negocio
//    y día: las repeticiones no llenan la bandeja.
import { ErrorHttp } from './token.mjs';
import { normalizarCorreo } from './alertas.mjs';

const MAX_CUERPO = 512;
const cabeceras = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const responder = (estado, cuerpo) => Response.json(cuerpo, { status: estado, headers: cabeceras });
const texto = v => ({ stringValue: v });
export const MENSAJE_SOLICITUD = 'Pide un código de recuperación por WhatsApp: no tiene acceso a su correo. ' +
  'Confirma su identidad por WhatsApp antes de generar el código desde la ficha del negocio.';

/**
 * Formas en que pudo guardarse el teléfono (el registro no impone formato):
 * tal cual, solo dígitos, y en Ecuador con 0 inicial, 593 o +593.
 */
export function variantesTelefono(valor) {
  if (typeof valor !== 'string') return null;
  const tal = valor.trim();
  const d = tal.replace(/\D/g, '');
  if (d.length < 7 || d.length > 15 || !/^[+\d\s()-]{7,20}$/.test(tal)) return null;
  const nacional = d.startsWith('593') && d.length === 12 ? d.slice(3) : d.length === 10 && d.startsWith('0') ? d.slice(1) : null;
  const v = new Set([tal, d]);
  if (nacional) {
    for (const x of [`0${nacional}`, `593${nacional}`, `+593${nacional}`,
      `0${nacional.slice(0, 2)} ${nacional.slice(2, 5)} ${nacional.slice(5)}`,
      `+593 ${nacional.slice(0, 2)} ${nacional.slice(2, 5)} ${nacional.slice(5)}`]) v.add(x);
  }
  return [...v].filter(x => x.length <= 20).slice(0, 10);
}

async function idSolicitud(uid, segundos) {
  const dia = Math.floor(segundos / 86400);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`whatsapp:${uid}:${dia}`)));
  return 'rw' + [...hash.slice(0, 15)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function crearVerificacionNegocio({ admin, limitar, whatsapp, ahora = () => Date.now() / 1000 }) {
  return async solicitud => {
    try {
      if (solicitud.method !== 'POST') throw new ErrorHttp(405);
      if (!/^application\/json\b/i.test(solicitud.headers.get('Content-Type') ?? '')) throw new ErrorHttp(415);
      if (!limitar) throw new ErrorHttp(503);
      const { success } = await limitar({ key: `verificar:${solicitud.headers.get('CF-Connecting-IP') ?? ''}` });
      if (!success) return responder(429, { error: 'demasiadas_solicitudes' });
      const cuerpo = await solicitud.text();
      if (cuerpo.length > MAX_CUERPO) throw new ErrorHttp(413);
      let datos;
      try { datos = JSON.parse(cuerpo); } catch { throw new ErrorHttp(400); }
      if (!datos || typeof datos !== 'object' || Array.isArray(datos) ||
          Object.keys(datos).some(k => k !== 'dato') || typeof datos.dato !== 'string') throw new ErrorHttp(400);
      if (!/^\d{8,15}$/.test(whatsapp ?? '')) throw new ErrorHttp(503);

      // Candidato: por correo (Auth) o por teléfono (Negocios.telefono).
      let uid, negocio;
      if (datos.dato.includes('@')) {
        const correo = normalizarCorreo(datos.dato);
        if (!correo) throw new ErrorHttp(400);
        const usuario = await admin.buscarUsuario({ correo });
        if (usuario && !usuario.admin && !usuario.deshabilitado) {
          uid = usuario.uid;
          negocio = (await admin.obtener(`Negocios/${uid}`))?.campos;
        }
      } else {
        const variantes = variantesTelefono(datos.dato);
        if (!variantes) throw new ErrorHttp(400);
        const encontrados = await admin.negociosPorTelefono(variantes, 5);
        const activo = encontrados.find(n => n.campos.estado?.stringValue === 'activo');
        if (activo) ({ uid, campos: negocio } = activo);
      }
      if (!uid || negocio?.estado?.stringValue !== 'activo') return responder(200, { existe: false });
      const borrado = await admin.obtener(`Eliminaciones/${uid}`);
      if (borrado && borrado.campos.estado?.stringValue !== 'fallida') return responder(200, { existe: false });

      const nombre = (negocio.nombre?.stringValue ?? '').trim().slice(0, 80);
      const telefono = (negocio.telefono?.stringValue ?? '').trim();
      const correoNegocio = (negocio.correo?.stringValue ?? '').trim();
      // Mismos campos y límites que las reglas de Soporte (v2.11 y v2.27).
      await admin.confirmar([{
        update: { name: admin.nombre(`Soporte/${await idSolicitud(uid, ahora())}`), fields: {
          negocioId: texto(uid),
          nombreNegocio: texto(nombre.length >= 2 ? nombre : 'Negocio sin nombre'),
          mensaje: texto(MENSAJE_SOLICITUD),
          estado: texto('abierto'),
          categoria: texto('acceso'),
          prioridad: texto('critica'),
          origen: texto('recuperacion_whatsapp'),
          ...(telefono.length >= 7 && telefono.length <= 20 ? { telefonoContacto: texto(telefono) } : {}),
          ...(correoNegocio.length >= 5 && correoNegocio.length <= 100 ? { correoContacto: texto(correoNegocio) } : {}),
        } },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'creadoEn', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'actualizadoEn', setToServerValue: 'REQUEST_TIME' },
        ],
      }]);
      // `false`: ya había una solicitud de hoy; no se duplica.
      return responder(200, { existe: true, whatsapp });
    } catch (error) {
      const estado = error instanceof ErrorHttp ? error.estado : 503;
      return responder(estado, { error: 'no_disponible' });
    }
  };
}
