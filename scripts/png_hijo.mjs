// Solo laboratorio Node en proceso descartable. Nunca importar desde worker-poc.
import { performance } from 'node:perf_hooks';
import { crearFixturePng } from '../tests/fixtures/png_sintetico.mjs';

globalThis.fetch = () => { throw new Error('Red deshabilitada en laboratorio PNG'); };
const inicioImport = performance.now();
const { decode } = await import('fast-png');
const importMs = performance.now() - inicioImport;
const nombre = process.argv[2];
const imagen = crearFixturePng(nombre);
const memoria = () => {
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
  return { rss, heapUsed, external, arrayBuffers };
};
const antes = memoria();
const muestras = [];
let salida = {};
for (let repeticion = 0; repeticion < 3; repeticion++) {
  const cpu = process.cpuUsage();
  const inicio = performance.now();
  let resultado;
  try {
    if (imagen.length > 500000) salida = { resultado: 'rechazado_por_tamano' };
    else {
      resultado = decode(imagen, { checkCrc: true });
      salida = { resultado: 'decodificado', ancho: resultado.width, alto: resultado.height,
        bytesPixeles: resultado.data.byteLength, bytesPerfil: resultado.iccEmbeddedProfile?.profile.byteLength ?? 0 };
    }
  } catch (error) { salida = { resultado: 'rechazado_decoder', errorTipo: error.constructor.name }; }
  const uso = process.cpuUsage(cpu);
  muestras.push({ cpuMs: (uso.user + uso.system) / 1000, paredMs: performance.now() - inicio,
    memoria: memoria() });
  resultado = undefined;
}
const pico = process.resourceUsage().maxRSS;
process.stdout.write(JSON.stringify({ caso: nombre, bytesEntrada: imagen.length, ...salida,
  importMs, antes, muestras, picoRssBytes: pico > 0 ? pico * 1024 : null }));
