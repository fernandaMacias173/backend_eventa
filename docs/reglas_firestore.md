# B2 — Reglas de Firestore

Contrato: DERCAS §§4, 7, 17 (RN-03/04/05/06), 18, 22.1, 22.2, 23 y 24.
Esta entrega incluye pruebas B6 y la configuración mínima B7; no incluye
Storage, índices, Functions, Hosting ni migraciones de datos.

## Permisos

| Identidad | Documento `Negocios/{uid}` | Subcolecciones definidas | `Soporte` |
|---|---|---|---|
| Anónimo | Denegado | Denegado | Solo crear solicitud `pre_login` validada (v2.11); sin leer, editar ni borrar |
| Dueño activo | Crear propio activo; leer/editar propio sin cambiar estado | Solo propias, con validaciones | Crear abierto y leer propio |
| Dueño suspendido | Denegado | Denegado | Denegado |
| Claim `admin: true` | Leer/listar; actualizar exclusivamente estado | Siempre denegado, incluso si coincide el UID | Leer/listar, responder y cerrar |

Ningún cliente puede borrar `Negocios/{uid}` ni solicitudes de Soporte.
La eliminación total queda reservada para B4, todavía no implementada.
No se concede acceso a rutas no definidas ni a subcolecciones arbitrarias.
Los permisos de Firestore no cambian las reglas de Storage.

### Diferencias frente a la plantilla de AGENTS §8.3

- Se excluye explícitamente al superadmin de la condición de dueño (RN-04).
- Se bloquea al suspendido también en el documento principal y Soporte,
  aplicando RN-03, §§7.2 y 25.6, más estrictos que la plantilla y el ejemplo de §23.
- No hay `allow write` recursivo: cada colección valida sus campos exactos,
  tipos, estados, enteros monetarios, coordenadas y rutas de fotos propias.
- La creación de Soporte no admite respuestas prefabricadas; el admin solo
  puede alterar estado, respuesta, respondidoEn y actualizadoEn. Responder
  requiere texto no vacío y Timestamp; cerrar no exige respuesta previa.
- v2.11: soporte público pre-login. Sin sesión se crea solo con `origen`
  `pre_login`, `estado` `abierto`, sin `negocioId` ni respuesta, `creadoEn`
  igual a la hora del servidor y los campos `nombreNegocio` (2–80),
  `correoContacto` (5–100), `telefonoContacto` (7–20), `categoria`,
  `prioridad` y `mensaje` (10–500). Un usuario autenticado no puede crear
  tickets `pre_login`. Limitación conocida: sin App Check no se limita la
  cantidad de solicitudes públicas.
- Los eventos terminales no se editan; se impide eliminar eventos con pagos
  y se conserva por pertenencia la lista previa de pagos al actualizar (RN-06).
  Los gastos de un evento terminal tampoco se alteran (§15), salvo la
  anulación y el gasto corregido de v2.35 en un evento Finalizado.
- v2.35: gastos anulados inmutables (DERCAS 11 y 22.1).
  - Un gasto no se edita: el único `update` es la **anulación** (`anulado`
    true, `anuladoEn` igual a `request.time`, `motivoAnulacion` de 3 a 120
    caracteres y `reemplazadoPor` opcional), y ocurre una sola vez. Un gasto
    anulado no se edita, no se desanula ni se borra. Se acepta además
    reescribir un gasto vigente sin cambiar sus datos (reintento de red del
    alta).
  - El gasto corregido (`corrigeA`) solo se crea en el mismo lote que anula
    al original, que existía vigente; los dos quedan enlazados
    (`reemplazadoPor` y `corrigeA`, validados con `getAfter`/`existsAfter`).
    El gasto corregido no se borra; si estaba mal, se anula y se corrige.
  - En un evento Finalizado solo se permiten la anulación y el gasto
    corregido (excepción a §15); en Cancelado, ningún cambio.
  - Transición: se borran solo gastos vigentes y normales de eventos
    abiertos, para no romper el APK anterior. Al retirarlo, el borrado se
    bloquea del todo.
  - Costo: cada corrección suma de 2 a 3 lecturas de reglas.

## Compatibilidad F1

Se leyó únicamente `FRONT_MOVIL/lib/datos/modelos/negocio.dart` y
`datos/repositorios/autenticacion_repositorio.dart`, sin modificarlos.
La prueba reproduce todos los campos de `Negocio.aMapa()` y los tres
consentimientos Timestamp. Acepta los Timestamp del cliente: no exige
igualdad con `request.time`, porque F1 usa `Timestamp.now()` y existe modo offline.
El login admite `set({ultimoAcceso: Timestamp.now()}, merge: true)` sin exigir
cambiar actualizadoEn en esa operación. No se añaden defaults en el backend.
Un login suspendido recibe permisos denegados al actualizar ultimoAcceso:
la sesión Auth puede existir, pero no concede acceso a Firestore.
Esto verifica el protocolo de escritura, no la ejecución E2E del cliente Flutter.

## Límites explícitos

