# B3 — POC local del logo; viabilidad pendiente

Fecha de consulta: 2026-12-02. Contrato: DERCAS v2.4, 16, 18, 20–24,
22.1–22.2 y AGENTS 8.3/9/11. No habilita imágenes en Flutter ni termina B3.

## Alcance implementado

- Núcleo Web Crypto RS256 con validación de algoritmo, clave pública RSA de al
  menos 2048 bits/SHA-256, firma, `kid`, `aud`, `iss`, `exp`, `iat`, `auth_time`,
  `sub` y `nbf` si existe. Revalida expiración tras resolver claves. Nunca confía en URLs/claves del JWT. Sin modo de omitir
  firma para emulador. Las pruebas generan claves sintéticas efímeras en memoria.
- Aislamiento por uid y rechazo de `admin: true`, incluso uid coincidente.
  Comprueba `estado == activo` en cada petición, sin caché de estado.
- Adaptador **solo de lectura** de `Negocios/{uid}` por API oficial de Firestore,
  con ID token del dueño: conserva las reglas, no usa cuenta de servicio/OAuth
  administrativo. Es un detalle interno del Worker permitido, no una API general.
  Las pruebas de este adaptador usan respuestas simuladas, no Google real.
- Contrato de lectura local: dependencia de servidor entrega `Uint8Array`, no
  URL ni `Response`. Se copian únicamente bytes y cabeceras propias: `private,
  no-store`, `Vary: Authorization` y `nosniff`, sin Location ni CORS público.
  Los bytes de las pruebas son simulados: **no acreditan PNG ni Cloudinary real**.
- Lectura acotada de cuerpos con límite decimal **500000**, incluso sin
  Content-Length o con longitud declarada menor; cancela el stream al exceder.
  Tipo incorrecto/Content-Encoding se rechaza. Error genérico sin datos sensibles.
- PUT HTTP **siempre cerrado**: 501 para cualquier supuesto PNG dentro del límite,
  413 para exceso y 415 para MIME/encoding inválido. El nuevo adaptador aislado de
  subida no está conectado al handler; exige validador PNG de servidor obligatorio,
  verificador del token y consulta de estado. Solo se ejecutó con dobles, sin
  guardar archivos ni escribir `logoPath` ni intentar subir a Cloudinary real.
- Sin entrypoint por defecto ni configuración Wrangler. El handler se ejecuta
  en memoria en Node 22 mediante las primitivas compatibles, no un servidor Node.
  No se modificaron reglas, colecciones o índices. Se añadió fast-png solo como
  devDependency para evaluación local autorizada; no al handler de producción.

## Propuesta de rutas, todavía no contrato de integración

Origen **pendiente**: no introducir dominio ficticio en DERCAS ni validadores B2.
Propuesta relativa para revisión:

| Operación | Ruta | Estado de esta POC |
|---|---|---|
| GET | `/negocios/{uid}/logo/logo.png` | Funciona solo con dependencia simulada |
| PUT | misma ruta; cuerpo binario `image/png` | Cerrada: 501/413/415 |

Authorization: Bearer ID_TOKEN en cabecera, nunca query. Se rechaza query completa,
extensiones distintas, rutas codificadas y métodos no previstos. `public_id`
derivado exclusivamente por servidor: `negocios/{uid}/logo/logo`, sin extensión;
tipo obligatorio futuro `authenticated`. No se aceptan URL, public_id ni preset
enviados por cliente. No hay catálogo, JPEG, portafolio, DELETE ni B4 en esta etapa.

El origen `poc.invalid` del test es solo una URL para construir Request en memoria;
no es propuesta de dominio ni valor válido para `logoPath`.
El subconjunto uid `[A-Za-z0-9_-]{1,128}` es una restricción conservadora de la POC;
validar compatibilidad con los uid reales del proyecto antes de fijar contrato.

## Bloqueos exactos y decisiones para continuar

