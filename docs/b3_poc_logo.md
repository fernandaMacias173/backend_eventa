# B3 — POC local del logo; viabilidad pendiente

Fecha de consulta: 2026-12-02. Contrato: DERCAS v2.4, 16, 18, 20–24,
22.1–22.2 y AGENTS 8.3/9/11. No habilita imágenes en Flutter ni termina B3.

## Alcance implementado

- Núcleo Web Crypto RS256 con validación de algoritmo, clave pública RSA de al
  menos 2048 bits/SHA-256, firma, `kid`, `aud`, `iss`, `exp`, `iat`, `auth_time`,
  `sub` y `nbf` si existe. Nunca confía en URLs/claves del JWT. Sin modo de omitir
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
- PUT **siempre cerrado**: 501 para cualquier supuesto PNG dentro del límite,
  413 para exceso y 415 para MIME/encoding inválido. No existe adaptador de subida,
  no se escribe `logoPath`, no se guarda archivo ni se intenta subir a Cloudinary.
- Sin entrypoint por defecto ni configuración Wrangler. El handler se ejecuta
  en memoria en Node 22 mediante las primitivas compatibles, no un servidor Node.
  No se añadieron dependencias ni se modificaron reglas, colecciones o índices.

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

1. **Decodificación PNG real no implementada**. MIME, extensión, ocho bytes de
   firma o CRC de chunks no demuestran que IDAT/DEFLATE y filtros reconstruyan una
   imagen válida. Un archivo de 500000 bytes puede expandirse enormemente. No
   se improvisó un parser ni se enviaron datos sin validar para que Cloudinary
   los validase después. Hace falta aprobar/evaluar un decodificador mantenido
   (licencia, mantenimiento, límites de dimensiones/píxeles/memoria y CPU), o
   una validación completa con primitivas que pase revisión y pruebas adversarias.
   No se pide instalar un paquete concreto sin esa evaluación previa.
2. **Resolución de claves Firebase pendiente**. `resolverClave(kid)` es una
   dependencia confiable del servidor, no parámetro HTTP. Falta conectar la fuente
   oficial de certificados X.509 indicada por Firebase, conversión/importación
   segura y caché por max-age/rotación. No hay clave fija ni resolución por URL del
   cliente. Sin resolver y token Firebase real, no afirmar verificación Firebase
   end-to-end ni detección de revocación/deshabilitación de Auth.
3. **Cloudinary no conectado**. Cloud Name y nombre del preset comunicados no
   acreditan modo signed, `authenticated` ni acceso Free. Debe revisarse en consola
   sin publicar secretos: preset signed o ausencia de preset, sin transformaciones
   o cambios de formato inesperados, sin exposición pública y namespace derivado.
   Un preset unsigned existente no cumple y no debe usarse desde Flutter.
   No se consultó la cuenta ni se subieron archivos. Falta implementar y probar
   firma de subida/descarga exclusivamente servidor y rechazo de redirects en
   cada fetch (nunca reenviar URL firmada, headers o errores de Cloudinary).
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
- Primero aprobar evaluación del decodificador/resolución de certificados y origen.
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
$env:JAVA_HOME='C:\Program Files\Java\jdk-21.0.12'
$env:Path="$env:JAVA_HOME\bin;$env:Path"
npm test
```

Usar la ruta de JDK 21 realmente instalada. El Java predeterminado aquí es 8,
insuficiente para el emulador vigente; el ajuste anterior es solo del proceso.
`npm test` ejecuta exclusivamente proyecto `demo-eventaflex`, sin producción.
No instalar paquetes para reproducir si `node_modules` ya está disponible; si no,
consultar antes de instalar. Las pruebas B3 no necesitan credenciales ni red.

Resultado de esta etapa: 32 pruebas B3 locales en verde y 21 pruebas Firestore
contra emulador en verde; JSON y sintaxis de módulos válidos. Es evidencia local,
**no** evidencia de viabilidad del sistema de imágenes en nube. La entrega Git
de esta etapa parcial (commit, push y PR) no implica despliegue, viabilidad en nube
ni habilitación del logo. No hay cambios de frontend ni documentos raíz en esta entrega.
