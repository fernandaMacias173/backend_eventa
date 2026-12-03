# B7 — Configuración del proyecto Firebase

Contrato: `AGENTS.md` §§4, 5, 7, 8.0, 8.3 B7, 8.6, 9, 10, 11; `DERCAS.md` §§7.6, 8.3 B7, 20–24, 22.1, 22.2, 23, 11.1 B7. **No se inventa nada**: proyecto, puertos, índices, campos y colecciones salen del DERCAS, `AGENTS.md`, `docs/reglas_firestore.md` (B2/B6) y `docs/modelo_datos.md` (B1, **si existe**; en esta entrega no se crea).

## 1. Propósito

Documentar la **configuración local y de despliegue** del repositorio `BACK` (reglas Firestore + índices) sin ejecutar ningún despliegue. **B7 no ejecuta `firebase deploy`, no ejecuta `firebase login`, no ejecuta `firebase use`, no toca producción y no crea secretos.** Arquitectura obligatoria (DERCAS 20–22, `AGENTS.md` §5/§7): **Firebase Auth + Firestore en Spark; sin Firebase Storage, sin Cloud Functions, sin Blaze, sin Hosting en `BACK`.** El Worker de Cloudflare (imágenes/borrado, B3/B4) es **independiente** y **no** va en `firebase.json`. `ADMIN` (Flutter Web + Hosting, F9.0) tiene su **propio** `firebase.json`; no se toca aquí.

## 2. Archivos de configuración

| Archivo | Función |
|---|---|
| `firebase.json` | `firestore.rules` → `firestore.rules`; `firestore.indexes` → `firestore.indexes.json`; emuladores `auth` `127.0.0.1:9099` + `firestore` `127.0.0.1:8085`; `ui.enabled=false`; `singleProjectMode=true`. **Sin** `functions`, `storage`, `hosting`, `database`, `firestore.*.location`, ni secretos. |
| `firestore.rules` | Reglas multi-tenant (B2, DERCAS 23). Sin cambios en B7. |
| `firestore.indexes.json` | **Único** índice compuesto sancionado: `Eventos` por `fechaClave` ASC + `estado` ASC, `queryScope: COLLECTION`. `fieldOverrides: []`. Los índices de campo único son **automáticos**; `Soporte` con `where negocioId==` **no** requiere compuesto; `collectionGroup` está denegado por reglas. **No se inventan otros índices.** |
| `.firebaserc` | `{ "projects": { "default": "eventaflex" } }`. **No es secreto** y se versiona. No contiene credenciales. |
| `package.json` | Scripts (§4). Sin tocar `dependencies`/`devDependencies`/`engines`, sin paquetes nuevos. |
| `docs/reglas_firestore.md` | B2/B6. **No se edita.** |
| `docs/modelo_datos.md` | B1 (`DERCAS` 22/22.1). Referencia **si existe**; no se crea en B7. |

## 3. Proyecto Firebase

Proyecto real: **`eventaflex`** (Firestore Standard/Native; `AGENTS.md`/memoria B2; **`docs/reglas_firestore.md`** B2/B6: `firebase deploy --only firestore:rules --project eventaflex`, proyecto `eventaflex`, CLI confirmó `(default)` Firestore Standard/Native). **No se inventa otro id.** `wrangler.json`/`.wrangler/` son **Cloudflare/B3**, **no** Firebase; `wrangler.json` no está versionado en `develop`/B7.

- `.firebaserc` fija `default` = `eventaflex`. `firebase use eventaflex` (lo ejecuta la persona, **no** se ejecuta aquí; no se usa para sobrescribir `.firebaserc`).
- **Autenticación:** `firebase login` (lo ejecuta la persona; **no** se guardan tokens en el repositorio; `.firebase/`, `.env`, `*-firebase-adminsdk-*.json`, `google-services.json`, `GoogleService-Info.plist`, `*.pem`, `*.key`, `.dev.vars`, `.dev.vars.*`, `.wrangler/`, `.firebase/`, `firebase-debug.log`, `firestore-debug.log` están ignorados o no se crean; §9 de `AGENTS`). `.firebase/` no se crea en B7; `firestore-debug.log` ya ignorado **no se borra**. `.wrangler/` es de B3/B4, no de B7.
- Las pruebas locales **no** usan el proyecto `eventaflex`: `npm test` y `npm run emulators` usan **`demo-eventaflex`** (proyecto de emulador, datos sintéticos; B6 21/21). `.firebaserc` `eventaflex` es solo para despliegue real, **no ejecutado** aquí. **No** se simulan datos en producción ni se desactivan reglas.

