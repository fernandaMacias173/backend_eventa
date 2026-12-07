# Alertas de intentos fallidos de acceso (DERCAS v2.21)

## Flujo
1. La app móvil y el panel cuentan los intentos fallidos de inicio de sesión en el dispositivo. Al quinto intento seguido, o si Firebase responde `too-many-requests`, bloquean el botón de ingreso durante 15 minutos.
2. Al activarse el bloqueo envían `POST /seguridad/alerta-intentos` al Worker con `{ "correo": "...", "tipoAcceso": "app_dueno_negocio" | "panel_admin" }`.
3. El Worker valida los campos, aplica el límite por IP y crea o agrupa la alerta en `AlertasSeguridad/{id}` con la API administrativa. El `id` es un SHA-256 de tipo, correo y ventana de 15 minutos, sin el correo en claro.
4. El superadmin ve las alertas pendientes en el panel. Al marcarlas como atendidas, las reglas exigen borrar el correo (LOPDP) y registran `atendidaPor` y `atendidaEn` con la hora del servidor.

## Protecciones
- No hay sesión que verificar. Por eso se aplican:
  - límite por IP con el binding `LIMITE_ALERTAS` (5 solicitudes por minuto). Si el binding falta, la ruta falla cerrada (503);
  - cuerpo de hasta 1 KB, solo los dos campos y correo validado de hasta 100 caracteres;
  - un documento por correo y tipo cada 15 minutos: las repeticiones solo suman `reportes`.
- La respuesta es siempre `202 { "estado": "recibida" }`, para no revelar si el correo existe.
- En las reglas, ningún cliente crea ni borra alertas, y solo el admin lee y atiende.
- El panel web debe estar en `ORIGENES_WEB` para pasar el preflight CORS. La app móvil no envía `Origin`.

## Despliegue (no ejecutado: requiere autorización)
- Usa las mismas credenciales de servidor de B4 (`FIREBASE_SA_CORREO`, `FIREBASE_SA_CLAVE`), con el alcance `datastore`.
- Añade el origen de Firebase Hosting del panel a `ORIGENES_WEB`.
- Despliega juntos el Worker (`wrangler deploy`) y las reglas (`firebase deploy --only firestore:rules`).
- Compila la app y el panel con `--dart-define=EVENTAFLEX_WORKER_URL=https://<worker>`. Sin esa URL, el bloqueo local funciona igual pero no se envía la alerta.

## Pruebas
- `npm test`: reglas de `AlertasSeguridad`.
- `npm run test:alertas`: manejador con dobles y escritura real contra el emulador.