1. **Validador PNG de producción bloqueado tras evaluación local negativa**. MIME, extensión, ocho bytes de
   firma o CRC de chunks no demuestran que IDAT/DEFLATE y filtros reconstruyan una
   imagen válida. Un archivo de 500000 bytes puede expandirse enormemente. No
   se improvisó un parser ni se enviaron datos sin validar para que Cloudinary
   los validase después. fast-png 8.0.0 se instaló con autorización para evaluar:
   con CRC=true acepta ancho cero/IDAT extra y expande iCCP sin cota API. No es
   validador apto directo. Ver métricas y propuestas en decodificador_png.md.
2. **Resolución JWK implementada, token real pendiente**. Ver apartado nuevo de
   fuentes y caché. No hay clave pública fija, parser X.509 casero ni URL del JWT.
   Solo se verificó con claves sintéticas y fetch simulado; no afirmar verificación
   Firebase end-to-end ni detección de revocación/deshabilitación de Auth.
3. **Adaptadores Cloudinary implementados, cuenta no conectada**. Cloud Name y nombre del preset comunicados no
   acreditan modo signed, `authenticated` ni acceso Free. Debe revisarse en consola
   sin publicar secretos: preset signed o ausencia de preset, sin transformaciones
   o cambios de formato inesperados, sin exposición pública y namespace derivado.
   Un preset unsigned existente no cumple y no debe usarse desde Flutter.
   No se consultó la cuenta ni se subieron archivos. Firma de subida/descarga
   exclusivamente servidor y rechazo de redirects están probados con red fake;
   falta verificarlos contra la cuenta con autorización separada. No se reenvían
   URL firmada, headers o errores de Cloudinary.
4. **Cuotas y CPU no verificadas en nube**. Node no mide los 10 ms de Workers.
   Hay que medir combinación de JWT, lectura Firestore, decodificación y firma
   con casos máximos/fríos/calientes/adversarios en Worker Free autorizado.
   Si no alcanza, detener; no activar pago, R2 ni rebajar validación.
5. **Origen y B2 pendientes**. Fijar origen real y rutas con el orquestador,
   actualizar DERCAS 22.2 y después validadores B2 y sus pruebas. Las reglas
   actuales todavía validan rutas del contrato anterior: no guardar URL del Worker
   ni activar Flutter mientras tanto. No se modifican ahora con origen ficticio.
6. **B4 no implementado**. No se crea `Eliminaciones` ni se afirma bloqueo durable
   de borrado/subidas en vuelo. PUT cerrado no tiene esta carrera; resolver antes
   de integrar borrado. Tampoco se presenta suspensión y subida como atómicas.

## Secretos y permisos futuros, solo tras aprobación

- No pegar secretos en chat, Git, documentación o logs. Configurarlos por canal
  privado como secretos del Worker. `.dev.vars`, `.dev.vars.*` y `.wrangler/`
  quedan ignorados. No se leyó ningún archivo de secretos ni variables privadas.
- Futuro adaptador Cloudinary necesitará API key/API secret de servidor con
  privilegios mínimos disponibles; no basta Cloud Name/preset. El proyecto Firebase
  es configuración del servidor. Este adaptador de estado no necesita cuenta de
  servicio. Cloudflare requiere alta Free y permisos de despliegue por separado;
  ningún token Cloudflare irá al runtime ni repositorio.
- Valores recibidos no secretos: Cloud Name `gfbufvrk` y Upload Preset
  `eventaflex_preset`. Modo/configuración no verificados. No se usan en pruebas ni
  configuración desplegable; el adaptador de subida deliberadamente no usa preset.
- Evaluación local de fast-png autorizada y ejecutada, resultado negativo para
  producción. Aún falta aprobar cotas/validador seguro y origen; revisar JWK.
  Después autorización separada para pruebas nube con datos exclusivamente
  sintéticos y presupuesto cero, configuración privada y eventual despliegue.
  No agotar cuotas deliberadamente: simular fallos localmente y acordar una prueba
  controlada/evidencia del proveedor antes de cualquier carga.

## Fuentes oficiales consultadas y límites

