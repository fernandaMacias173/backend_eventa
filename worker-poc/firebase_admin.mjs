// B4 (DERCAS 20 y 24): acceso administrativo mínimo a Firestore e Identity
// Toolkit por REST. Estas APIs OMITEN las reglas: quien las usa (eliminacion.mjs)
// reproduce explícitamente propietario, suspensión, admin y bloqueo.
// No es una API general: solo leer/escribir el control, listar descendientes de
// un negocio, buscar su Soporte, borrar documentos y borrar su usuario.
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
