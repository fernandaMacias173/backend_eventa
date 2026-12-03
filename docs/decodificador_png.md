# B3 — Evaluación local fast-png: no apto como validador directo

Fecha 2026-12-02. Usuario autorizó instalar/evaluar y actualizar PR2; no despliegue,
subidas reales ni aprobación automática de restricciones de dimensiones. Contrato
DERCAS 21, 22.2 y 24. **Resultado negativo para habilitar PUT.**

## Instalación, licencia y auditoría

Se consultó [latest oficial](https://registry.npmjs.org/fast-png/latest) y ejecutó:

```powershell
npm install --save-dev --save-exact fast-png --ignore-scripts --no-audit --no-fund
npm ls fast-png fflate iobuffer
```

Instalado fast-png **8.0.0**, fflate **0.8.3**, iobuffer **6.0.1**. Las tres
licencias MIT se leyeron en los paquetes instalados. fast-png es ESM/JavaScript
puro, mantenido por Zakodium; no es certificación de seguridad. DevDependency
exacta y lock con integridad; no se añadió al handler ni a un bundle de producción.
No se ejecutaron lifecycle scripts por `--ignore-scripts`.

Npm añadió también metadata/resolución de opcionales preexistentes del grafo
Firebase/superstatic/re2 (re2 anidado, node-gyp y auxiliares). No son dependencias
directas nuevas del producto ni runtime Workers. Se revisó el diff del lock y el
`hasInstallScript` de re2: **no se ejecutó**. No se hizo npm audit fix ni cambio
de versiones Firebase. `npm audit --omit=optional --ignore-scripts --json` reportó
**20 avisos: 14 moderados, 6 altos, 0 críticos**, en grafo Firebase/herramientas;
no reportó fast-png/fflate/iobuffer. Esto NO equivale a ausencia de vulnerabilidades
del decoder. Algunas propuestas del auditor implican cambiar versiones mayores:
resolverlas es revisión separada, no instalar correcciones a ciegas.

Fuentes: [README](https://github.com/image-js/fast-png), [MIT](https://github.com/image-js/fast-png/blob/main/LICENSE),
[fuente publicada 8.0.0](https://github.com/image-js/fast-png/blob/27478a456c70494ca1a54d3537c355344f8ffef1/src/png_decoder.ts).
Se revisaron además `node_modules/fast-png/lib/types.d.ts` y `lib/png_decoder.js`.
`PngDecoderOptions` solo expone checkCrc: no ofrece maxPixels/maxDecodedBytes,
límites de iCCP ni cancelación antes de asignaciones. `checkCrc` por defecto false;
en esta evaluación se usa **siempre true**. El inflator acumula IDAT y iCCP llama
unzlibSync sin límite de salida expuesto.

## Reproducción y aislamiento

```powershell
npm run evaluar:png
npm run test:b3
$env:JAVA_HOME='C:\Program Files\Java\jdk-21.0.12'
$env:Path="$env:JAVA_HOME\bin;$env:Path"
npm test
```

`evaluar:png` genera `docs/resultados_png_node.json`. Solo admite un enum cerrado
de 17 fixtures sintéticos, no archivos/rutas/dimensiones del usuario. Generador
de chunks/CRC/deflate de laboratorio, **no parser PNG de producción**.
Cada caso se procesa secuencialmente en un hijo nuevo con heap V8 32 MiB y timeout
10 s; no hereda entorno salvo SystemRoot, no carga .env ni credenciales; fetch se
deshabilita. Se comprobó corte por timeout. No es un sandbox de red/OS general.

**El heap V8 no limita ArrayBuffer, external ni RSS.** La protección del host se
apoya también en no aceptar entrada arbitraria y generar expansiones conocidas
finitas: hasta 2048×2048 RGBA8 (~16 MiB), y bombas IDAT/iCCP de solo 8 MiB, un
proceso a la vez. No se lanzaron bombas ilimitadas, grandes dimensiones hostiles
ni pruebas de OOM del sistema. No presentar este supervisor como validador seguro
para archivos externos o como una cota dura OS de 128 MB.

## Evidencia observada

Node v22.17.0, Windows x64, tres decodes CRC=true por proceso. La primera muestra
es fría de decoder tras importar; las dos siguientes reutilizan módulo. Import y
generación de fixtures excluidos de cpuMs/paredMs de decode. El RSS máximo del
proceso incluye import, generación, repeticiones y GC, no solo la imagen.

| Caso | Entrada | Resultado observado | CPU proceso por decode (ms) | Pico RSS proceso |
|---|---:|---|---|---:|
| PNG 256×256 RGBA8 | 334 B | decodifica 262144 B de píxeles | 0 / 15 / 0 | 46,0 MiB |
| PNG 512×512 RGBA8 | 1096 B | decodifica 1048576 B de píxeles | 46 / 32 / 32 | 58,4 MiB |
| PNG 1024×1024 | 4144 B | decodifica 4194304 B | 63 / 62 / 32 | 71,1 MiB |
| PNG 2048×2048 | 16375 B | decodifica 16777216 B | 156 / 173 / 62 | 134,6 MiB |
| IDAT extra, cabecera 1×1 | 8220 B | **acepta** 8 MiB descomprimidos extra | 78 / 47 / 94 | 86,5 MiB |
| iCCP sintético 8 MiB | 8246 B | **acepta/expande** perfil 8388608 B | 79 / 61 / 32 | 79,6 MiB |

Windows cuantiza CPU proceso: **0 no significa coste cero**; CPU suma tiempo
usuario+sistema de hilos del proceso y puede superar pared por trabajo paralelo/GC.
No sustituir CPU por pared cuando parezca favorable. Snapshots heap/external/
arrayBuffers y pared/import figuran en JSON. El pico RSS no es pico heap ni prueba
de memoria del isolate Cloudflare. Una ejecución, sin percentiles estadísticos.
Los píxeles son uniformes sintéticos, no logos representativos. No se cubrieron
paletas, 16 bits, Adam7 ni todas las estructuras PNG/ICC/APNG: no es una suite
completa de conformidad ni una auditoría de seguridad del paquete.

Otros casos (incluidos en pruebas reproducibles):
- 500000 bytes exactos: decodifica; 500001: rechazo previo por tamaño, no decoder.
- CRC malo, truncado, filtro inválido y deflate corrupto de estas fixtures: rechaza.
- Cola tras IEND: **acepta**. Ancho cero: **acepta** con datos vacíos.
- APNG de dos cuadros: decode devuelve la primera imagen sin política de rechazo
  de animación; no se evaluó seguridad completa de decodeApng.
- Ancho 2049×1: decodifica; no impone un límite de dimensiones del sistema.

76 pruebas B3 verdes = 60 anteriores + 16 de **caracterización**, no aprobación
del comportamiento inseguro. Las expectativas registran precisamente estas
aceptaciones para que una actualización futura obligue a revisar conclusiones.
21 pruebas Firestore en emulador verdes; reglas/contrato sin cambios.

## Restricciones propuestas, NO aprobadas ni implementadas

Como punto inicial para otra evaluación: PNG estático RGBA8 de **1–256 px por
lado**, máximo **65536 píxeles / 262144 B de píxeles**, hasta **262400 B** de filas
descomprimidas incluyendo un filtro por fila. Conservar <=500000 B comprimidos.
Fundamento: el caso256 usa menos recursos que512/1024 en esta muestra; incluso
256 no demuestra presupuesto10ms. No se exige cuadrado: ancho/alto pueden diferir.
Proponer excluir APNG y metadatos comprimidos (iCCP y similares) hasta tener
política y decoder mantenido con cotas antes de expansión. Requiere aprobación
documental y revisión de necesidades de logos; no es requisito vigente DERCAS.

**Ni estas dimensiones ni comprobar IHDR solucionan IDAT/iCCP.** No se implementó
parser casero, fork del decoder ni filtro de cabecera como atajo. Falta un mecanismo
mantenido y verificado que limite todas las expansiones/estructura antes de
asignarlas; de lo contrario descartar este decoder. El validador de subida sigue
sin implementación de producción y PUT501 permanece cerrado.

## Workers Free: NO verificado

[Límites oficiales](https://developers.cloudflare.com/workers/platform/limits/)
consultados: 10 ms CPU/HTTP, 128 MB por isolate compartido, no por request. Node
no prueba ni cumplimiento ni incumplimiento en Cloudflare: los datos sí desaconsejan
afirmar viabilidad. No se midió JWT+Firestore+firmas+PNG combinado en runtime real.

[Profiling CPU](https://developers.cloudflare.com/workers/observability/dev-tools/cpu-usage/)
recomienda DevTools Profiler con wrangler dev; timers Workers no avanzan como
performance.now de Node. Propuesta siguiente, **requiere aprobación de paquete
adicional**: Wrangler/workerd local para bundle/compatibilidad y perfiles CPU y
heap con fixtures, sin bindings remotos. No se instaló ni ejecutó. Después se
requerirían pruebas autorizadas de invocaciones Workers Free reales y privacidad/
cuotas; no activar pago para superar límites.

Guía de preparación segura sin desplegar: [preparacion_worker.md](preparacion_worker.md).
