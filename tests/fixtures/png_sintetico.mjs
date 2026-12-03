// Generador de laboratorio, NO parser/validador y NO admite archivos del usuario.
import { deflateSync } from 'node:zlib';

export const casosPng = ['valido_1', 'valido_256', 'valido_512', 'valido_1024', 'valido_2048',
  'limite_500000', 'exceso_500001', 'crc_malo', 'truncado', 'filtro_invalido',
  'deflate_corrupto', 'cola_iend', 'idat_extra_8m', 'iccp_8m', 'apng_2',
  'dimension_cero', 'dimension_2049'];

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(tipo, datos) {
  const cuerpo = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  const longitud = Buffer.alloc(4); longitud.writeUInt32BE(datos.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(cuerpo));
  return Buffer.concat([longitud, cuerpo, crc]);
}
const firma = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function cabeceraSintetica({ ancho = 1, alto = 1, profundidad = 8, tipoColor = 6,
  compresion = 0, filtro = 0, entrelazado = 0 } = {}) {
  const datos = Buffer.alloc(13);
  datos.writeUInt32BE(ancho); datos.writeUInt32BE(alto, 4);
  datos.set([profundidad, tipoColor, compresion, filtro, entrelazado], 8);
  return Buffer.concat([firma, chunk('IHDR', datos)]);
}
function png({ ancho = 1, alto = 1, crudo, extras = [], comprimido } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho); ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA8; filtros cero y sin entrelazado.
  return Buffer.concat([firma, chunk('IHDR', ihdr), ...extras,
    chunk('IDAT', comprimido ?? deflateSync(crudo ?? Buffer.alloc((ancho * 4 + 1) * alto))),
    chunk('IEND', Buffer.alloc(0))]);
}
function controlFrame(secuencia) {
  const datos = Buffer.alloc(26);
  datos.writeUInt32BE(secuencia); datos.writeUInt32BE(1, 4); datos.writeUInt32BE(1, 8);
  datos.writeUInt16BE(1, 20); datos.writeUInt16BE(10, 22);
  return chunk('fcTL', datos);
}

export function crearFixturePng(nombre) {
  if (!casosPng.includes(nombre)) throw new Error('Caso de laboratorio desconocido');
  if (nombre.startsWith('valido_')) {
    const lado = Number(nombre.split('_')[1]);
    return png({ ancho: lado, alto: lado }); // Máximo fijo 2048: nunca dimensiones libres.
  }
  if (nombre === 'limite_500000' || nombre === 'exceso_500001') {
    const relleno = 500000 - png().length - 12;
    const imagen = png({ extras: [chunk('npAD', Buffer.alloc(relleno))] });
    return nombre === 'limite_500000' ? imagen : Buffer.concat([imagen, Buffer.from([0])]);
  }
  if (nombre === 'crc_malo') { const imagen = png(); imagen[29] ^= 1; return imagen; }
  if (nombre === 'truncado') return png().subarray(0, 50);
  if (nombre === 'filtro_invalido') return png({ crudo: Buffer.from([5, 0, 0, 0, 0]) });
  if (nombre === 'deflate_corrupto') return png({ comprimido: Buffer.from([0, 0, 0, 0]) });
  if (nombre === 'cola_iend') return Buffer.concat([png(), Buffer.from('COLA-SINTETICA')]);
  if (nombre === 'idat_extra_8m') return png({ crudo: Buffer.alloc(8 * 1024 * 1024) });
  if (nombre === 'iccp_8m') return png({ extras: [chunk('iCCP', Buffer.concat([
    Buffer.from([112, 0, 0]), deflateSync(Buffer.alloc(8 * 1024 * 1024)),
  ]))] }); // Perfil sintético inválido, intencionadamente altamente compresible.
  if (nombre === 'apng_2') {
    const actl = Buffer.alloc(8); actl.writeUInt32BE(2);
    const inicial = png({ extras: [chunk('acTL', actl), controlFrame(0)] });
    const secuencia = Buffer.alloc(4); secuencia.writeUInt32BE(2);
    return Buffer.concat([inicial.subarray(0, inicial.length - 12), controlFrame(1),
      chunk('fdAT', Buffer.concat([secuencia, deflateSync(Buffer.alloc(5))])), inicial.subarray(-12)]);
  }
  if (nombre === 'dimension_cero') return png({ ancho: 0, alto: 1 });
  return png({ ancho: 2049, alto: 1 });
}
