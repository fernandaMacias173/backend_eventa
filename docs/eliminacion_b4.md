# B4 · Borrado total de la cuenta (derecho al olvido)

Cumple DERCAS 18 (Derecho al Olvido), 20, 22.1 (`Eliminaciones/{uid}`), 23 y 24, y AGENTS 8.3 B4.
**Decisión (2026-12-06, opción a):** el Worker de Cloudflare ejecuta el borrado completo.

## Protocolo

`POST /cuenta/eliminar` con `Authorization: Bearer <ID token de Firebase>`, sin cuerpo y sin `Origin` (solo app móvil; con `Origin` o consulta → 403).

1. **Validación** (`worker-poc/eliminacion.mjs`): firma y vigencia del ID token (mismo verificador que B3), rechazo de `admin: true` (RN-04).
2. **Inicio** (no existe el control, o está en `fallida`):
   - exige reautenticación reciente: `auth_time` de hace como máximo 5 minutos (si no → 401 `reautenticacion`);
   - rechaza un negocio `suspendido` (403; se atiende por soporte);
   - crea `Eliminaciones/{uid}` con `estado: solicitada`, `paso: inicio`, `intentos: 0`, `solicitadaEn` y `actualizadoEn` con la hora del servidor, y precondición `exists: false`.
   Desde ese momento **las reglas bloquean todas las escrituras del dueño** (incluido Soporte y el re-registro) mientras el estado no sea `fallida`. Leer sigue permitido.
3. **Lotes**: cada llamada avanza como máximo 8 unidades de trabajo (≤ ~40 subpeticiones, bajo el límite de 50 de Workers Free) y responde `{ estado, paso }`. La app repite la llamada hasta `completada`.

| Paso | Qué hace |
|---|---|
| `inicio` | Marca `en_proceso`. |
| `imagenes` | Cloudinary Admin API, borrado por prefijo (con `invalidate=true`): `upload` `eventaflex/logos/{uid}_`, `upload` `eventaflex/catalogo/{uid}_` y `authenticated` `negocios/{uid}/`. Repite mientras Cloudinary responda `partial`. |
| `subcolecciones` | Consulta de **todos los descendientes** de `Negocios/{uid}` (todas las subcolecciones y niveles, p. ej. `Eventos/{id}/Gastos`), de a 300, y los borra; al quedar vacío borra `Negocios/{uid}`. |
| `soporte` | Borra `Soporte` con `negocioId == uid`, de a 300. |
| `auth` | Barrido final de imágenes (subidas que estaban en vuelo) y, **al final**, `accounts:delete` del usuario. Luego `estado: completada`. |

- **Idempotente y reanudable:** cada paso puede repetirse sin efectos extra; un fallo deja el control en `en_proceso` (escrituras siguen bloqueadas) y la siguiente llamada continúa donde quedó, sin exigir otra reautenticación. Borrar un usuario que ya no existe se trata como hecho.
- **Concurrencia:** cada avance se guarda con precondición `updateTime`; si otra llamada avanzó primero, responde 409 y la app reintenta.
- **Registro anónimo:** al terminar solo queda `Eliminaciones/{uid}` con `estado`, `paso`, `intentos`, `solicitadaEn` y `actualizadoEn`. Sin nombre, correo, teléfono ni motivos.
- **`fallida`:** el Worker no la asigna solo (eso reabriría las escrituras a mitad del borrado). Queda para una recuperación manual decidida por la responsable.
- Las APIs administrativas omiten las reglas: el uid sale **solo** del token verificado y los prefijos de Cloudinary y rutas de Firestore se derivan de él; nunca vienen del cliente.

## Secretos y permisos (nunca en Git)

| Secreto del Worker | Contenido |
|---|---|
| `FIREBASE_SA_CORREO` | `client_email` de una cuenta de servicio **dedicada** a B4 |
| `FIREBASE_SA_CLAVE` | `private_key` de esa cuenta (PEM) |
| `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | ya usados por B3 |

```powershell
npx wrangler secret put FIREBASE_SA_CORREO
npx wrangler secret put FIREBASE_SA_CLAVE
```

Privilegios mínimos para esa cuenta de servicio (Google Cloud → IAM): **Cloud Datastore User** (`roles/datastore.user`) y **Firebase Authentication Admin** (`roles/firebaseauth.admin`). No reutilizar la clave de administración de `scripts/superadmin.mjs` (rol amplio de Admin SDK). Alcances OAuth pedidos: `datastore` e `identitytoolkit`.

## Pruebas

- `npm test`: reglas (40), incluidas las de B4: nadie lee ni escribe `Eliminaciones` desde un cliente; con eliminación en curso el dueño lee pero no escribe, no crea Soporte ni se re-registra; `fallida` reabre escrituras; otro negocio no se afecta.
- `npm run test:b4`:
  - `tests/eliminacion.test.mjs` (dobles): rechazos (sin token, método, admin, sesión antigua, suspendido), borrado completo y solo del dueño, Auth al final, registro anónimo exacto, idempotencia, interrupción y reanudación, fallo al borrar Auth, subida en vuelo barrida antes de Auth, lotes grandes, cuenta sin negocio, prefijos de Cloudinary, JWT RS256 de la cuenta de servicio.
  - `tests/eliminacion_emulador.test.mjs`: cliente REST real contra los emuladores de Firestore y Auth (451 documentos en varios lotes, `Gastos` anidado, Soporte, `accounts:delete`); el otro negocio queda intacto.
- `npm run test:worker-local`: el bundle real en `workerd` falla cerrado (503) sin cuenta de servicio y sin salir a la red; con `Origin` o consulta, 403.

## No verificado todavía (antes de habilitar en producción)

- Despliegue del Worker y su URL pública (la app la recibe con `--dart-define=EVENTAFLEX_WORKER_URL=https://...`; sin ella ofrece la solicitud por correo).
- Cuenta de servicio real con los dos roles mínimos y prueba de extremo a extremo con una cuenta sintética.
- Cuotas reales: Admin API de Cloudinary Free (límite por hora) y CPU de Workers Free con un negocio grande.
- Riesgo residual: una subida directa a Cloudinary (preset unsigned del logo/catálogo) que termine **después** del barrido final queda huérfana; la app ya no puede guardar su URL, pero conviene una revisión manual periódica por prefijo.
