# Acceso a la App Web de clientes (DERCAS 24.3, v2.30)

**Estado: preparado y probado en local. Nada de esto está publicado.**

## Cómo funciona
1. La web inicia sesión con correo y contraseña y envía ese ID token a `POST /cuenta/sesion-web`.
2. El Worker comprueba la cuenta, el borrado en curso, `estado == 'activo'` y `accesoWeb == true`.
3. Si todo se cumple, entrega un custom token con `canal: 'web'`. La web lo canjea con `signInWithCustomToken`; la marca se conserva al renovar la sesión.
4. `firestore.rules` exige `accesoWeb == true` a toda sesión con esa marca. La app móvil no lleva la marca.

| Respuesta | Significado |
|---|---|
| 200 `{estado: 'autorizada', token}` | Puede entrar |
| 403 `sin_acceso_web` (+ `whatsapp`) | Función de pago no activada |
| 403 `suspendido` (+ `whatsapp`) | Negocio suspendido |
| 403 `en_eliminacion`, `sin_negocio`, `cuenta_no_permitida` | No puede entrar |
| 401 | Token inválido o inicio de sesión de hace más de 5 minutos |
| 429 / 503 | Demasiadas solicitudes / servicio no disponible |

## Orden obligatorio de publicación
Solo con autorización expresa de la responsable:
1. **Reglas de Firestore** (`npm run deploy:rules`). Antes, comparar las publicadas con las del repositorio.
2. **Worker**, que ya incluye `https://eventaflex-app.web.app` en `ORIGENES_WEB`.
3. **Panel `ADMIN`** con el botón de acceso web.
4. **Activar `accesoWeb`** a los clientes que pagan.
5. **App Web** en su sitio de Hosting.

Si `accesoWeb` se activa antes que las reglas, las reglas anteriores rechazan el campo desconocido y **el dueño no puede guardar su perfil desde el teléfono**.

## Límite conocido
Las reglas no saben de qué programa viene una sesión. Quien use Firebase Auth con un cliente propio obtiene una sesión sin marca y entra como si fuera el teléfono, solo a sus propios datos. Se cerrará con App Check (DERCAS 24.3).

## Pruebas
`npm test` (reglas) y `npm run test:web` (Worker y recorrido completo en emuladores).