- Rules no tiene bucles ni validación genérica de todos los elementos de listas.
  `clausulas`, `descuentosVolumen`, `items` y `pagos` se validan como listas,
  no cada entrada. No se inventa un máximo de elementos ni se cambia el modelo.
  Los tipos de dinero anidados y los porcentajes requieren validación del cliente.
- No se recalculan sumas, disponibilidad, transiciones según pagos ni categorías
  CRM; esa lógica corresponde a Dart puro. La conservación `hasAll` de pagos
  no garantiza orden ni multiplicidad idéntica cuando existen duplicados.
- `fechaClave` valida el formato, no la existencia del día ni su correspondencia
  con `fecha` en America/Guayaquil. Eso debe probarse en la lógica de fechas.
- Los campos opcionales de ubicación se omiten si faltan; un `null` explícito
  no es number/string. No se exige tener coordenadas para guardar dirección.
- Las reglas no limpian ni validan retroactivamente documentos existentes.
  Se validan las escrituras futuras; un documento antiguo incompatible puede
  leerse por su dueño activo pero no editarse hasta cumplir el esquema.
  El admin puede cambiar exclusivamente estado incluso en un documento antiguo.
  No se inspeccionaron ni migraron datos de producción.
- Las lecturas devuelven el documento entero: el admin autorizado puede leer
  todos los campos del documento principal, no solo una proyección (§23).
- Las reglas no son filtros. El dueño consulta Soporte con
  `where('negocioId', '==', uid)`; una consulta global se rechaza. Las consultas
  operativas se hacen bajo `Negocios/{uid}`, no mediante `collectionGroup`.
- Una suspensión impide nuevas operaciones de servidor; no borra datos ya
  descargados en caché de un dispositivo. El SDK Admin/IAM omite estas reglas.
- La comprobación de suspensión consume lecturas de reglas (§23); lotes muy
  grandes pueden llegar al límite de accesos a documentos de Rules.

## Herramientas y pruebas locales

Versiones consultadas en npm: Node local 22.17.0, firebase-tools 15.37.0,
rules-unit-testing 5.0.2 (Node >=20 y peer firebase ^12), firebase 12.19.0.
No se usó rules-unit-testing 6 porque requiere Node >=24.12.
Todas las dependencias son de desarrollo, no un servidor ni una API propia.
El runner es `node:test`, sin framework adicional.

En PowerShell, desde `BACK`:

```powershell
npm ci --ignore-scripts
# Si java apunta a Java 8, seleccionar un JDK 21 ya instalado solo en esta consola:
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.12'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
npm test
node --check tests/firestore.test.mjs
node -e "JSON.parse(require('fs').readFileSync('firebase.json','utf8')); console.log('JSON valido')"
git diff --check
```

El puerto local es 8085 (8080 estaba ocupado). `npm test` arranca y apaga
Firestore, compila las reglas y ejecuta 21 casos con datos sintéticos bajo
`demo-eventaflex`. El test exige el host 127.0.0.1:8085 antes de escribir.
El vaciado de datos se ejecuta solo contra ese emulador.
No se usan configuraciones de cliente, cuentas de servicio ni usuarios reales.

Resultado verificado: **21/21**, cero fallos, omitidos o cancelados.
El emulador 1.22.0 inició en edición Standard con JDK 21.
JSON, sintaxis JavaScript y `git diff --check`: correctos.
`npm audit`: 20 alertas de herramientas de desarrollo (14 moderadas, 6 altas);
no se ejecutó `audit fix --force` ni se hicieron cambios incompatibles.
La instalación inicial agotó 120 s; se completó con scripts de instalación
desactivados. La CLI y las pruebas funcionan con esa instalación.

## Despliegue autorizado y comprobación manual

Único comando autorizado en esta tarea (solo después de pruebas verdes):

```powershell
firebase deploy --only firestore:rules --project eventaflex
```

No usar `firebase deploy` sin `--only`, ni desplegar Storage, índices o Functions.
No guardar credenciales en el repositorio. No crear usuarios o datos reales para probar.
La CLI confirmó `(default)` como Firestore Standard/Native en `eventaflex`;
solo se consultaron metadatos de la base.

**Despliegue ejecutado el 2026-12-02:** el comando exacto anterior finalizó con
código 0, compilación correcta y mensaje `released rules firestore.rules to
cloud.firestore`. Proyecto: `eventaflex`. No se desplegaron otros servicios.
No se ejecutaron pruebas ni lecturas de datos operativos en producción.

Para comprobar a mano sin tocar producción: ejecutar `npm test` y revisar los
casos de acceso cruzado, suspensión/reactivación, admin con UID coincidente y
Soporte. Para revisar el despliegue, abrir la pestaña **Reglas** de Firestore en
la consola de `eventaflex` y comprobar que la publicación corresponde a este
archivo, sin abrir colecciones ni exponer datos personales.

El usuario aprobó explícitamente B2 y sus 21 pruebas, y autorizó su entrega Git
mediante rama `feature/B2-reglas-firestore` y PR a `develop`. Esta entrega no
repite el despliegue ni incorpora nuevas funcionalidades. La compatibilidad F1
se relaciona con el PR independiente del cliente:
https://github.com/fernandaMacias173/frotend_eventa/pull/2.