- [Cloudinary pricing](https://cloudinary.com/pricing): Image and Video APIs Free,
  no credit card required, 25 créditos mensuales compartidos. Un crédito equivale
  a 1000 transformaciones **o** 1 GB de almacenamiento **o** 1 GB de transferencia
  de imagen; no son 25 GB más transformaciones ilimitadas. Esto no prueba alta de
  la cuenta concreta ni comportamiento al agotamiento.
- [Media access methods](https://cloudinary.com/documentation/control_access_to_media):
  `private` no basta (derivados públicos por defecto); `authenticated` exige firma
  en originales y derivados. Las firmas no deben salir del servidor; cualquiera
  que conozca una URL firmada puede compartirla. Token/cookie access premium no se
  usa. En authenticated los derivados requieren generación eager: no inventar
  transformaciones on-the-fly. No se verificó disponibilidad en esta cuenta Free.
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/):
  Free 100000 solicitudes/día, 10 ms CPU, 128 MB/isolate, 50 subrequests. CPU no
  incluye espera de red; auth/parsing pesado puede superar Free. Límite CPU 1102,
  solicitudes diarias 1027. Usar rutas **fail closed**, nunca bypass al origen.
- [Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/):
  primitivas RSA/SHA-256 nativas soportadas. No equivale a validación de un formato
  de imagen, JWT completo o importación X.509 sin código adicional.
- [Firebase verify ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens):
  RS256, kid de fuente oficial, claims y caché max-age; verificar firma no implica
  automáticamente comprobar revocación. Esta POC no usa tokens reales.
- [Firestore REST](https://firebase.google.com/docs/firestore/use-rest-api):
  un ID token Firebase conserva reglas; OAuth administrativo las omite.

Alta Free sin tarjeta y privacidad/agotamiento efectivamente observados en las
cuentas siguen **no verificados**, aunque la documentación anuncie esos planes.
No se accedió a producción ni se hicieron cambios externos.

## Reproducir localmente

Desde `BACK`:

```powershell
npm run test:b3
npm run evaluar:png
$env:JAVA_HOME='C:\Program Files\Java\jdk-21.0.12'
$env:Path="$env:JAVA_HOME\bin;$env:Path"
npm test
```

Usar la ruta de JDK 21 realmente instalada. El Java predeterminado aquí es 8,
insuficiente para el emulador vigente; el ajuste anterior es solo del proceso.
`npm test` ejecuta exclusivamente proyecto `demo-eventaflex`, sin producción.
No instalar paquetes para reproducir si `node_modules` ya está disponible; si no,
consultar antes de instalar. Las pruebas B3 no necesitan credenciales ni red.

Resultado actual: 76 pruebas B3 locales en verde y 21 pruebas Firestore
contra emulador en verde; JSON y sintaxis de módulos válidos. Es evidencia local,
**no** evidencia de viabilidad del sistema de imágenes en nube. La entrega Git
de esta etapa parcial (commit, push y PR) no implica despliegue, viabilidad en nube
ni habilitación del logo. No hay cambios de frontend ni documentos raíz en esta entrega.

## Ampliación local sobre PR2, entrega Git parcial

### Fuente de claves y semántica de confianza

`worker-poc/claves_firebase.mjs` usa exclusivamente:
`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`.
Es metadata pública del firmante **securetoken@system.gserviceaccount.com**, no
claves de una cuenta del proyecto ni consulta a datos de producción. Se inspeccionó
el JSON público oficial como fuente primaria (RSA/RS256/use sig); no se descargó
un token real ni se utilizó ninguna clave recibida como fixture o pin permanente.

[Firebase verify](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
identifica ese mismo firmante en su endpoint X.509 y exige emisor
`https://securetoken.google.com/{projectId}` y audiencia exacta del proyecto.
[Google API Gateway Firebase](https://docs.cloud.google.com/api-gateway/docs/authenticating-users-firebase)
documenta ese vínculo emisor/audiencia/firmante X.509. El resolver usa su
representación JWK pública en vez de convertir X.509 en JavaScript. No se adoptan
los certificados OAuth de `accounts.google.com`, ni issuer/service account
arbitrarios, ni se sigue `jku`, `jwk` o `x5u` de un JWT. **La página Firebase
documenta X.509, no debe citarse como si publicara la URL JWK literal.**

Se importan únicamente n/e públicos RSA 2048–4096, RS256 y exponente 65537, con
máximo 10 claves, JSON 65536 bytes, kids únicos. Cache-Control max-age menos Age,
máximo local 1 hora; no-cache/no-store/valores ausentes, duplicados o inválidos no
retienen claves vigentes. Al expirar no se sirve stale ante errores. Fetch
concurrentes se agrupan; kid desconocido permite refresco con cooldown de 30 s
global por resolver, sin Map creciente de kids atacantes. La rotación puede
rechazar temporalmente una clave nueva hasta 30 s. Fallos de red/schema tienen
backoff de 30 s y respuesta genérica 503 (kid inválido/ausente 401).
Estas cotas son decisiones técnicas locales, no cambios al diccionario.

### Firmas Cloudinary y bytes

`worker-poc/cloudinary.mjs` no exporta generador de URLs HTTP para Flutter.
Lectura: SHA-256 de `public_id + '.png' + apiSecret`, base64url y primeros ocho
caracteres, URL interna `image/authenticated/s--firma--/public_id.png` sin versión
ni transformaciones. Fuente exacta:
[Generating delivery URL signatures](https://cloudinary.com/documentation/delivery_url_signatures).
La firma cubre la cadena final tras el componente de firma; aquí no hay versión.
Solo permite namespace de logo previsto. Fetch con redirect error/no-store y
timeout, exige 200/image/png, lee stream hasta 500000 bytes incluso sin longitud,
cancela exceso y devuelve solo Uint8Array; jamás URL/Location/headers proveedor.
Esto no es decodificación PNG ni prueba de la privacidad de originales/derivados.

Subida aislada: autentica dueño no admin activo; copia snapshot <=500000 bytes;
exige `validarPng` de servidor (sin valor por defecto ni flag bypass) que devuelva
exactamente true antes de invocar proveedor. No se incluye implementación real,
por lo tanto **no es ensamblaje de producción**. Los dobles true del test no son
validadores seguros. Firma SHA-256 hexadecimal de campos ordenados name=value
unidos con &, más apiSecret. Fuente:
[Generating authentication signatures](https://cloudinary.com/documentation/authentication_signatures).
Campos fijos firmados: allowed_formats=png, invalidate=true, overwrite=true,
public_id derivado, timestamp y type=authenticated. api_key/file no se firman
según documentación. No se permite preset del cliente ni usar el preset desconocido.
Solo POST interno al endpoint oficial image/upload; valida metadata mínima
devuelta, elimina cualquier URL/firma del resultado y no escribe Firestore.
Un error tras subir puede dejar imagen en proveedor; no se afirma transacción
atómica ni limpieza B4. Suspensión se comprueba por operación, no es atómica con
la llamada a Cloudinary. Resolver carreras/reintentos antes de integrar B4.

### Decodificador y mínimo necesario para continuar

Evaluación local autorizada y ejecutada: [decodificador_png.md](decodificador_png.md).
fast-png directo no pasa criterios de validador seguro, aunque 76 pruebas de
caracterización/regresión estén verdes. No habilitar upload sin cotas verificadas.
Métricas brutas: resultados_png_node.json. Guía segura: preparacion_worker.md.

El usuario debe confirmar/configurar **en privado**, sin pegar secretos:
1. Cuenta Workers **Free** y Cloudinary **Image and Video APIs Free**, sin tarjeta;
   revisar configuración signed/authenticated y presets unsigned existentes.
2. API secret/key Cloudinary mediante secretos del Worker y privilegios mínimos;
   proyecto Firebase esperado como configuración de servidor, no cuenta de servicio
   para consultar estado. No se necesita token Cloudflare dentro del código.
3. Origen HTTPS real del Worker y ruta aprobada antes de cambiar DERCAS/B2/Flutter.
4. Aprobación separada de decoder acotado y pruebas de runtime/nube con archivos y
   usuarios sintéticos. No enviar credenciales al agente ni ejecutar pruebas reales
   solo por disponer de ellas. No cerrar B3 sin CPU, cuotas y privacidad observadas.

Esta ampliación se entrega en la misma rama y PR2 Draft tras revisión autorizada.
No cambia reglas ni datos ni tiene entrypoint o despliegue; commit/push y revisión
Git no implican validación en nube, finalización de B3 ni habilitación del logo.