## 4. Scripts de `package.json`

Conserva `test`. **Solo documenta**; crearlos no aprueba despliegue. **Ninguno de los `deploy:*` se ejecuta en B7.**

| Script | Comando | Uso |
|---|---|---|
| `npm test` | `firebase emulators:exec --only firestore --project demo-eventaflex "node --test --test-concurrency=1 tests/firestore.test.mjs"` | B6 contra emulador; **no** despliega. Reutilizado, no duplicado. |
| `npm run emulators` | `firebase emulators:start --project demo-eventaflex` | Arranca Firestore + Auth locales para `FRONT_MOVIL`/`ADMIN` con **reglas reales** (§8.6); **no** toca producción. Apagar con `Ctrl+C`. |
| `npm run deploy:rules` | `firebase deploy --only firestore:rules --project eventaflex` | **Despliega reglas a `eventaflex`. NO ejecutar sin aprobación explícita del usuario.** |
| `npm run deploy:indexes` | `firebase deploy --only firestore:indexes --project eventaflex` | **Despliega índices a `eventaflex`. NO ejecutar sin aprobación explícita del usuario.** |
| `npm run deploy:firestore` | `firebase deploy --only firestore --project eventaflex` | **Despliega reglas + índices a `eventaflex`. NO ejecutar sin aprobación explícita del usuario.** |

**ADVERTENCIA (repetida):** `deploy:rules`, `deploy:indexes`, `deploy:firestore` son **solo referencia documentada**. **No ejecutar sin aprobación explícita del usuario. B7 no ejecuta ninguno.** `docs/reglas_firestore.md` (B2) describe un despliegue histórico **autorizado por separado** (`firebase deploy --only firestore:rules --project eventaflex`, código 0, 2026-12-02); **ese alcance era B2**, no cambia que B7 no ejecute nada y no habilita índices. El despliegue real a `eventaflex` **no se verifica aquí**.

### Prohibido

- **`firebase deploy` sin `--only`** (siempre `--only firestore:rules`, `--only firestore:indexes` o `--only firestore`, con `--project eventaflex`, y **solo con aprobación explícita del usuario**).
- Desplegar **Storage**, **Cloud Functions**, **Hosting** (BACK no los incluye; ADMIN hosting es independiente), **índices no revisados**, `firestore.*.location`, `database`, `functions`, `storage`, `hosting`, `firebase.json` malformado.
- `firebase login`, `firebase use` que escriba `.firebaserc`, `firebase emulators` contra **producción** (`--project eventaflex`), `firebase deploy`, **borrar datos**, `git add` de secretos. No activar facturación/Blaze.
- Firebase Storage y Cloud Functions están **prohibidos** (DERCAS 20–22). **No** hay `storage.rules`, `functions/`, `database.rules.json`, `firestore.storage.rules`, R2, ni servidor Node propio.

### Qué NO se despliega en B7

No se despliega **nada**. En particular no se despliegan Storage, Cloud Functions, Hosting, `ADMIN`, `FRONT_MOVIL`, Worker de Cloudflare, ni el Worker de **B4**. El índice `Eventos/fechaClave+estado` se **prepara** pero **no** se despliega. `.firebaserc` se versiona sin secretos.

## 5. Emuladores

