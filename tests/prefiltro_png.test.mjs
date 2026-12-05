import test from 'node:test';
import assert from 'node:assert/strict';
import { prefiltroPng } from '../worker-poc/prefiltro_png.mjs';
import { cabeceraSintetica, crearFixturePng } from './fixtures/png_sintetico.mjs';

// Prueba unitaria local SOLO del contrato mínimo de DERCAS 22.2 (prefiltro ligero):
// firma PNG de 8 bytes + chunk IHDR + <=500000 bytes + dimensiones 1x1..256x256 + sin descomprimir.
// No certifica integridad del PNG ni expansión; Cloudinary valida/procesa final (authenticated).
// Sin red, sin secretos, sin archivos del usuario. PNG no válido de cabecera => throw.

const SIN_CRC_MALO = cabeceraSintetica(); // 33 bytes de cabecera sintética válida

test('acepta firma PNG de 8 bytes + chunk IHDR; solo necesita 33 bytes de cabecera; no descomprime', () => {
  // Sin IDAT/IEND y sin resto: el prefiltro no mira más allá del IHDR.
  assert.deepEqual(prefiltroPng(cabeceraSintetica({ ancho: 1, alto: 1 })), { ancho: 1, alto: 1 });
  // Bytes extra tras la cabecera (basura/IDAT corrupto/iCCP) no se examinan ni se inflan.
  const conRuido = Buffer.concat([SIN_CRC_MALO, Buffer.from([0, 0, 0, 0, 9, 9, 9, 9]), Buffer.alloc(100, 7)]);
  assert.deepEqual(prefiltroPng(conRuido), { ancho: 1, alto: 1 });
});

test('firma PNG de 8 bytes: rechaza cualquier byte distinto y entradas no-PNG/truncadas', () => {
  const firma = [137, 80, 78, 71, 13, 10, 26, 10];
  // Firma exacta obligatoria.
  for (let i = 0; i < 8; i++) {
    const rota = cabeceraSintetica(); rota[i] = rota[i] ^ 0xff; assert.throws(() => prefiltroPng(rota));
  }
  assert.throws(() => prefiltroPng(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))); // no SVG
  assert.throws(() => prefiltroPng(Buffer.from(firma.slice(0, 7)))); // firma incompleta
  assert.throws(() => prefiltroPng(new Uint8Array(32))); // < 33 bytes, no llega a IHDR
  assert.throws(() => prefiltroPng(Buffer.concat([Buffer.from(firma), Buffer.alloc(4)]))); // sin chunk IHDR completo
});

test('chunk IHDR: longitud 13 y tipo IHDR obligatorios; no descomprime ni certifica IDAT', () => {
  const malaLongitud = cabeceraSintetica(); malaLongitud.writeUInt32BE(12, 8); assert.throws(() => prefiltroPng(malaLongitud));
  const otraLongitud = cabeceraSintetica(); otraLongitud.writeUInt32BE(14, 8); assert.throws(() => prefiltroPng(otraLongitud));
  const malTipo = cabeceraSintetica(); malTipo[12] = 0x58 /* 'X' */; assert.throws(() => prefiltroPng(malTipo)); // no es 'IHDR'
  // Contenido comprimido corrupto / metadatos / APNG / cola / IDAT extra NO afectan la cabecera:
  for (const caso of ['deflate_corrupto', 'truncado', 'cola_iend', 'idat_extra_8m', 'iccp_8m', 'apng_2', 'filtro_invalido']) {
    assert.deepEqual(prefiltroPng(crearFixturePng(caso)), { ancho: 1, alto: 1 }); // pasa prefiltro; Cloudinary decide
  }
});

test('tamaño máximo 500 000 bytes del fichero completo: 500000 aceptado, 500001 rechazado', () => {
  assert.deepEqual(prefiltroPng(crearFixturePng('limite_500000')), { ancho: 1, alto: 1 }); // exactamente 500000
  assert.throws(() => prefiltroPng(crearFixturePng('exceso_500001'))); // 500001
  const justoEnElLimite = Buffer.concat([SIN_CRC_MALO, Buffer.alloc(500000 - 33, 0)]); // 500000 en total
  assert.deepEqual(prefiltroPng(justoEnElLimite), { ancho: 1, alto: 1 });
  const unByteDeMas = Buffer.concat([SIN_CRC_MALO, Buffer.alloc(500001 - 33, 0)]); // 500001 en total
  assert.throws(() => prefiltroPng(unByteDeMas));
});

test('dimensiones por lado 1x1..256x256 (no exige cuadrado ni RGBA8): acepta límites, rechaza 0 y 257', () => {
  // Límites exactos aceptados:
  assert.deepEqual(prefiltroPng(cabeceraSintetica({ ancho: 1, alto: 1 })), { ancho: 1, alto: 1 }); // 1x1
  assert.deepEqual(prefiltroPng(cabeceraSintetica({ ancho: 256, alto: 256 })), { ancho: 256, alto: 256 }); // 256x256
  assert.deepEqual(prefiltroPng(cabeceraSintetica({ ancho: 1, alto: 256 })), { ancho: 1, alto: 256 }); // no cuadrado
  assert.deepEqual(prefiltroPng(cabeceraSintetica({ ancho: 256, alto: 1 })), { ancho: 256, alto: 1 }); // no cuadrado
  // Rechazos:
  for (const dims of [{ ancho: 0, alto: 1 }, { ancho: 1, alto: 0 }, { ancho: 0, alto: 0 },
    { ancho: 257, alto: 1 }, { ancho: 1, alto: 257 }, { ancho: 257, alto: 257 }, { ancho: 0xffffffff, alto: 1 }]) {
    assert.throws(() => prefiltroPng(cabeceraSintetica(dims)));
  }
});

test('ancho/alto leídos de IHDR (big-endian uint32); no se altera nada; solo inspecciona cabecera', () => {
  const r = prefiltroPng(cabeceraSintetica({ ancho: 3, alto: 5 }));
  assert.deepEqual(r, { ancho: 3, alto: 5 });
  // No muta la entrada:
  const bytes = cabeceraSintetica({ ancho: 7, alto: 9 }); const copia = Buffer.from(bytes);
  prefiltroPng(bytes); assert.deepEqual(Buffer.from(bytes), copia);
});
