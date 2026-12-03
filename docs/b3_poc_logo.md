# B3 â€” POC local del logo privado; estado real de HEAD

Rama `feature/B3-poc-logo-privado`, PR #2 (Draft). Fecha de verificaciÃ³n local: 2026-12-03.
Contrato: **DERCAS v2.4** 8.3 B3, 16, 18, 20â€“24, 22.1â€“22.2, 23, 24; `AGENTS.md` 4/5/7/8.3 B3/8.6/9/10/11; `wrangler.json`; **sin inventar**.
**B3 como tarea completa NO estÃ¡ cerrada; el despliegue real en Cloudflare queda pendiente.** No habilita imÃ¡genes en Flutter. Sin B4. Sin commit/push automÃ¡tico ni despliegue.

## Estado real verificado en HEAD (no confiar en textos antiguos)

- **Entrypoint real:** `worker/index.mjs` exporta `crearWorker()` (Worker Cloudflare Free). **`wrangler.json` existe** (`main: worker/index.mjs`, `compatibility_date 2026-12-02`, bindings `FIREBASE_PROJECT_ID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_UPLOAD_PRESET`, `ORIGEN_PUBLICO`, `ORIGENES_WEB`; **sin secretos**; secretos `CLOUDINARY_API_KEY`/`CLOUDINARY_API_SECRET` se configuran fuera del repo). `wrangler` **4.170.0**; `workerd` local. (Distinto de `firebase-tools`.)
- **`PUT` de logo ABIERTO** (no 501), solo para dueÃ±o no admin activo + `image/png` + sin `Content-Encoding` + con prefiltro + Cloudinary `authenticated`; **no** pÃºblico. **CatÃ¡logo/portafolio/JPEG NO**; `logoPath` canÃ³nico sin tokens; **no** `logoUrl`/`fotoUrl`.
- **Origen pendiente:** `ORIGEN_PUBLICO` real no se inventa; `poc.invalid`/`worker.invalid` son solo tests; **no** se cambia DERCAS 22.2 ni B2 sin aprobaciÃ³n + `firestore.rules`/`logoPath`.
- **Pruebas verdes:** `npm run test:b3` **93/93**; `npm run test:worker-local` **2/2**; `npm test` (B6, **JDK 21**, `demo-eventaflex`) **21/21**. **Sin red externa ni secretos reales** (`outboundService`, `solicitar` fake, claves sintÃ©ticas efÃ­meras; `wrangler deploy --dry-run`).

## Prefiltro ligero PNG â€” DERCAS Â§22.2 (implementado)

`worker-poc/prefiltro_png.mjs` â†’ `prefiltroPng(bytes)`, invocado en `worker-poc/logo.mjs` `PUT` (tras token/Firebase/`estado=='activo'`/`!admin`, `image/png`, sin `Content-Encoding`, `leerLimitado` â‰¤ `LIMITE_LOGO=500000`) **antes** de subir a Cloudinary; y reaplicado en `crearLecturaCloudinary`.

**Exactamente DERCAS 22.2 + estricto, sin descomprimir:**
- **firma PNG de 8 bytes** obligatoria; **chunk `IHDR`** (longitud `13`, tipo `0x49484452`, CRC `IHDR`); big-endian `uint32` `ancho`/`alto`;
- **tamaÃ±o total â‰¤ 500 000 bytes** (`500000` aceptado, `500001` rechazado; tambiÃ©n `leerLimitado` + `Content-Length` temprano + cancela stream);
- **dimensiones 1Ã—1 â€¦ 256Ã—256 px por lado** (`1`, `256` aceptados; `0`, `257`, `0xffffffff` rechazados; no exige cuadrado ni RGBA8);
- **sin descomprimir/inflar** (`DataView` sobre 33 bytes; no examina `IDAT`/`iCCP`; no certifica integridad ni expansiÃ³n; APNG/metadatos/IDAT corrupto/IEND cola pasan prefiltro â†’ **Cloudinary valida/procesa final `authenticated`**);
- **no SVG; no URLs arbitrarias del cliente**;
- mÃ¡s estricto sin rechazar PNG vÃ¡lido: profundidad/color vÃ¡lidos, `compression=0`, `filter=0`, `entrelazadoâˆˆ{0,1}`.
**No habilita catÃ¡logo/portafolio** (DERCAS 22.2). El prefiltro **no** certifica que Cloudinary produzca imagen vÃ¡lida. `docs/b3` antiguo "validador pendiente/ PUT 501" **desactualizado**.

