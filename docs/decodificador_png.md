# B3 — Candidato PNG, no instalado ni aprobado

Consulta 2026-12-02. Objetivo: validar contenido PNG de logo antes de subirlo sin
parser casero y sin aceptar solo MIME/firma. El límite 500000 bytes comprimidos
no limita memoria de expansión. No hay una dependencia aprobada todavía.

## Candidato concreto: fast-png 8.0.0

- [Registro oficial npm, dist-tag latest](https://registry.npmjs.org/fast-png/latest):
  versión **8.0.0**, licencia MIT, paquete ESM JavaScript puro; dependencias
  `fflate ^0.8.2` e `iobuffer ^6.0.1` (versiones observadas, no instaladas).
- [Proyecto y README de mantenedores](https://github.com/image-js/fast-png):
  mantenido por Zakodium; tests, cobertura, TypeScript y CI indicados. Esto es
  evidencia de mantenimiento del proyecto, no una auditoría de seguridad.
- [Licencia MIT](https://github.com/image-js/fast-png/blob/main/LICENSE).
- [Fuente exacta del gitHead publicado para 8.0.0](https://github.com/image-js/fast-png/blob/27478a456c70494ca1a54d3537c355344f8ffef1/src/png_decoder.ts).
  No se descargó tarball ni se ejecutó código del paquete.

**Justificación para pedir aprobación de evaluación:** decodifica PNG completo
en JS/ESM con CRC opcional, sin servicios de pago ni addon nativo; los paquetes
Flutter aprobados no validan contenido en el servidor. Licencia MIT y mantenimiento
identificado. Pedir aprobación de una evaluación local, no de habilitar producción.

## Compatibilidad Workers: candidata, no verificada

Usa TypedArrays y librerías JS, por lo que es razonable evaluar bundling para
Workers sin Node nativo. No se ejecutó Wrangler/workerd ni se instaló el paquete;
no afirmar compatibilidad efectiva ni consumo <=10 ms de CPU.
Worker Free dispone de 128 MB por isolate (compartido por invocaciones), no una
reserva exclusiva por solicitud. No se habilitará pago para solventar límites.

## Bloqueo encontrado en el código 8.0.0

- `checkCrc` es false por defecto: habría que exigir true.
- `PngDecoderOptions` solo expone checkCrc: no hay maxPixels/maxDecodedBytes ni
  cancelación pública por presupuesto de CPU/memoria.
- El inflator acumula chunks descomprimidos antes de construir imagen; `iCCP`
  usa unzlibSync sin límite de salida visible. Comprobar solo IHDR antes o la
  dimensión del resultado después **no** acota estos caminos de expansión.
- También procesa APNG por otra API. El logo no requiere animación; rechazar o
  normalizar necesitaría política aprobada y validar sin parser improvisado.
- No se ha probado rechazo de truncados, filtros inválidos, orden/duplicación de
  chunks, cola tras IEND, perfiles comprimidos ni imágenes bomba.

**Conclusión:** no recomiendo instalarlo como validador directo de producción.
La evaluación debe encontrar un modo mantenido de limitar descompresión/metadata
y asignaciones antes de consumirlas, o descartar el candidato. No se propone
copiarlo/modificar su parser como atajo ni usar solo su detector de firma.

## Criterios previos a autorizar un validador real

1. Acordar dimensiones, píxeles y bytes decodificados máximos como restricciones
   técnicas; DERCAS hoy solo fija tamaño comprimido. No inventar esos números.
2. Auditar y probar cotas de todas las expansiones (IDAT, iCCP/otros metadatos),
   CRC, integridad de deflate y filtros, estructura, truncados y trailing data.
3. Medir CPU pico/frío/caliente/adversario y memoria de invocaciones concurrentes
   en runtime compatible, después en Worker Free autorizado; nunca equiparar
   tiempo de Node con CPU facturable de Workers.
4. Si falla cualquiera, mantener PUT501. No delegar seguridad a Cloudinary después
   de haber enviado datos inválidos, ni activar Blaze/R2/pago.

Opciones para el responsable: aprobar **solo evaluación local** del candidato y
sus dependencias (recomendado, manteniendo estos bloqueos), o aplazar el logo.
Ninguna opción acredita que B3 esté completo ni autoriza instalación automática.
