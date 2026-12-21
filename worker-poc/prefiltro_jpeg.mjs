import { ErrorHttp } from './token.mjs';

// v2.31 (DERCAS 22.2): prefiltro del JPEG del Portafolio. Solo revisa la
// estructura (SOI, segmentos, SOF y EOI) y las dimensiones; no decodifica.
// Cloudinary procesa finalmente la imagen `authenticated`.
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

export function prefiltroJpeg(bytes, { maxLado = 2048, maxBytes = 1000000 } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 128) throw new ErrorHttp(415);
  if (bytes.length > maxBytes) throw new ErrorHttp(413);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new ErrorHttp(415);
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new ErrorHttp(415);
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) throw new ErrorHttp(415);
    const marcador = bytes[i + 1];
    // Relleno 0xFF entre segmentos permitido por la norma.
    if (marcador === 0xff) { i += 1; continue; }
    if (marcador === 0xd9 || marcador === 0xda) break;
    const largo = (bytes[i + 2] << 8) | bytes[i + 3];
    if (largo < 2 || i + 2 + largo > bytes.length) throw new ErrorHttp(415);
    if (SOF.has(marcador)) {
      if (largo < 8) throw new ErrorHttp(415);
      const alto = (bytes[i + 5] << 8) | bytes[i + 6];
      const ancho = (bytes[i + 7] << 8) | bytes[i + 8];
      if (ancho < 1 || alto < 1 || ancho > maxLado || alto > maxLado) throw new ErrorHttp(415);
      return { ancho, alto };
    }
    i += 2 + largo;
  }
  throw new ErrorHttp(415);
}
