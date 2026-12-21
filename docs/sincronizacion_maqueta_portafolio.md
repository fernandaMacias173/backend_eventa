# Sincronización de Maqueta y Portafolio (DERCAS 22.1 y 22.2, v2.31)

**Estado: preparado y probado en local. Nada de esto está publicado.**

## Datos en Firestore
- `Negocios/{uid}/Portafolio/{id}`: `titulo` (1–60), `categoria` (hasta 40), `orden` (0–999), `fechaClave` (`''` o `AAAA-MM-DD`) y `fotoPath` = `negocios/{uid}/portafolio/{id}.jpg`.
- `Negocios/{uid}/Maqueta/{id}` tiene tres tipos:
  - `recorte`, con id `recorte_{inventarioId}`.
  - `pieza`.
  - `plantilla`, sin la foto del espacio.
- Maqueta exige `creadoEn` y `actualizadoEn` con la hora del servidor. `creadoEn` no cambia al editar.
- El id de los documentos solo admite `A-Z a-z 0-9 _ -` porque forma la ruta de la imagen.
- Las reglas aplican lo mismo que al resto de subcolecciones: solo el dueño, con el negocio activo, sin borrado en curso para escribir y con `accesoWeb` si la sesión es web.
- Los topes (60 trabajos, 150 imágenes y 30 plantillas) los controla la app.

## Imágenes (Worker)
| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/negocios/{uid}/portafolio/{id}.jpg`, `/negocios/{uid}/maqueta/{id}.png` | Bytes de la imagen |
| `PUT` | Igual, con `Content-Type: image/jpeg` o `image/png` | `{ fotoPath }` (ruta relativa) |
| `DELETE` | Igual | 204 |

- **Comprobaciones:**
  - ID token del dueño de esa ruta; el superadmin se rechaza.
  - El Worker lee `Negocios/{uid}` con el token del dueño, así las reglas exigen negocio activo y `accesoWeb` en la web.
  - `PUT` y `DELETE` se niegan con un borrado en curso (409).
- **Contenido:** JPEG o PNG reales, de hasta 2048 px por lado y 1 000 000 bytes. En Cloudinary siempre son `authenticated`, con `public_id` derivado en el servidor y lectura firmada.
- **CORS:** sin Origin para la app móvil, o desde `ORIGENES_WEB` para la App Web.
- **Borrado de cuenta:** ya elimina todo lo que está bajo `negocios/{uid}/`.
- **Fotos del espacio del cliente:** no tienen ruta y nunca se suben.

## Antes de publicar (solo con autorización)
1. Fijar `ORIGEN_PUBLICO` y comprobar el consumo real de Cloudinary Free y Workers Free.
2. Mantener el orden: reglas, después Worker, después las apps (`docs/acceso_web.md`).

## Pruebas
- `npm test`: reglas en el emulador.
- `npm run test:imagenes`: rutas, prefiltros, adaptador de Cloudinary y CORS.
- La consulta del estado con el token real no se prueba contra el emulador porque usa la URL de producción de Firestore. El comportamiento de las reglas con la sesión web sí está cubierto en `npm test`.
