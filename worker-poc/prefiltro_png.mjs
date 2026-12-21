import { ErrorHttp } from './token.mjs';

// Solo cabecera (33 bytes), NO descomprime ni certifica IDAT/APNG/metadatos.
// DERCAS 22.2: Cloudinary valida/procesa finalmente la imagen authenticated.
// v2.31: `maxLado` y `maxBytes` amplían el límite para la Maqueta; el logo usa 256 px y 500 000 bytes.
export function prefiltroPng(bytes, { maxLado = 256, maxBytes = 500000 } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33) throw new ErrorHttp(415);
  if (bytes.length > maxBytes) throw new ErrorHttp(413);
  const firma = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!firma.every((valor, i) => bytes[i] === valor)) throw new ErrorHttp(415);
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (vista.getUint32(8) !== 13 || vista.getUint32(12) !== 0x49484452) throw new ErrorHttp(415);
  const ancho = vista.getUint32(16), alto = vista.getUint32(20);
  const profundidades = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (ancho < 1 || ancho > maxLado || alto < 1 || alto > maxLado ||
      !profundidades[bytes[25]]?.includes(bytes[24]) || bytes[26] !== 0 || bytes[27] !== 0 ||
      ![0, 1].includes(bytes[28])) throw new ErrorHttp(415);
  let crc = 0xffffffff;
  for (let i = 12; i < 29; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  if (((crc ^ 0xffffffff) >>> 0) !== vista.getUint32(29)) throw new ErrorHttp(415);
  return { ancho, alto };
}
