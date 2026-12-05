import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { casosPng } from '../tests/fixtures/png_sintetico.mjs';

// Únicamente enum de fixtures conocidos: no acepta bytes/rutas/dimensiones libres.
export function evaluarCasoPng(caso, { timeoutMs = 10000 } = {}) {
  if (!casosPng.includes(caso)) return Promise.reject(new Error('Caso desconocido'));
  return new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, ['--max-old-space-size=32',
      fileURLToPath(new URL('./png_hijo.mjs', import.meta.url)), caso], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      // No hereda credenciales, NODE_OPTIONS ni archivos de entorno.
      env: { SystemRoot: process.env.SystemRoot ?? '' },
    });
    let salida = '', errores = '', agotado = false;
    const reloj = setTimeout(() => { agotado = true; hijo.kill(); }, timeoutMs);
    hijo.stdout.on('data', bytes => {
      salida += bytes.toString();
      if (salida.length > 32768) hijo.kill();
    });
    hijo.stderr.on('data', bytes => { if (errores.length < 4096) errores += bytes.toString(); });
    hijo.on('error', error => { clearTimeout(reloj); reject(error); });
    hijo.on('close', codigo => {
      clearTimeout(reloj);
      if (agotado || codigo !== 0) resolve({ caso, resultado: agotado ? 'timeout' : 'fallo_proceso',
        codigo, stderrOmitido: errores.length > 0 });
      else { try { resolve(JSON.parse(salida)); } catch { reject(new Error('Salida de laboratorio inválida')); } }
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const resultados = [];
  // Secuencial: nunca lanzar bombas concurrentes. Inputs/expansión sintéticos finitos.
  for (const caso of casosPng) resultados.push(await evaluarCasoPng(caso));
  const informe = { node: process.version, plataforma: process.platform, arquitectura: process.arch,
    repeticionesPorProceso: 3, heapV8Mb: 32, timeoutMs: 10000,
    advertencia: 'Solo Node. Heap no limita ArrayBuffer/RSS. No prueba Workers ni seguridad de archivos arbitrarios.',
    resultados };
  const texto = JSON.stringify(informe, null, 2) + '\n';
  if (process.argv.includes('--guardar')) await writeFile(new URL('../docs/resultados_png_node.json', import.meta.url), texto);
  process.stdout.write(texto);
}