Requisito local: **JDK 21 compatible** (o JDK compatible con la CLI `firebase-tools`; **JDK 8 no sirve**; no se instala nada por la persona agente sin avisar; si falta JDK, declarar **no verificado**). En Windows, si `java` apunta a Java 8, seleccionar un JDK ya instalado **solo en la consola** (patrón de `docs/reglas_firestore.md`):

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.12'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
```

(Ejemplo de ruta verificada en esta máquina; si tu JDK 21 está en otra ruta, usa la tuya. `docs/reglas_firestore.md` usa `C:\Program Files\Java\jdk-21.0.12`.) **Windows Modo desarrollador no aplica aquí** (no es Flutter; no hay symlinks de plugins en `BACK`); **sí aplica JDK**. En PowerShell **no encadenar con `&&`**; `@me` entre comillas no se usa aquí; rutas con espacios entre comillas. `node_modules/` ya instalado; `npm ci --ignore-scripts` lo hace la persona.

- **Firestore:** `127.0.0.1:8085`. (B6 usa 8085 porque 8080 estaba ocupado.)
- **Auth:** `127.0.0.1:9099`. `npm run emulators` arranca `--only` implícito todo lo de `firebase.json` (auth + firestore); `npm test` arranca **solo `firestore`** (`emulators:exec --only firestore`) para no romper B6. `ui.enabled=false`. `singleProjectMode=true`.
- **Proyecto de emulador:** `demo-eventaflex` (`npm test`, `npm run emulators`). **No** `eventaflex`. Sin `firestore.*.location`. Sin cuentas de servicio ni usuarios reales.
- **Reglas reales** compiladas desde `firestore.rules`; índices desde `firestore.indexes.json`. **No** desactivar reglas.
- **B6 verificada 21/21** (`tests/firestore.test.mjs`, `npm test`, puerto 8085, JDK 21, `demo-eventaflex`). B7 **no rompe B6**: `.firebaserc`, `firestore.indexes` y `auth` son aditivos; `--project demo-eventaflex` en `npm test` no cambia; `firestore.rules` intacto.

**Emulador compartido (§8.6):** `FRONT_MOVIL` y `ADMIN` prueban contra este emulador con **reglas reales**; B7 solo expone `auth` + `firestore`. No se tocan `FRONT_MOVIL` ni `ADMIN`. No hay emulador de **Storage** (sin Storage) ni de **Functions** (sin Cloud Functions). El Worker B3/B4 se prueba por separado, no en `firebase.json`.

## 6. Validación local sin despliegue

En PowerShell, desde `BACK`, **un comando por vez** (no `&&`), con JDK 21 si `java` es Java 8:

```powershell
npm test
node -e "JSON.parse(require('fs').readFileSync('firebase.json','utf8')); console.log('firebase.json valido')"
node -e "JSON.parse(require('fs').readFileSync('firestore.indexes.json','utf8')); console.log('firestore.indexes.json valido')"
node -e "JSON.parse(require('fs').readFileSync('.firebaserc','utf8')); console.log('.firebaserc valido')"
node -e "JSON.parse(require('fs').readFileSync('package.json','utf8')); console.log('package.json valido')"
node --check tests/firestore.test.mjs
git diff --check
npx firebase --version
npm run emulators   # y apagar con Ctrl+C; no toca producción
```

- `node --check` **no aplica a JSON**; JSON se valida con `JSON.parse`. `node --check` es para `.mjs`.
- `npx firebase emulators:exec --only firestore --project demo-eventaflex "node --test --test-concurrency=1 tests/firestore.test.mjs"` ya está dentro de `npm test`.
- `npx firebase --version` confirma la CLI `firebase-tools`; **no** `firebase deploy`. **No** `npx -y firebase-tools@latest firestore:databases:list` sin `firebase login`; la edición Standard/Native de `eventaflex` ya está documentada; no se consulta producción.
- `git diff --check`. `git status` sin secretos; **no** `.firebase/`, `firebase-debug.log`, `firestore-debug.log`, `.env`, `*-firebase-adminsdk-*`, `google-services.json`, `GoogleService-Info.plist`, `.wrangler/` añadido por B7. `firestore-debug.log` ignorado **no se borra**. `npm audit` no es criterio de B7.

## 7. Despliegue (solo documentación; NO ejecutar)

Requiere **aprobación explícita del usuario** y `firebase login`, proyecto `eventaflex`, `.firebaserc` `default` `eventaflex`, **pruebas verdes** (`npm test` B6 21/21), JSON válido, `git diff --check`, revisión de `firestore.rules` + `firestore.indexes.json`, **sin Storage/Functions/Hosting**, **sin índices no revisados**, **sin secretos**. Firestore **Standard/Native**. El despliegue real y `firebase login` **no se ejecutan ni se verifican en B7**. B2 (`docs/reglas_firestore.md`) fue una autorización **separada** y anterior; **B7 no repite ni hereda esa autorización**. `deploy:indexes` no está incluido en la autorización histórica de B2 ("no desplegar índices" era alcance de B2; en B7 se crea `firestore.indexes.json` pero **no** se despliega). Firestore backups (Blaze) no aplica; no se activa facturación.

## 8. Separación con B4 y B5

- **B4** (`DERCAS` 18 derecho al olvido; §8.3 B4; sin Cloud Functions/Blaze): **Worker de borrado total** en Cloudflare, no `firebase.json`. Borra recursivamente `Negocios/{uid}`, subcolecciones, `Soporte`, imágenes Cloudinary y Auth al final; lotes idempotentes/reiniciables; bloqueo durable; **`Eliminaciones/{uid}`** reservado (DERCAS 22; no acceso cliente; no índice B7); credenciales de servidor solo en secretos del Worker. **No habilitado ni prometido en B7.**
- **B5** (`DERCAS` 7.1/7.6; §8.3 B5): script documentado para **crear cuenta** y asignar custom claim **`admin: true`** al superadmin; **no** `firebase.json`; sin secretos en el repo; **no ejecutado en B7**. `admin` excluido de dueño; solo documento principal + `estado` + `Soporte` (DERCAS 23; `docs/reglas_firestore.md`). Superadmin no lee subcolecciones ni imágenes.

## 9. `docs/reglas_firestore.md` — alcance B2, no se edita

`docs/reglas_firestore.md` (B2) dice que esa entrega "incluye pruebas B6 y la configuración mínima B7; no incluye Storage, **índices**, Functions, Hosting ni migraciones de datos" y que no desplegar "índices". **Eso era alcance de B2**, no contradice B7: **B7** es la tarea que añade `firestore.indexes` + `firestore.indexes.json` (único `Eventos/fechaClave+estado`) y scripts `deploy:indexes`/`deploy:firestore`, **sin desplegar**. `docs/reglas_firestore.md` **no se modifica**; aquí se aclara el alcance. Su nota de despliegue histórico autorizado `--only firestore:rules` (B2) no es B7.

## 10. Contrato de datos (no inventar)

Colecciones/campos exactos `DERCAS` 22/22.1: `Negocios/{uid}`, subcolecciones `Inventario`, `Clientes`, `Eventos`, `Eventos/{id}/Gastos`, `Portafolio`, `Recordatorios`, `Soporte`, reservado `Eliminaciones/{uid}` (B4); `Negocio_ID == uid`. Dinero enteros centavos; `fechaClave` `AAAA-MM-DD` America/Guayaquil (22.2); `estado` `activo|suspendido`, eventos `borrador|reservaParcial|confirmado|finalizado|cancelado`, Soporte `abierto|respondido|cerrado`; `logoPath`/`fotoPath` URL canónica Worker sin tokens; sin campos/colecciones nuevos. Las reglas validan tipos/valores; no crean defaults. `fechaClave`+`estado` índice no cambia campos. **Verificación real de producción no realizada.**

## 11. Referencias

- `AGENTS.md` §§4, 5, 7, 8.0, 8.3 B1/B2/B3/B4/B5/B6/B7, 8.5, 8.6, 9, 10, 11; §12 skill `firebase-firestore` (ordinaria; no añade requisitos; Storage/Functions/Data Connect/Hosting descartados).
- `DERCAS.md` §§7.6, 8.3 B7, 18, 20, 20.1–20.3, 21, 22, 22.1, 22.2, 23, 24, 25, 26, 11.1 B7; §8.3; RN-02/03/04/06; DERCAS 20–24.
- `firestore.rules`; `firestore.indexes.json`; `firebase.json`; `.firebaserc`; `package.json`.
- `docs/reglas_firestore.md` (B2/B6; **no editado**; `firestore-rules-creation` no instalada; se aplica guía directa; skill sugiere `firestore-rules-author`, no disponible).
- `docs/reglas_firestore.md`; `docs/modelo_datos.md` (B1, **si existe**); `tests/firestore.test.mjs` (B6 21/21); `firestore.rules`; `firestore.indexes.json`; `firebase.json`; `.firebaserc`; `package.json`; `.gitignore`. `wrangler.json`/`.wrangler/` son **B3/Cloudflare**, no B7; `wrangler.json` no está versionado en B7; `.wrangler/` ignorado.
