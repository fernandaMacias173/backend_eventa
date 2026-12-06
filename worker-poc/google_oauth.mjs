// B4 (DERCAS 20 y 24): token OAuth de la cuenta de servicio para las APIs
// administrativas de Firestore e Identity Toolkit. La clave privada vive solo
// en los secretos del Worker; nunca se imprime ni se devuelve.
import { ErrorHttp } from './token.mjs';

export const ALCANCES = [
  'https://www.googleapis.com/auth/datastore',
  'https://www.googleapis.com/auth/identitytoolkit',
].join(' ');
const AUDIENCIA = 'https://oauth2.googleapis.com/token';

function base64url(bytes) {
  let texto = '';
  for (const b of bytes) texto += String.fromCharCode(b);
  return btoa(texto).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const json64 = valor => base64url(new TextEncoder().encode(JSON.stringify(valor)));

async function importarClave(pem) {
  // Acepta saltos de línea reales o escapados (\n) tal como vienen del JSON.
  const cuerpo = String(pem).replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(cuerpo)) throw new Error('Clave privada inválida');
  const der = Uint8Array.from(atob(cuerpo), c => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/**
 * Devuelve una función que entrega un access token vigente (con caché en la
 * memoria del isolate y margen de 5 minutos).
 */
export function crearTokenServicio({ correo, clavePrivada, solicitar = fetch, ahora = Date.now }) {
  if (typeof correo !== 'string' || !/^[^\s@]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/.test(correo) ||
      typeof clavePrivada !== 'string' || !clavePrivada.includes('PRIVATE KEY')) {
    throw new Error('Cuenta de servicio no configurada');
  }
  let clave, token, vence = 0;
  return async () => {
    const segundos = Math.floor(ahora() / 1000);
    if (token && segundos < vence - 300) return token;
    try {
      clave ??= await importarClave(clavePrivada);
      const sinFirma = `${json64({ alg: 'RS256', typ: 'JWT' })}.${json64({
        iss: correo, scope: ALCANCES, aud: AUDIENCIA, iat: segundos, exp: segundos + 3600,
      })}`;
      const firma = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', clave, new TextEncoder().encode(sinFirma)));
      const r = await solicitar(AUDIENCIA, {
        method: 'POST', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${sinFirma}.${base64url(firma)}`,
        }),
      });
      if (r.status !== 200) { await r.body?.cancel(); throw new Error('OAuth rechazado'); }
      const datos = await r.json();
      if (typeof datos.access_token !== 'string' || !Number.isSafeInteger(datos.expires_in)) throw new Error('OAuth inválido');
      token = datos.access_token;
      vence = segundos + datos.expires_in;
      return token;
    } catch {
      token = undefined;
      throw new ErrorHttp(503);
    }
  };
}
