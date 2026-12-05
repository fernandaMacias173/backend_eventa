# Superadministrador (B5)

Script: `scripts/superadmin.mjs` (Firebase Admin SDK). Cumple DERCAS 7, 7.1 y 23 y AGENTS 8.3 B5.

- La cuenta del superadministrador **no se registra desde la app**: se crea con este script.
- El permiso es el *custom claim* `admin: true`. No existe documento en Firestore para el superadmin.
- Una cuenta que ya es dueña de un negocio (`Negocios/{uid}` existe) es **rechazada**: el superadmin es una cuenta separada (RN-04).
- Se conservan los demás claims. Tras asignar o revocar, se revocan los *refresh tokens*: hay que volver a iniciar sesión en el panel.

## Credenciales (nunca en Git)

1. En la consola de Firebase → Configuración del proyecto → Cuentas de servicio → "Generar nueva clave privada".
2. Guarda el JSON **fuera** del repositorio (por ejemplo `C:\claves\eventaflex-admin.json`). El patrón `*-firebase-adminsdk-*.json` está en `.gitignore`, pero no lo copies dentro de `BACK/`.
3. En PowerShell, solo para esa ventana:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\claves\eventaflex-admin.json"
```

Al terminar, borra la variable (`Remove-Item Env:GOOGLE_APPLICATION_CREDENTIALS`) y, si no la vas a usar más, elimina la clave en la consola.

## Uso (desde `BACK/`)

```powershell
# Crear la cuenta y darle el permiso (pide la contraseña sin mostrarla; mínimo 12 caracteres)
node scripts/superadmin.mjs asignar --correo admin@tudominio.com --crear

# Dar el permiso a una cuenta que ya existe
node scripts/superadmin.mjs asignar --correo admin@tudominio.com

# Consultar o quitar el permiso
node scripts/superadmin.mjs ver --correo admin@tudominio.com
node scripts/superadmin.mjs revocar --correo admin@tudominio.com
```

- Proyecto por defecto: el de `.firebaserc` (`eventaflex`); se puede cambiar con `--proyecto`.
- Para automatizar `--crear`, la contraseña puede venir de `$env:SUPERADMIN_CONTRASENA`. Nunca se pasa como argumento ni se imprime.

## Pruebas

`npm run test:b5` levanta los emuladores de Auth y Firestore con las reglas reales y comprueba:

- crear exige `--crear` y una contraseña de 12 o más caracteres;
- `admin: true` se asigna conservando otros claims y no se asigna a una cuenta dueña de negocio;
- con el token real, el superadmin lista negocios, cambia solo `estado`, lee y cierra Soporte, y **recibe error de permisos al leer subcolecciones** (F9.5);
- un dueño normal solo lee su propio `Negocios/{uid}`;
- revocar quita el permiso, y la salida del CLI no contiene la contraseña.
