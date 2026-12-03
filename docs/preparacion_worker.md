# B3 — Guía futura Cloudinary/Cloudflare, despliegue BLOQUEADO

Esta etapa solo autorizó evaluación local y entrega Git. **No hay entrypoint,
configuración Wrangler ni validador PNG de producción aprobado. No ejecutar
deploy ni crear un Worker con el wizard de Hello World para avanzar estos pasos.**
No se accedió a las cuentas ni se configuraron secretos remotamente.

## Paso 1 — Preparación que puede revisar la persona

1. Entrar personalmente a las consolas oficiales. Verificar Image and Video APIs
   **Free** en Cloudinary y **Workers Free** en Cloudflare; si piden tarjeta,
   suscripción o pago, detener e informar. No activar R2, Blaze ni add-ons.
2. Confirmar Cloud Name recibido `gfbufvrk`. El preset `eventaflex_preset` es
   identificador no secreto; **no** demuestra autenticación ni privacidad.
3. En Cloudinary Settings > Upload > Upload Presets, revisar ese preset y el
   preset por defecto de la Upload API. Para una futura integración debe ser
   **Signed**, o no usarse preset y revisar el default (también puede aplicarse
   implícitamente). No usar unsigned ni dar firmas a Flutter para subir directamente.
   Si el entorno es compartido, coordinar antes de cambiar/desactivar presets.
4. Revisar que no haya transformaciones incoming/eager, folder/public_id prefix
   o reglas de acceso inesperadas. El adaptador actual NO envía upload_preset.
   Un default también puede transformar datos: ausencia de parámetro no basta.
   Revisar presets unsigned existentes para evitar canales externos de abuso;
   no probarlos subiendo archivos en esta etapa.
5. La futura subida debe enviar **type=authenticated** firmado desde servidor y
   `public_id=negocios/{uid}/logo/logo` derivado. Signed no es sinónimo de
   authenticated: firmar la subida no cambia por sí solo el tipo público upload.
   `private` tampoco protege derivados por defecto. No publicar URLs Cloudinary.
6. En API Keys, identificar credenciales de servidor de privilegio mínimo. No
   copiarlas al chat, capturas, repo, Flutter, logs ni consola de comandos. Si hace
   falta reservarlas, usar un gestor privado de contraseñas. No cambiar/rotar
   credenciales compartidas sin coordinación. No hace falta cuenta de servicio
   Firebase para el adaptador de estado del dueño.

**Hasta aquí se puede preparar/revisar configuración sin publicar el Worker.**
La persona realiza estos pasos solo si desea prepararla; el agente no los ejecutó.

## Paso 2 — Algoritmo de firma, no asumir éxito real

[Cloudinary delivery signatures](https://cloudinary.com/documentation/delivery_url_signatures)
documenta soporte por defecto de SHA-1 **y** SHA-256; SDK usa SHA-1 por defecto y
`signature_algorithm=sha256` permite elegir SHA-256 en SDK. Para restringir cuenta
a **solo SHA-256** indica contactar soporte: no inventar un interruptor obligatorio
en consola. Nuestro código usa SHA-256 explícito vía Web Crypto, no ese SDK.
Si soporte/cuenta impone alguna restricción distinta, confirmar antes de integrar;
no afirmar que las firmas pasarán en esa cuenta hasta prueba sintética autorizada.
La firma de delivery es base64url truncada; la de Upload API hexadecimal: no
intercambiarlas. API secret permanece exclusivamente en servidor.

## Paso 3 — Secretos del Worker, instrucciones CONDICIONALES para después

**Bloqueado ahora** hasta decoder/contrato/entrypoint y autorización de despliegue.
Cuando exista un Worker autorizado y revisado:

1. Definir en código/config revisados los nombres de bindings y entorno. Propuesta
   todavía no conectada: secretos `CLOUDINARY_API_SECRET`, `CLOUDINARY_API_KEY`;
   variables no sensibles `CLOUDINARY_CLOUD_NAME` y `FIREBASE_PROJECT_ID`.
   `gfbufvrk` es el cloud name recibido; no añadir preset desconocido al código.
2. En Cloudflare Workers & Pages > Worker correcto > Settings > Variables and
   Secrets > Add, elegir **Secret** para las credenciales. Pegarlas personalmente
   en el campo privado; no compartirlas con el agente. No usar vars en texto plano.
3. **No pulsar Deploy todavía** si no hay autorización. La documentación indica
   que guardar/aplicar esos cambios mediante Deploy modifica la versión publicada.
   `wrangler secret put` también despliega inmediatamente: no es un paso local
   inocuo ni una alternativa para saltar el bloqueo. No ejecutarlo ahora.
4. Para pruebas locales futuras autorizadas, usar solo credenciales de prueba en
   .dev.vars ignorado; no leerlo desde el agente ni subirlo a Git. El laboratorio
   PNG actual no necesita ese archivo ni ninguna credencial.

Fuente: [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## Paso 4 — Despliegue y prueba, pendientes antes de instrucciones ejecutables

1. Aprobar restricciones de imagen y obtener un validador con cotas verificadas;
   fast-png directo **no pasó** evaluación como validador seguro.
2. Aprobar paquete runtime local (Wrangler/workerd), entrypoint sin bypass,
   configuración de bindings y cotas. Medir bundle/CPU/memoria en runtime local;
   no usar bindings remotos ni activar workers.dev con código incompleto.
3. Acordar origen HTTPS real y contrato de rutas, actualizar DERCAS/B2 y pruebas
   antes de Flutter. No insertar dominio ficticio ni activar logo en Perfil.
4. Autorizar por separado despliegue/pruebas nube con datos exclusivamente
   sintéticos. Configurar acceso fail-closed y no-store sin caché pública.
5. Entonces preparar comandos de despliegue **para los archivos reales existentes**,
   no plantilla imaginaria, y ejecutar solo tras autorización. Verificar firmas,
   Firebase real, aislamiento/suspensión/admin, originales/derivados sin auth,
   CPU Free y errores de cuota sin gastar/agotar cuota deliberadamente.

No prometer B3 terminado ni gratuidad ilimitada por haber configurado secretos.
No desplegar este repositorio en su estado actual como servicio de imágenes.

Fuentes: [Upload presets](https://cloudinary.com/documentation/upload_presets),
[media access](https://cloudinary.com/documentation/control_access_to_media),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/).
