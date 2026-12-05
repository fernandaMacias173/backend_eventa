#!/usr/bin/env node
// B5 (AGENTS 8.3, DERCAS 7 y 23): crea la cuenta del superadministrador y le
// asigna o revoca el custom claim `admin: true` con Firebase Admin SDK.
//
// Uso (desde BACK/):
//   node scripts/superadmin.mjs asignar --correo admin@dominio.com [--crear]
//   node scripts/superadmin.mjs revocar --correo admin@dominio.com
//   node scripts/superadmin.mjs ver     --correo admin@dominio.com
//
// Credenciales: Application Default Credentials. Define la variable de entorno
// GOOGLE_APPLICATION_CREDENTIALS con la ruta a la cuenta de servicio, guardada
// FUERA del repositorio (nunca se versiona, AGENTS 9). Con los emuladores
// (FIREBASE_AUTH_EMULATOR_HOST / FIRESTORE_EMULATOR_HOST) no hace falta.
// La contraseña de --crear se lee de SUPERADMIN_CONTRASENA o se pide por
// consola sin mostrarla; nunca se pasa como argumento ni se imprime.

import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export class ErrorSuperadmin extends Error {}

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validarCorreo(correo) {
  const limpio = String(correo ?? '').trim().toLowerCase();
  if (!CORREO.test(limpio)) throw new ErrorSuperadmin('Escribe un correo válido con --correo.');
  return limpio;
}

async function buscarUsuario(auth, correo) {
  try {
    return await auth.getUserByEmail(correo);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') return null;
    throw error;
  }
}

/**
 * Asigna `admin: true` conservando otros claims. Rechaza cuentas que ya son
 * dueñas de un negocio: el superadmin es una cuenta separada (DERCAS 7, RN-04).
 */
export async function asignarAdmin({ auth, db, correo, crear = false, contrasena }) {
  const email = validarCorreo(correo);
  let usuario = await buscarUsuario(auth, email);
  let creado = false;
  if (!usuario) {
    if (!crear) {
      throw new ErrorSuperadmin(`No existe una cuenta con ${email}. Usa --crear para crearla.`);
    }
    if (!contrasena || contrasena.length < 12) {
      throw new ErrorSuperadmin('La contraseña del superadmin debe tener al menos 12 caracteres.');
    }
    usuario = await auth.createUser({ email, password: contrasena, emailVerified: false });
    creado = true;
  }
  const negocio = await db.doc(`Negocios/${usuario.uid}`).get();
  if (negocio.exists) {
    throw new ErrorSuperadmin(
      'Esta cuenta es dueña de un negocio. El superadministrador debe ser una cuenta separada.',
    );
  }
  const claims = { ...(usuario.customClaims ?? {}), admin: true };
  await auth.setCustomUserClaims(usuario.uid, claims);
  // Las sesiones abiertas deben renovar el token para ver el cambio.
  await auth.revokeRefreshTokens(usuario.uid);
  return { uid: usuario.uid, correo: email, creado };
}

/** Quita el claim `admin` (y conserva los demás). */
export async function revocarAdmin({ auth, correo }) {
  const email = validarCorreo(correo);
  const usuario = await buscarUsuario(auth, email);
  if (!usuario) throw new ErrorSuperadmin(`No existe una cuenta con ${email}.`);
  const { admin: _quitado, ...resto } = usuario.customClaims ?? {};
  await auth.setCustomUserClaims(usuario.uid, Object.keys(resto).length ? resto : null);
  await auth.revokeRefreshTokens(usuario.uid);
  return { uid: usuario.uid, correo: email };
}

export async function verAdmin({ auth, correo }) {
  const email = validarCorreo(correo);
  const usuario = await buscarUsuario(auth, email);
  if (!usuario) throw new ErrorSuperadmin(`No existe una cuenta con ${email}.`);
  return { uid: usuario.uid, correo: email, admin: usuario.customClaims?.admin === true };
}

function leerArgumentos(argv) {
  const [accion, ...resto] = argv;
  const opciones = { accion };
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a === '--crear') opciones.crear = true;
    else if (a === '--correo') opciones.correo = resto[++i];
    else if (a === '--proyecto') opciones.proyecto = resto[++i];
    else throw new ErrorSuperadmin(`Opción desconocida: ${a}`);
  }
  return opciones;
}

function proyectoPorDefecto() {
  const ruta = fileURLToPath(new URL('../.firebaserc', import.meta.url));
  return JSON.parse(readFileSync(ruta, 'utf8')).projects.default;
}

/** Pide la contraseña sin mostrarla en pantalla. */
function pedirContrasena() {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (texto) => {
      if (texto.includes('Contraseña')) process.stdout.write(texto);
    };
    rl.question('Contraseña del superadmin (mín. 12 caracteres): ', (valor) => {
      rl.close();
      process.stdout.write('\n');
      resolve(valor);
    });
  });
}

async function principal() {
  const op = leerArgumentos(process.argv.slice(2));
  if (!['asignar', 'revocar', 'ver'].includes(op.accion)) {
    throw new ErrorSuperadmin('Acción no válida. Usa: asignar | revocar | ver (ver docs/superadmin.md).');
  }
  const projectId = op.proyecto ?? process.env.GCLOUD_PROJECT ?? proyectoPorDefecto();
  const app = initializeApp({ projectId });
  const auth = getAuth(app);
  const db = getFirestore(app);
  const destino = process.env.FIREBASE_AUTH_EMULATOR_HOST ? 'emulador' : `proyecto ${projectId}`;

  if (op.accion === 'asignar') {
    let contrasena;
    if (op.crear) contrasena = process.env.SUPERADMIN_CONTRASENA ?? (await pedirContrasena());
    const r = await asignarAdmin({ auth, db, correo: op.correo, crear: op.crear, contrasena });
    console.log(`Listo (${destino}): ${r.correo} ${r.creado ? 'creada y ' : ''}con admin: true.`);
    console.log('Debe cerrar sesión y volver a entrar en el panel para aplicar el permiso.');
  } else if (op.accion === 'revocar') {
    const r = await revocarAdmin({ auth, correo: op.correo });
    console.log(`Listo (${destino}): ${r.correo} ya no es superadministrador.`);
  } else {
    const r = await verAdmin({ auth, correo: op.correo });
    console.log(`${r.correo}: ${r.admin ? 'es' : 'no es'} superadministrador (${destino}).`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((error) => {
    // Nunca se imprimen credenciales ni tokens: solo el mensaje.
    const mensaje = error instanceof ErrorSuperadmin ? error.message : `Error de Firebase: ${error?.code ?? error?.message}`;
    console.error(mensaje);
    process.exitCode = 1;
  });
}
