// B4 (DERCAS 20 y 24): acceso administrativo mínimo a Firestore e Identity
// Toolkit por REST. Estas APIs OMITEN las reglas: quien las usa (eliminacion.mjs)
// reproduce explícitamente propietario, suspensión, admin y bloqueo.
// No es una API general: solo leer/escribir el control, listar descendientes de
// un negocio, buscar su Soporte, borrar documentos y borrar su usuario; desde
// v2.27, buscar y actualizar un usuario para el soporte remoto (soporte_remoto.mjs).
import { ErrorHttp } from './token.mjs';

const UID = /^[A-Za-z0-9_-]{1,128}$/;
const RUTA = /^[A-Za-z0-9_-]{1,128}(\/[A-Za-z0-9_-]{1,128})*$/;

export function crearFirebaseAdmin({
  proyecto, obtenerToken, solicitar = fetch,
  firestoreBase = 'https://firestore.googleapis.com',
  authBase = 'https://identitytoolkit.googleapis.com',
}) {
  if (!/^[a-z][a-z0-9-]+$/.test(proyecto)) throw new Error('Proyecto no configurado');
  const raiz = `projects/${proyecto}/databases/(default)/documents`;
  const nombre = ruta => {
    if (!RUTA.test(ruta)) throw new ErrorHttp(400);
    return `${raiz}/${ruta}`;
  };

  async function llamar(url, { method = 'GET', cuerpo } = {}) {
    const r = await solicitar(url, {
      method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${await obtenerToken()}`, 'Content-Type': 'application/json' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await r.text();
    let datos = {};
    try { datos = texto ? JSON.parse(texto) : {}; } catch { /* respuesta no JSON */ }
    return { estado: r.status, datos };
  }

  return {
    nombre,

    /** Documento o null. `campos` en formato REST de Firestore. */
    async obtener(ruta) {
      const { estado, datos } = await llamar(`${firestoreBase}/v1/${nombre(ruta)}`);
      if (estado === 404) return null;
      if (estado !== 200) throw new ErrorHttp(503);
      return { campos: datos.fields ?? {}, actualizado: datos.updateTime };
    },

    /**
     * Escrituras atómicas (máximo 500). Devuelve los `writeResults` o `false`
     * si falló una precondición (otra llamada avanzó primero).
     */
    async confirmar(escrituras) {
      if (!escrituras.length) return [];
      if (escrituras.length > 500) throw new ErrorHttp(500);
      const { estado, datos } = await llamar(`${firestoreBase}/v1/${raiz}:commit`, {
        method: 'POST', cuerpo: { writes: escrituras },
      });
      if (estado === 200) return datos.writeResults ?? [];
      const motivo = datos?.error?.status;
      if (motivo === 'FAILED_PRECONDITION' || motivo === 'ALREADY_EXISTS' || motivo === 'NOT_FOUND') return false;
      throw new ErrorHttp(503);
    },

    /**
     * Nombres de hasta `limite` documentos descendientes de `ruta` (todas las
     * subcolecciones y niveles), como `recursiveDelete` del Admin SDK.
     */
    async descendientes(ruta, limite) {
      const { estado, datos } = await llamar(`${firestoreBase}/v1/${nombre(ruta)}:runQuery`, {
        method: 'POST',
        cuerpo: { structuredQuery: {
          from: [{ allDescendants: true }],
          select: { fields: [{ fieldPath: '__name__' }] },
          orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
          limit: limite,
        } },
      });
      if (estado !== 200 || !Array.isArray(datos)) throw new ErrorHttp(503);
      return datos.map(x => x.document?.name).filter(Boolean);
    },

    /** Nombres de hasta `limite` solicitudes de Soporte del negocio. */
    async soportes(uid, limite) {
      if (!UID.test(uid)) throw new ErrorHttp(400);
      const { estado, datos } = await llamar(`${firestoreBase}/v1/${raiz}:runQuery`, {
        method: 'POST',
        cuerpo: { structuredQuery: {
          from: [{ collectionId: 'Soporte' }],
          where: { fieldFilter: { field: { fieldPath: 'negocioId' }, op: 'EQUAL', value: { stringValue: uid } } },
          select: { fields: [{ fieldPath: '__name__' }] },
          limit: limite,
        } },
      });
      if (estado !== 200 || !Array.isArray(datos)) throw new ErrorHttp(503);
      return datos.map(x => x.document?.name).filter(Boolean);
    },

    /**
     * v2.27: hasta `limite` negocios cuyo `telefono` es exactamente alguna de
     * las `variantes` (máximo 10, límite de `IN`). Devuelve uid y campos.
     */
    async negociosPorTelefono(variantes, limite = 2) {
      if (!Array.isArray(variantes) || !variantes.length || variantes.length > 10 ||
          variantes.some(v => typeof v !== 'string' || !v || v.length > 20)) throw new ErrorHttp(400);
      const { estado, datos } = await llamar(`${firestoreBase}/v1/${raiz}:runQuery`, {
        method: 'POST',
        cuerpo: { structuredQuery: {
          from: [{ collectionId: 'Negocios' }],
          where: { fieldFilter: { field: { fieldPath: 'telefono' }, op: 'IN',
            value: { arrayValue: { values: variantes.map(v => ({ stringValue: v })) } } } },
          limit: limite,
        } },
      });
      if (estado !== 200 || !Array.isArray(datos)) throw new ErrorHttp(503);
      return datos.filter(x => x.document?.name).map(x => ({
        uid: x.document.name.split('/').pop(), campos: x.document.fields ?? {},
      }));
    },

    /**
     * v2.27 (soporte remoto): usuario de Auth por uid o por correo, o null.
     * Solo lo que el Worker necesita decidir: uid, correo, admin y si está deshabilitado.
     */
    async buscarUsuario({ uid, correo }) {
      if (uid !== undefined && !UID.test(uid)) throw new ErrorHttp(400);
      const cuerpo = uid !== undefined ? { localId: [uid] } : { email: [correo] };
      const { estado, datos } = await llamar(`${authBase}/v1/projects/${proyecto}/accounts:lookup`, {
        method: 'POST', cuerpo,
      });
      if (estado !== 200) throw new ErrorHttp(503);
      const u = datos.users?.[0];
      if (!u?.localId) return null;
      let claims = {};
      try { claims = u.customAttributes ? JSON.parse(u.customAttributes) : {}; } catch { claims = {}; }
      return { uid: u.localId, correo: u.email ?? '', admin: claims?.admin === true, deshabilitado: u.disabled === true };
    },

    /**
     * v2.27: cambia contraseña o correo del usuario. `validSince` cierra las
     * sesiones abiertas. Devuelve true, o 'correo_en_uso' si el correo ya
     * pertenece a otra cuenta.
     */
    async actualizarUsuario(uid, cambios) {
      if (!UID.test(uid)) throw new ErrorHttp(400);
      const permitidos = ['password', 'email', 'emailVerified', 'validSince'];
      if (Object.keys(cambios).some(k => !permitidos.includes(k))) throw new ErrorHttp(500);
      const { estado, datos } = await llamar(`${authBase}/v1/projects/${proyecto}/accounts:update`, {
        method: 'POST', cuerpo: { localId: uid, ...cambios },
      });
      if (estado === 200) return true;
      if (/EMAIL_EXISTS|DUPLICATE_EMAIL/.test(datos?.error?.message ?? '')) return 'correo_en_uso';
      throw new ErrorHttp(503);
    },

    /** Borra el usuario de Auth. Idempotente: si ya no existe, termina igual. */
    async borrarUsuario(uid) {
      if (!UID.test(uid)) throw new ErrorHttp(400);
      const { estado, datos } = await llamar(`${authBase}/v1/projects/${proyecto}/accounts:delete`, {
        method: 'POST', cuerpo: { localId: uid },
      });
      if (estado === 200) return;
      if (/USER_NOT_FOUND/.test(datos?.error?.message ?? '')) return;
      throw new ErrorHttp(503);
    },
  };
}