**Pruebas del prefiltro:** `tests/worker_logo.test.mjs` + **`tests/prefiltro_png.test.mjs`** (contrato mÃ­nimo + fronteras `1`/`256`/`500000`/`500001` + no descomprimir + no integridad/expansiÃ³n + no SVG + no muta entrada). Registrado en `test:b3`.

## Canal de imÃ¡genes / Cloudinary (autenticado, solo servidor)

- `worker-poc/logo.mjs` `crearConsultaEstado`: **API oficial Firestore REST con ID token del dueÃ±o**; no OAuth admin/no cuenta de servicio/no bypass reglas; `estado=='activo'`; `!admin`; uid == path; token `Authorization: Bearer`.
- `worker-poc/cloudinary.mjs` `crearSubidaCloudinary`: subida **interna servidor** `image/upload`, `type=authenticated`, `allowed_formats=png`, `invalidate`, `overwrite`, `public_id` `negocios/{uid}/logo/logo`, preset **servidor** (no del cliente; no unsigned), firma **SHA-256 hex** de campos ordenados + `apiSecret`, `api_key`; snapshot â‰¤500000; `prefiltroPng`; valida metadata mÃ­nima (`public_id`, `type`, `resource_type`, `format`, `bytes`, `width`,`height`); no reenvÃ­a URL/firma; no escribe Firestore; **no transacciÃ³n atÃ³mica** (B4 separado).
- `crearLecturaCloudinary`: **Download API firmado** `image/authenticated`, `public_id` propio, `format=png`, `expires_at`, `timestamp`, `type=authenticated`, firma SHA-256 + `api_key`; `redirect` controlado; `Content-Type image/png`; `leerLimitado` â‰¤500000; `prefiltroPng`; bytes ao cliente; **no URL Cloudinary/firmada**; `Cache-Control: private, no-store`; `nosniff`.
- **GET** devuelve **bytes** `Uint8Array`; `private,no-store`; `nosniff`; sin `Location`. CORS allowlist; no wildcard. `Cache-Control` privado.
- `logoPath` = URL canÃ³nica del Worker `origenPublico + /negocios/{uid}/logo/logo.png`, **sin tokens**; **origen real pendiente**.

## `redirect` en `workerd`/Cloudflare â€” corregido

**`redirect: 'error'` NÃƒO Ã© suportado** neste `workerd`/Cloudflare (`TypeError: Invalid redirect value, must be one of "follow" or "manual"... use "manual" and check the response status code`); falhava antes de `outboundService`, Worker `catch`â†’`503`.

**`redirect: 'manual'`** em `worker-poc/claves_firebase.mjs`, `worker-poc/logo.mjs`, `worker-poc/cloudinary.mjs`, **mantendo a rejeiÃ§Ã£o de redirect** (`respuesta.redirected`, `status !== 200`, `!respuesta.ok`, `r.status !== 200`); **`3xx` continua rechazado.** NÃ£o relaxa seguranÃ§a. Testes em memÃ³ria passam porque `solicitar` falso; **`workerd` local** Ã© runtime real. `tests/worker_runtime.test.mjs` **nÃ£o editado**. (Ver `tests/diagnosticar_runtime.mjs`.) NÃ£o toca produÃ§Ã£o Cloudflare.

## AutenticaÃ§Ã£o Firebase (JWT RS256) â€” implementada local

`worker-poc/token.mjs` + `worker-poc/claves_firebase.mjs`: **RS256**, chave pÃºblica RSA 2048â€“4096/SHA-256, `kid`, `aud`, `iss`, `exp`, `iat`, `auth_time`, `sub`, `nbf`, sem `crit/jku/jwk/x5u`, revalida `exp`. **JWK fonte fixa** `https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`, cache `max-age`-`Age` â‰¤1h, `no-store/no-cache`, duplicados invÃ¡lidos, rotaÃ§Ã£o, backoff, sem stale, `kid` invÃ¡lido â†’ 401, falha â†’ 503. **Token real end-to-end nÃ£o verificado**; synthetic testes.

## Contrato de rota (HEAD)

