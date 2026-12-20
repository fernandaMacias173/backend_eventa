// Cuenta de servicio sintética: la clave se genera en cada ejecución.
export const CORREO_SA = 'sintetica@demo-eventaflex.iam.gserviceaccount.com';
export async function crearCuentaSintetica() {
  const par = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', par.privateKey)).toString('base64');
  return { correo: CORREO_SA, publica: par.publicKey,
    clavePrivada: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n` };
}
