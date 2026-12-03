import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluarCasoPng } from '../scripts/evaluar_png.mjs';
import { casosPng, crearFixturePng } from './fixtures/png_sintetico.mjs';

test('fixtures finitos: límite decimal real y sin dimensiones arbitrarias', () => {
  for (const caso of casosPng) {
    const imagen = crearFixturePng(caso);
    assert.ok(imagen.length <= (caso === 'exceso_500001' ? 500001 : 500000));
  }
  assert.equal(crearFixturePng('limite_500000').length, 500000);
  assert.throws(() => crearFixturePng('archivo-del-usuario'));
});
for (const caso of ['valido_1', 'valido_512', 'limite_500000', 'exceso_500001',
  'crc_malo', 'truncado', 'filtro_invalido', 'deflate_corrupto', 'iccp_8m',
  'idat_extra_8m', 'cola_iend', 'apng_2', 'dimension_cero', 'dimension_2049']) {
  test(`caracterización aislada fast-png CRC=true: ${caso}`, async () => {
    const datos = await evaluarCasoPng(caso);
    assert.ok(!['timeout', 'fallo_proceso'].includes(datos.resultado), JSON.stringify(datos));
    if (caso === 'exceso_500001') assert.equal(datos.resultado, 'rechazado_por_tamano');
    else if (['crc_malo', 'truncado', 'filtro_invalido', 'deflate_corrupto'].includes(caso)) {
      assert.equal(datos.resultado, 'rechazado_decoder');
    } else {
      assert.equal(datos.resultado, 'decodificado');
    }
    if (caso === 'dimension_cero') assert.equal(datos.ancho, 0);
    if (caso === 'iccp_8m') assert.equal(datos.bytesPerfil, 8 * 1024 * 1024);
    // Aceptar IDAT extra/cola/APNG en el decoder demuestra que NO es un validador.
    // Estos asserts son caracterización, no aprobación de los archivos ni producción.
    assert.equal(datos.muestras.length, 3);
    assert.ok(datos.muestras.every(m => Number.isFinite(m.cpuMs) && m.memoria.rss > 0));
  });
}
test('supervisor rechaza casos externos y corta el proceso por timeout', async () => {
  await assert.rejects(() => evaluarCasoPng('arbitrario'));
  const resultado = await evaluarCasoPng('valido_2048', { timeoutMs: 1 });
  assert.equal(resultado.resultado, 'timeout');
});