- `GET`/`PUT` `/negocios/{uid}/logo/logo.png`; `uid` `[A-Za-z0-9_-]{1,128}`; `Origin` allowlist; no query/hash; no `%`/`\`. `PUT` `image/png`; no `Content-Encoding`. `public_id` `negocios/{uid}/logo/logo`. `OPTIONS` CORS. **NÃ£o** catÃ¡logo/portafolio/JPEG/DELETE/B4.
- `logoPath` `origenPublico/.../logo.png`.

## `docs` relacionados

`docs/reglas_firestore.md` (B2; `logoPath` B2 pendiente atÃ© origen+B2 aprovados; nÃ£o editado por B3 doc), `docs/decodificador_png.md`, `docs/preparacion_worker.md`, `docs/resultados_png_node.json`.

## HistÃ³rico: avaliaÃ§Ã£o `fast-png` (NEGATIVA para validador direto)

`fast-png@8.0.0` **devDependency sÃ³ avaliaÃ§Ã£o local autorizada**, **nÃ£o** no handler de produÃ§Ã£o nem no prefiltro. `npm run evaluar:png`, `scripts/evaluar_png.mjs`, `scripts/png_hijo.mjs`, `tests/png_evaluacion.test.mjs`, `tests/fixtures/png_sintetico.mjs`, `docs/decodificador_png.md`. `CRC=true` mas aceita `ancho0`, IDAT extra 8MiB, iCCP expansÃ£o sem cota API, APNG 1Âº frame, truncados rejeita; CPU Node **nÃ£o** = Workers 10ms; **nÃ£o Ã© validador seguro direto**. **Prefiltro DERCAS Ã© separado e NÃƒO usa fast-png.** PNG vÃ¡lido final = Cloudinary. NÃ£o habilita upload extra.

## NÃ£o verificado (B3 nÃ£o fechado; despliegue real Cloudflare pendente)

**NÃ£o se executou `wrangler deploy`, `firebase deploy`, `wrangler secret put`, `wrangler login`, nuvem, produÃ§Ã£o.** `wrangler deploy --dry-run` sÃ³ bundle local. **Pendente:** **despliegue real Cloudflare**; conta Workers **Free** sem tarjeta; **CPU 10 ms/memÃ³ria 128 MB/isolate; quotas/subrequests; comportamento ao esgotar** (nÃ£o medido em nuvem); Cloudinary conta **`authenticated`** real; preset signed/unsigned real; apiKey/secret reais (secretos Worker, privilÃ©gios mÃ­nimos, nunca chat/Flutter/Git/logs); **token Firebase real**; Firestore real; **privacidade originais/derivados**; `eventaflex` produÃ§Ã£o; **origen HTTPS real + B2 + DERCAS 22.2 + `logoPath`**; **catÃ¡logo/portafolio JPEG**; **B4**; regras Firestore B2 intactas. **NÃ£o** declarar viÃ¡vel o que sÃ³ passou com dobles/fakes. `console.log('ENV', keys)` prÃ©-existente no Worker (sÃ³ **nomes** `env`, sem valores; nÃ£o secreto; fora de alcance B3-doc).

## Secretos

`.dev.vars`, `.dev.vars.*`, `.wrangler/`, `.firebase/`, `.env`, `google-services.json`, `*-firebase-adminsdk-*`, `*.pem`, `*.key`, `*.jks`, `*.keystore`, `key.properties`, `local.properties`, `opencode.json(c)` ignorados. **Nenhum segredo** no repo/doc/logs. Cloud Name/preset nÃ£o autorizam. `.wrangler/dry-run` ignorado, nÃ£o versionado.

## Reproduzir localmente (PowerShell `BACK`, um comando por vez, sin `&&`, no deploy, no segredos)

```powershell
npm ci --ignore-scripts
npm run worker:dry-run          # wrangler deploy --dry-run; NÃƒO despliega; nÃ£o precisa credenciais; sem rede externa para passar
npm run test:b3                 # 93/93
npm run test:worker-local       # 2/2 (workerd; outboundService simula; precisa .wrangler/dry-run; sem rede externa/segredos)
node tests/diagnosticar_runtime.mjs
npm run evaluar:png             # histÃ³rico fast-png; NÃƒO gate prefiltro
$env:JAVA_HOME='C:\Program Files\Java\jdk-21.0.12'
$env:Path="$env:JAVA_HOME\bin;$env:Path"
npm test                        # B6 21/21; demo-eventaflex; no produÃ§Ã£o; JDK21
git diff --check
```

## Entrega Git (AGENTS Â§10)

**Sem merge.** `git add` concretos (nÃ£o `.wrangler`, nÃ£o segredos), commit espaÃ±ol, `git push origin feature/B3-poc-logo-privado`, atualizaÃ§Ã£o PR #2. **B7 fusionado separado.** B3 nÃ£o fechado; despliegue real pendente.
