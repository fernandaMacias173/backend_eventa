// Fuente oficial del firmante securetoken; nunca URL/key derivada de JWT.
import { ErrorHttp, crearVerificador } from './token.mjs';
const FUENTE = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const algoritmo = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
function vigencia(c) {
  const control = c.get('Cache-Control') ?? '';
  if (/\b(no-store|no-cache)\b/i.test(control)) return 0;
  const valores = [...control.matchAll(/(?:^|,)\s*max-age=(\d+)\s*(?=,|$)/gi)];
  if (valores.length !== 1 || !/^\d+$/.test(c.get('Age') ?? '0')) return 0;
  const segundos = Number(valores[0][1]), edad = Number(c.get('Age') ?? '0');
  return Number.isSafeInteger(segundos) && Number.isSafeInteger(edad) ? Math.max(0, Math.min(3600, segundos - edad)) * 1000 : 0;
}
export function crearResolverFirebase({ solicitar = fetch, ahora = Date.now } = {}) {
  let claves = new Map(), vence = 0, pendiente, ultimoIntento = -Infinity, falloHasta = 0;
  async function actualizar() {
    if (pendiente) return pendiente;
    if (ahora() < falloHasta) throw new ErrorHttp(503);
    ultimoIntento = ahora();
    pendiente = Promise.resolve().then(async () => {
      try {
        const r = await solicitar(FUENTE, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(5000) });
        if (r.status !== 200 || r.redirected || !/^application\/json(?:;|$)/i.test(r.headers.get('Content-Type') ?? '')) throw new ErrorHttp(503);
        const cuerpo = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(await r.arrayBuffer())));
        if (!Array.isArray(cuerpo.keys) || !cuerpo.keys.length || cuerpo.keys.length > 10) throw new ErrorHttp(503);
        const nuevas = new Map();
        for (const k of cuerpo.keys) {
          if (!k || k.kty !== 'RSA' || k.alg !== 'RS256' || k.use !== 'sig' || typeof k.kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(k.kid) || nuevas.has(k.kid) || typeof k.n !== 'string' || !/^[A-Za-z0-9_-]{342,683}$/.test(k.n) || k.e !== 'AQAB' || ['d','p','q','dp','dq','qi','oth','jku','x5u'].some(x => x in k)) throw new ErrorHttp(503);
          const c = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', use: 'sig' }, algoritmo, false, ['verify']);
          if (c.algorithm.modulusLength < 2048 || c.algorithm.modulusLength > 4096) throw new ErrorHttp(503);
          nuevas.set(k.kid, c);
        }
        claves = nuevas; vence = ultimoIntento + vigencia(r.headers); return nuevas;
      } catch (error) {
        if (error instanceof ErrorHttp) throw error;
        claves = new Map(); vence = 0; falloHasta = ahora() + 30000; throw new ErrorHttp(503);
      } finally { pendiente = undefined; }
    }); return pendiente;
  }
  return async kid => {
    if (typeof kid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(kid)) throw new ErrorHttp(401);
    if (claves.size && !claves.has(kid) && ahora() - ultimoIntento < 30000) throw new ErrorHttp(401);
    let actuales = claves;
    if (ahora() >= vence) actuales = await actualizar();
    else if (!actuales.has(kid)) { if (ahora() - ultimoIntento < 30000) throw new ErrorHttp(401); actuales = await actualizar(); }
    const c = actuales.get(kid); if (!c) throw new ErrorHttp(401); return c;
  };
}
export function crearVerificadorFirebase({ proyecto, solicitar = fetch, ahora = Date.now }) {
  return crearVerificador({ proyecto, resolverClave: crearResolverFirebase({ solicitar, ahora }), ahora: () => ahora() / 1000 });
}