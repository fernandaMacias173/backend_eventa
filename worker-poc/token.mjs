// Núcleo local: resolverClave es una dependencia de servidor, nunca del cliente.
// claves_firebase.mjs conecta la fuente pública JWK fija; no hay claves del cliente.
export class ErrorHttp extends Error {
  constructor(estado) { super('Solicitud rechazada'); this.estado = estado; }
}

function bytesBase64url(texto) {
  if (!/^[A-Za-z0-9_-]+$/.test(texto)) throw new ErrorHttp(401);
  return Uint8Array.from(atob(texto.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

export function crearVerificador({ proyecto, resolverClave, ahora = () => Date.now() / 1000 }) {
  if (!/^[a-z][a-z0-9-]+$/.test(proyecto)) throw new Error('Proyecto no configurado');
  return async token => {
    try {
      if (typeof token !== 'string' || token.length > 16384) throw new ErrorHttp(401);
      const partes = token.split('.');
      if (partes.length !== 3) throw new ErrorHttp(401);
      const json = parte => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytesBase64url(parte)));
      const cabecera = json(partes[0]);
      const datos = json(partes[1]);
      if (cabecera.alg !== 'RS256' || typeof cabecera.kid !== 'string' ||
          !cabecera.kid || cabecera.kid.length > 256 || cabecera.crit !== undefined ||
          cabecera.jku !== undefined || cabecera.jwk !== undefined || cabecera.x5u !== undefined) {
        throw new ErrorHttp(401);
      }
      const tiempo = ahora();
      if (datos.aud !== proyecto || datos.iss !== `https://securetoken.google.com/${proyecto}` ||
          typeof datos.sub !== 'string' || !datos.sub || datos.sub.length > 128 ||
          !Number.isSafeInteger(datos.exp) || datos.exp <= tiempo ||
          !Number.isSafeInteger(datos.iat) || datos.iat < 0 || datos.iat > tiempo || datos.iat >= datos.exp ||
          !Number.isSafeInteger(datos.auth_time) || datos.auth_time > datos.iat || datos.auth_time < 0 ||
          (datos.nbf !== undefined && (!Number.isSafeInteger(datos.nbf) || datos.nbf > tiempo))) {
        throw new ErrorHttp(401);
      }
      const clave = await resolverClave(cabecera.kid);
      if (!clave || clave.type !== 'public' || clave.algorithm.name !== 'RSASSA-PKCS1-v1_5' ||
          clave.algorithm.hash.name !== 'SHA-256' || clave.algorithm.modulusLength < 2048 ||
          !await crypto.subtle.verify('RSASSA-PKCS1-v1_5', clave, bytesBase64url(partes[2]),
            new TextEncoder().encode(`${partes[0]}.${partes[1]}`))) throw new ErrorHttp(401);
      // La consulta de claves puede tardar: no aceptar un token expirado al volver.
      if (datos.exp <= ahora()) throw new ErrorHttp(401);
      return datos;
    } catch (error) {
      if (error instanceof ErrorHttp) throw error;
      // Ni errores de criptografía ni tokens aparecen en respuestas o logs.
      throw new ErrorHttp(401);
    }
  };
}
