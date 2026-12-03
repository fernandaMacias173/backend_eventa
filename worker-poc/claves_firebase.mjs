import { ErrorHttp, crearVerificador } from './token.mjs';
import { leerLimitado } from './logo.mjs';

// Fuente pública Google del firmante securetoken, no configurable desde HTTP/JWT.
const FUENTE = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const algoritmo = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

function vigencia(cabeceras) {
  const control = cabeceras.get('Cache-Control') ?? '';
  if (/\b(no-store|no-cache)\b/i.test(control)) return 0;
  const valores = [...control.matchAll(/(?:^|,)\s*max-age=(\d+)\s*(?=,|$)/gi)];
  if (valores.length !== 1) return 0;
  const edad = cabeceras.get('Age') ?? '0';
  if (!/^\d+$/.test(edad)) return 0;
  const segundos = Number(valores[0][1]);
  const edadSegundos = Number(edad);
  if (!Number.isSafeInteger(segundos) || !Number.isSafeInteger(edadSegundos)) return 0;
  return Math.max(0, Math.min(3600, segundos - edadSegundos)) * 1000;
}

export function crearResolverFirebase({ solicitar = fetch, ahora = Date.now } = {}) {
  let claves = new Map();
  let vence = 0;
  let pendiente;
  let ultimoIntento = -Infinity;
  let falloHasta = 0;

  async function actualizar() {
    if (pendiente) return pendiente;
    if (ahora() < falloHasta) throw new ErrorHttp(503);
    ultimoIntento = ahora();
    pendiente = Promise.resolve().then(async () => {
      try {
        const respuesta = await solicitar(FUENTE, {
          redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
        });
        if (respuesta.status !== 200 || respuesta.redirected ||
            !/^application\/json(?:;|$)/i.test(respuesta.headers.get('Content-Type') ?? '')) {
          await respuesta.body?.cancel();
          throw new ErrorHttp(503);
        }
        const cuerpo = JSON.parse(new TextDecoder('utf-8', { fatal: true })
          .decode(await leerLimitado(respuesta, 65536)));
        if (!Array.isArray(cuerpo.keys) || !cuerpo.keys.length || cuerpo.keys.length > 10) {
          throw new ErrorHttp(503);
        }
        const nuevas = new Map();
        for (const jwk of cuerpo.keys) {
          if (!jwk || jwk.kty !== 'RSA' || jwk.alg !== 'RS256' || jwk.use !== 'sig' ||
              typeof jwk.kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(jwk.kid) ||
              nuevas.has(jwk.kid) || typeof jwk.n !== 'string' ||
              !/^[A-Za-z0-9_-]{342,683}$/.test(jwk.n) || jwk.e !== 'AQAB' ||
              ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'jku', 'x5u'].some(campo => campo in jwk)) {
            throw new ErrorHttp(503);
          }
          // Solo se importan campos públicos previstos; nunca extensiones de origen.
          const clave = await crypto.subtle.importKey('jwk', {
            kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', use: 'sig',
          }, algoritmo, false, ['verify']);
          if (clave.algorithm.modulusLength < 2048 || clave.algorithm.modulusLength > 4096) {
            throw new ErrorHttp(503);
          }
          nuevas.set(jwk.kid, clave);
        }
        claves = nuevas;
        vence = ultimoIntento + vigencia(respuesta.headers);
        return nuevas;
      } catch {
        claves = new Map();
        vence = 0;
        falloHasta = ahora() + 30000;
        throw new ErrorHttp(503);
      } finally { pendiente = undefined; }
    });
    return pendiente;
  }

  return async kid => {
    if (typeof kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(kid)) throw new ErrorHttp(401);
    if (claves.size && !claves.has(kid) && ahora() - ultimoIntento < 30000) throw new ErrorHttp(401);
    let actuales = claves;
    if (ahora() >= vence) actuales = await actualizar();
    else if (!actuales.has(kid)) {
      // Evita un fetch por cada kid atacante; rotación puede esperar hasta 30 s.
      if (ahora() - ultimoIntento < 30000) throw new ErrorHttp(401);
      actuales = await actualizar();
    }
    const clave = actuales.get(kid);
    if (!clave) throw new ErrorHttp(401);
    return clave;
  };
}

export function crearVerificadorFirebase({ proyecto, solicitar = fetch, ahora = Date.now }) {
  return crearVerificador({ proyecto, resolverClave: crearResolverFirebase({ solicitar, ahora }),
    ahora: () => ahora() / 1000 });
}
