# Soporte técnico remoto del superadmin (DERCAS v2.27, rama `mejoras-pre-jurado`)

Sirve para atender a un dueño que no puede entrar, incluso si perdió acceso a su correo, **sin que el superadmin conozca su contraseña ni lea sus datos privados** (DERCAS 23, RN-04 y LOPDP).

No usa Cloud Functions, que no existen en el plan Spark. Todo pasa por el mismo Worker de Cloudflare de B4 y v2.21, con sus credenciales de servidor (`FIREBASE_SA_CORREO` y `FIREBASE_SA_CLAVE`, con alcance `datastore` e `identitytoolkit`).

Código: `worker-poc/soporte_remoto.mjs`. Rutas: `worker/index.mjs`.

## Rutas

| Ruta | Quién | Qué hace |
|---|---|---|
| `POST /admin/soporte` | Panel web (CORS de `ORIGENES_WEB`, `Authorization: Bearer <ID token>` con `admin: true`) | Ejecuta una `accion` sobre un `negocioId`, o sobre un `alertaId` en el caso de `desbloquear`. |
| `POST /cuenta/recuperar` | App móvil, sin sesión y sin `Origin` | Canjea `{ correo, codigo, clave }`. |
| `POST /seguridad/estado-bloqueo` | App y panel, sin sesión | Recibe `{ correo, tipoAcceso, desde }` y responde `{ desbloqueado }`. |

### Acciones de `/admin/soporte`
- **`recuperacion`**:
  - Crea o reemplaza `Recuperaciones/{uid}` con el hash SHA-256 de un código de 8 símbolos (sin 0, O, 1, I ni L), que vence en 30 minutos y admite 5 intentos.
  - Responde `{ codigo, venceEn }`. El código **solo** se muestra en esa respuesta; en Firestore queda únicamente su hash.
- **`correo`**:
  - Cambia el correo de Auth (`emailVerified: false`) y `Negocios/{uid}.correo`.
  - Rechaza un correo que ya está en uso o que es el mismo de antes (409).
- **`desbloquear`**:
  - Escribe `BloqueosAcceso/{sha256(tipo:correo)}.desbloqueadoEn` con la hora del servidor.
  - Con `alertaId`, además deja la alerta `atendida` y le borra el correo (lo mismo que exige la regla v2.21).
- **`resincronizar`**: pone `Negocios/{uid}.resincronizarEn` con la hora del servidor.

Antes de cada acción el Worker comprueba tres cosas: que el negocio exista, que no tenga un borrado en curso (`Eliminaciones`) y que su usuario no sea superadmin.

Cada acción deja un registro en `AuditoriaSoporte/{id}` con `accion`, `negocioId`, `adminUid` y `creadoEn`. El registro no guarda correos ni códigos.

### Canje del código (`/cuenta/recuperar`)
1. Aplica el límite por IP (`LIMITE_ALERTAS`, con clave `recuperar:<ip>`).
2. Valida el cuerpo. La clave debe tener entre 6 y 128 caracteres, igual que el registro de la app.
3. Busca el usuario por correo. Si es admin o está deshabilitado, rechaza.
4. Rechaza si no hay código, si venció o si se agotaron los intentos. En los dos últimos casos borra el código.
5. Compara el hash en tiempo constante. Si falla, suma un intento; al quinto fallo borra el código.
6. El negocio debe estar `activo` y sin borrado en curso.
7. **Consume** el código: lo borra con la precondición `updateTime`, de modo que dos canjes simultáneos no pueden ganar los dos.
8. Fija la contraseña y `validSince`, lo que cierra las sesiones anteriores.

Ante cualquier fallo la respuesta es siempre `400 { "error": "codigo_invalido" }`. Así no revela si el correo existe, si hay un código o cuántos intentos quedan.

### Desbloqueo
- El bloqueo de 15 minutos sigue guardado en el dispositivo (v2.21). La app o el panel bloqueado pueden preguntar con `estado-bloqueo`, pasando `desde` como el inicio del bloqueo en segundos.
- Si `desbloqueadoEn >= desde`, el dispositivo reinicia su contador.
- Un bloqueo que empezó después del desbloqueo sigue vigente.

## Reglas (`firestore.rules`)
- `Recuperaciones` y `BloqueosAcceso`: `allow read, write: if false` para todos, incluido el superadmin.
- `AuditoriaSoporte`: solo la lee el superadmin. Ningún cliente escribe.
- `Negocios.resincronizarEn`:
  - es opcional y de tipo `timestamp`;
  - el dueño no puede crearlo, cambiarlo ni borrarlo, porque está en `negocioInmutableIntacto`;
  - el superadmin tampoco puede escribirlo desde el cliente; solo lo hace el Worker.
- `Soporte.subtipo`: opcional, solo con `categoria == 'tecnico'`. Valores permitidos: `sincronizacion`, `almacenamiento`, `red` u `otro`.

## Pruebas
- `node --test tests/soporte_remoto.test.mjs`: 11 pruebas con dobles en memoria. Cubren el claim admin, los negocios en borrado o de un admin, el código de un solo uso, la respuesta única, el vencimiento y el agotamiento, el cambio de correo, el desbloqueo por negocio y por alerta, `resincronizar` y CORS.
- `npm test`: las reglas v2.27 contra el emulador.
- **No verificado:** las llamadas reales a Identity Toolkit (`accounts:lookup` y `accounts:update`) y el límite real de Cloudflare. Requieren publicar el Worker.

## Despliegue (no ejecutado: requiere autorización expresa)
1. `firebase deploy --only firestore:rules --project eventaflex`.
2. `npx wrangler deploy`. Usa las mismas variables y el mismo binding `LIMITE_ALERTAS`; no hacen falta secretos nuevos.
3. Compilar la app y el panel con `--dart-define=EVENTAFLEX_WORKER_URL=https://eventaflex-imagenes.eventaflex-reglas.workers.dev`.
