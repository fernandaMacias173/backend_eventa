import { readFileSync } from 'node:fs';
import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, addDoc, collection, collectionGroup, query, where, getDoc, getDocs, setDoc, updateDoc,
  deleteDoc, Timestamp, deleteField, serverTimestamp, setLogLevel, writeBatch, increment } from 'firebase/firestore';

// Solo emulador local: nunca se usan configuraciones, usuarios ni datos reales.
const projectId = 'demo-eventaflex';
const ahora = Timestamp.fromDate(new Date('2026-12-02T12:00:00Z'));
const tiempos = { creadoEn: ahora, actualizadoEn: ahora };
const negocio = () => ({ nombre: 'Negocio sintetico', correo: 'prueba@example.invalid', telefono: '+593000000000',
  logoPath: '', clausulas: [], limiteProduccionDiario: 0, umbralAmarillo: 80,
  umbralRecurrente: 1, umbralVip: 5, estado: 'activo', ultimoAcceso: ahora,
  consentimientos: { terminos: ahora, privacidad: ahora, responsable: ahora }, ...tiempos });
// Registro real: marcas con la hora del servidor (request.time), no con el reloj del cliente.
const negocioNuevo = () => ({ ...negocio(), creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp(),
  ultimoAcceso: serverTimestamp(),
  consentimientos: { terminos: serverTimestamp(), privacidad: serverTimestamp(), responsable: serverTimestamp() } });
const cliente = () => ({ nombre: 'Cliente sintetico', whatsapp: '+593000000000', notas: '',
  categoria: 'nuevo', totalEventos: 0, ...tiempos });
const inventario = () => ({ nombre: 'Silla sintetica', categoria: 'Alquiler', precioCentavos: 2550,
  reglaCobro: 'unidad', control: 'stock', stockTotal: 5, descuentosVolumen: [], fotoPath: '', activo: true, ...tiempos });
const evento = () => ({ clienteId: 'c', clienteNombre: 'Cliente sintetico', fecha: ahora, fechaClave: '2026-12-02',
  estado: 'borrador', items: [], descuentoCentavos: 0, descuentoMotivo: '', totalCentavos: 2550,
  pagos: [], totalPagadoCentavos: 0, lugar: '', notas: '', direccionReferencia: '', ...tiempos });
const gasto = () => ({ concepto: 'Harina sintetica', tipo: 'insumo', montoCentavos: 500, fecha: ahora, ...tiempos });
// Las altas de Soporte exigen la hora del servidor en creadoEn (v2.11).
const soporte = (id = 'a') => ({ negocioId: id, nombreNegocio: 'Negocio sintetico', mensaje: 'Consulta sintetica',
  estado: 'abierto', creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp() });
const ticketPublico = () => ({ nombreNegocio: 'Dulces Sinteticos', correoContacto: 'dueno@ejemplo.test',
  telefonoContacto: '+593990000000', categoria: 'acceso', prioridad: 'critica', origen: 'pre_login',
  mensaje: 'No puedo entrar: perdi acceso a mi correo registrado.', estado: 'abierto', creadoEn: serverTimestamp() });
const rutas = ['Inventario/i', 'Clientes/c', 'Eventos/e', 'Eventos/e/Gastos/g', 'Portafolio/p', 'Recordatorios/r'];
function datos(ruta, uid) {
  if (ruta.startsWith('Inventario')) return inventario();
  if (ruta.startsWith('Clientes')) return cliente();
  if (ruta.includes('Gastos')) return gasto();
  if (ruta.startsWith('Eventos')) return evento();
  if (ruta.startsWith('Portafolio')) return { titulo: 'Foto sintetica', categoria: 'Pasteles',
    fotoPath: `negocios/${uid}/portafolio/p.jpg`, orden: 0, fechaClave: '', ...tiempos };
  return { titulo: 'Recordatorio sintetico', fechaHora: ahora, completado: false, ...tiempos };
}
let entorno;
const db = (uid, claims = {}) => entorno.authenticatedContext(uid, claims).firestore();
before(async () => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? '', /^127\.0\.0\.1:8085$/);
  setLogLevel('silent');
  entorno = await initializeTestEnvironment({ projectId,
    firestore: { host: '127.0.0.1', port: 8085, rules: readFileSync('firestore.rules', 'utf8') } });
});
after(async () => { if (entorno) await entorno.cleanup(); });
beforeEach(async () => {
  await entorno.clearFirestore();
  await entorno.withSecurityRulesDisabled(async contexto => {
    const fs = contexto.firestore();
    for (const uid of ['a', 'b', 'suspendido']) {
      await setDoc(doc(fs, `Negocios/${uid}`), { ...negocio(), estado: uid === 'suspendido' ? 'suspendido' : 'activo' });
      for (const ruta of rutas) await setDoc(doc(fs, `Negocios/${uid}/${ruta}`), datos(ruta, uid));
      await setDoc(doc(fs, `Soporte/${uid}`), soporte(uid));
    }
  });
});

test('F1: registro con mapa exacto y login con set merge solo ultimoAcceso', async () => {
  const ref = doc(db('nuevo'), 'Negocios/nuevo');
  await assertSucceeds(setDoc(ref, negocioNuevo()));
  await assertSucceeds(setDoc(ref, { ultimoAcceso: serverTimestamp() }, { merge: true }));
  assert.equal((await getDoc(ref)).data().nombre, 'Negocio sintetico');
});
test('registro: marcas con reloj del cliente son rechazadas; deben ser request.time', async () => {
  const fs = db('nuevo');
  const ref = doc(fs, 'Negocios/nuevo');
  await assertFails(setDoc(ref, negocio()));
  await assertFails(setDoc(ref, { ...negocioNuevo(), creadoEn: Timestamp.now() }));
  await assertFails(setDoc(ref, { ...negocioNuevo(), ultimoAcceso: Timestamp.now() }));
  for (const clave of ['terminos', 'privacidad', 'responsable']) {
    await assertFails(setDoc(ref, { ...negocioNuevo(),
      consentimientos: { ...negocioNuevo().consentimientos, [clave]: Timestamp.now() } }));
  }
  await assertSucceeds(setDoc(ref, negocioNuevo()));
});
test('dueño no modifica consentimientos, creadoEn ni correo; sí otros campos', async () => {
  const ref = doc(db('a'), 'Negocios/a');
  await assertFails(updateDoc(ref, { creadoEn: serverTimestamp() }));
  await assertFails(updateDoc(ref, { correo: 'otro@example.invalid' }));
  await assertFails(updateDoc(ref, { consentimientos: { terminos: serverTimestamp(), privacidad: ahora, responsable: ahora } }));
  await assertFails(updateDoc(ref, { 'consentimientos.terminos': serverTimestamp() }));
  await assertFails(setDoc(ref, { ...negocio(), correo: 'otro@example.invalid' }));
  await assertSucceeds(updateDoc(ref, { nombre: 'Nombre nuevo', telefono: '+593111111111', actualizadoEn: serverTimestamp() }));
  await assertSucceeds(updateDoc(ref, { ultimoAcceso: serverTimestamp() }));
});
test('logoPath: acepta vacío o URL HTTPS canónica del Worker; rechaza el resto', async () => {
  const ref = doc(db('a'), 'Negocios/a');
  for (const valor of ['', 'https://eventaflex-imagenes.example.workers.dev/negocios/a/logo/logo.png']) {
    await assertSucceeds(updateDoc(ref, { logoPath: valor }));
  }
  for (const valor of ['negocios/a/logo/logo.png', 'http://worker.example/negocios/a/logo/logo.png',
    'https://worker.example/negocios/b/logo/logo.png', 'https://worker.example/negocios/a/logo/logo.png?token=x',
    'https://worker.example/negocios/a/logo/logo.png#x', 'https://u:p@worker.example/negocios/a/logo/logo.png',
    'https://worker.example:8443/negocios/a/logo/logo.png', 'https://worker.example/negocios/a/logo/logoxpng',
    'https://worker.example/x/negocios/a/logo/logo.png', 'https://res.cloudinary.com/x/negocios/a/logo/logo.png?sig=1']) {
    await assertFails(updateDoc(ref, { logoPath: valor }));
  }
});
test('logoPath: secure_url de Cloudinary (gfbufvrk) con archivo del propio uid', async () => {
  const ref = doc(db('a'), 'Negocios/a');
  for (const valor of [
    'https://res.cloudinary.com/gfbufvrk/image/upload/v1733/eventaflex/logos/a_1733.png',
    'https://res.cloudinary.com/gfbufvrk/image/upload/a_1.jpg',
    'https://res.cloudinary.com/gfbufvrk/image/upload/v2/eventaflex/logos/a_x-y.webp']) {
    await assertSucceeds(updateDoc(ref, { logoPath: valor }));
  }
  for (const valor of [
    'http://res.cloudinary.com/gfbufvrk/image/upload/v1/a_1.png',
    'https://res.cloudinary.com/otra/image/upload/v1/a_1.png',
    'https://res.cloudinary.com/gfbufvrk/image/upload/v1/b_1.png',
    'https://res.cloudinary.com/gfbufvrk/image/upload/v1/a_1.png?x=1',
    'https://res.cloudinary.com/gfbufvrk/image/upload/v1/a_1.svg',
    'https://res.cloudinary.com/gfbufvrk/raw/upload/v1/a_1.png',
    'https://res.cloudinary.com/gfbufvrk/image/upload/v1/' + 'x/'.repeat(150) + 'a_1.png']) {
    await assertFails(updateDoc(ref, { logoPath: valor }));
  }
});
test('rubro y categorias: opcionales, tipos y límites', async () => {
  const ref = doc(db('a'), 'Negocios/a');
  await assertSucceeds(updateDoc(ref, { rubro: 'Repostería y Postres', categorias: ['Tortas', 'Bocaditos'] }));
  await assertSucceeds(updateDoc(ref, { rubro: '', categorias: [] }));
  await assertFails(updateDoc(ref, { rubro: 5 }));
  await assertFails(updateDoc(ref, { rubro: 'x'.repeat(61) }));
  await assertFails(updateDoc(ref, { categorias: 'Tortas' }));
  await assertFails(updateDoc(ref, { categorias: Array.from({ length: 31 }, (_, i) => `C${i}`) }));
  await assertSucceeds(setDoc(doc(db('nuevo'), 'Negocios/nuevo'),
    { ...negocioNuevo(), rubro: 'Decoración', categorias: [] }));
});
test('anonimos: documento, todas las subcolecciones, Soporte y escrituras denegadas', async () => {
  const fs = entorno.unauthenticatedContext().firestore();
  for (const ruta of ['Negocios/a', ...rutas.map(r => `Negocios/a/${r}`), 'Soporte/a']) {
    await assertFails(getDoc(doc(fs, ruta)));
    await assertFails(setDoc(doc(fs, ruta), {}));
    await assertFails(deleteDoc(doc(fs, ruta)));
  }
});
test('dueño: lectura propia, edición y ninguna lectura/escritura/borrado cruzado', async () => {
  const fs = db('a');
  await assertSucceeds(getDoc(doc(fs, 'Negocios/a')));
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a'), { nombre: 'Nuevo nombre sintetico' }));
  for (const ruta of ['Negocios/b', ...rutas.map(r => `Negocios/b/${r}`), 'Soporte/b']) {
    await assertFails(getDoc(doc(fs, ruta)));
    await assertFails(updateDoc(doc(fs, ruta), { actualizadoEn: ahora }));
    await assertFails(deleteDoc(doc(fs, ruta)));
  }
});
for (const ruta of rutas) {
  test(`aislamiento y acceso legitimo a ${ruta}`, async () => {
    await assertSucceeds(getDoc(doc(db('a'), `Negocios/a/${ruta}`)));
    await assertSucceeds(setDoc(doc(db('a'), `Negocios/a/${ruta}`), datos(ruta, 'a')));
    await assertFails(setDoc(doc(db('b'), `Negocios/a/${ruta}`), datos(ruta, 'a')));
    await assertFails(getDocs(collection(db('b'), `Negocios/a/${ruta.substring(0, ruta.lastIndexOf('/'))}`)));
    await assertSucceeds(getDocs(collection(db('a'), `Negocios/a/${ruta.substring(0, ruta.lastIndexOf('/'))}`)));
  });
}
test('alta solo propia activa: rechaza suspendido, campos desconocidos y claim autoasignado', async () => {
  const fs = db('nuevo');
  for (const cambio of [{ estado: 'suspendido' }, { estado: 'invalido' }, { admin: true }, { nombre: 5 },
    { consentimientos: { terminos: true, privacidad: ahora, responsable: ahora } }, { ultimoAcceso: 'hoy' }]) {
    await assertFails(setDoc(doc(fs, 'Negocios/nuevo'), { ...negocio(), ...cambio }));
  }
  await assertFails(setDoc(doc(fs, 'Negocios/otro'), negocio()));
  await assertFails(setDoc(doc(db('a'), 'Negocios/a'), { ultimoAcceso: ahora }));
});
test('dueño no cambia ni elimina estado; negocio no se borra por ningún cliente', async () => {
  await assertFails(updateDoc(doc(db('a'), 'Negocios/a'), { estado: 'suspendido' }));
  await assertFails(updateDoc(doc(db('a'), 'Negocios/a'), { estado: deleteField() }));
  for (const fs of [db('a'), db('admin', { admin: true }), db('b')]) {
    await assertFails(deleteDoc(doc(fs, 'Negocios/a')));
  }
});
test('suspensión bloquea documento, subcolecciones y Soporte; reactivación restaura acceso', async () => {
  const fs = db('suspendido');
  for (const ruta of ['Negocios/suspendido', ...rutas.map(r => `Negocios/suspendido/${r}`), 'Soporte/suspendido']) {
    await assertFails(getDoc(doc(fs, ruta)));
    await assertFails(updateDoc(doc(fs, ruta), { actualizadoEn: ahora }));
    await assertFails(deleteDoc(doc(fs, ruta)));
  }
  await assertFails(setDoc(doc(fs, 'Soporte/nuevo'), soporte('suspendido')));
  await assertSucceeds(updateDoc(doc(db('admin', { admin: true }), 'Negocios/suspendido'), auditoria('activo')));
  await assertSucceeds(getDoc(doc(fs, 'Negocios/suspendido')));
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/suspendido/Clientes/c'), { notas: 'Reactivado' }));
});
// Cambio de estado del superadministrador con auditoría (DERCAS v2.19).
const auditoria = (estado, por = 'admin') =>
  ({ estado, estadoActualizadoEn: serverTimestamp(), estadoActualizadoPor: por });
test('admin lee documentos/lista, solo cambia estado, no crea ni edita otros campos', async () => {
  const fs = db('admin', { admin: true });
  await assertSucceeds(getDocs(collection(fs, 'Negocios')));
  await assertSucceeds(getDoc(doc(fs, 'Negocios/suspendido')));
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a'), auditoria('suspendido')));
  await assertFails(updateDoc(doc(fs, 'Negocios/a'), auditoria('otro')));
  await assertFails(updateDoc(doc(fs, 'Negocios/a'), { nombre: 'Prohibido' }));
  await assertFails(updateDoc(doc(fs, 'Negocios/a'), { estado: 'activo', actualizadoEn: Timestamp.now() }));
  await assertFails(setDoc(doc(fs, 'Negocios/admin'), negocio()));
  await assertFails(getDocs(collection(db('a', { admin: false }), 'Negocios')));
});
test('v2.19 auditoría: el admin registra quién y cuándo; nadie la falsifica', async () => {
  const fs = db('admin', { admin: true });
  const ref = doc(fs, 'Negocios/a');
  // Sin auditoría, con hora del cliente o suplantando a otro admin: rechazado.
  await assertFails(updateDoc(ref, { estado: 'suspendido' }));
  await assertFails(updateDoc(ref, { estado: 'suspendido', estadoActualizadoEn: Timestamp.now(), estadoActualizadoPor: 'admin' }));
  await assertFails(updateDoc(ref, auditoria('suspendido', 'otro-admin')));
  await assertFails(updateDoc(ref, { estado: 'suspendido', estadoActualizadoEn: serverTimestamp() }));
  await assertSucceeds(updateDoc(ref, auditoria('suspendido')));
  await assertSucceeds(updateDoc(ref, auditoria('activo')));
  const leido = (await getDoc(ref)).data();
  assert.equal(leido.estadoActualizadoPor, 'admin');
  assert.ok(leido.estadoActualizadoEn instanceof Timestamp);

  // El dueño no crea, cambia ni borra la auditoría, pero sigue editando su perfil.
  const duenio = doc(db('a'), 'Negocios/a');
  await assertFails(updateDoc(duenio, { estadoActualizadoPor: 'a' }));
  await assertFails(updateDoc(duenio, { estadoActualizadoEn: serverTimestamp() }));
  await assertFails(updateDoc(duenio, { estadoActualizadoEn: deleteField(), estadoActualizadoPor: deleteField() }));
  await assertSucceeds(updateDoc(duenio, { nombre: 'Nombre nuevo', actualizadoEn: serverTimestamp() }));
  await assertFails(setDoc(doc(db('nuevo'), 'Negocios/nuevo'), { ...negocioNuevo(), estadoActualizadoPor: 'nuevo' }));
});
test('RN04: admin nunca subcolecciones incluso con uid coincidente', async () => {
  for (const fs of [db('admin', { admin: true }), db('a', { admin: true })]) {
    for (const ruta of rutas) {
      const ref = doc(fs, `Negocios/a/${ruta}`);
      await assertFails(getDoc(ref));
      await assertFails(setDoc(ref, datos(ruta, 'a')));
      await assertFails(deleteDoc(ref));
      await assertFails(getDocs(collection(fs, `Negocios/a/${ruta.substring(0, ruta.lastIndexOf('/'))}`)));
    }
  }
});
test('Soporte: dueño crea/lee solo propio; no responde, edita o borra', async () => {
  const fs = db('a');
  await assertSucceeds(setDoc(doc(fs, 'Soporte/nuevo'), soporte()));
  await assertSucceeds(getDoc(doc(fs, 'Soporte/nuevo')));
  await assertSucceeds(getDocs(query(collection(fs, 'Soporte'), where('negocioId', '==', 'a'))));
  await assertFails(getDocs(collection(fs, 'Soporte')));
  await assertFails(setDoc(doc(fs, 'Soporte/falso'), soporte('b')));
  await assertFails(setDoc(doc(fs, 'Soporte/respondido'), { ...soporte(), estado: 'respondido', respuesta: 'Falsa', respondidoEn: ahora }));
  await assertFails(updateDoc(doc(fs, 'Soporte/a'), { mensaje: 'Edicion' }));
  await assertFails(deleteDoc(doc(fs, 'Soporte/a')));
});
test('Soporte: admin responde/cierra, no suplanta autor ni altera consulta ni borra', async () => {
  const fs = db('admin', { admin: true });
  const ref = doc(fs, 'Soporte/a');
  await assertSucceeds(getDocs(collection(fs, 'Soporte')));
  await assertSucceeds(updateDoc(ref, { estado: 'respondido', respuesta: 'Respuesta sintetica', respondidoEn: ahora }));
  await assertSucceeds(updateDoc(ref, { estado: 'cerrado' }));
  await assertFails(updateDoc(ref, { negocioId: 'b' }));
  await assertFails(updateDoc(ref, { mensaje: 'Reescrito' }));
  await assertFails(updateDoc(ref, { estado: 'invalido' }));
  await assertFails(deleteDoc(ref));
  await assertFails(setDoc(doc(fs, 'Soporte/suplantado'), soporte('admin')));
});
test('Soporte: respuesta requiere texto y timestamp; tipos inválidos rechazados', async () => {
  const ref = doc(db('admin', { admin: true }), 'Soporte/a');
  for (const cambio of [{ estado: 'respondido' }, { estado: 'respondido', respuesta: '', respondidoEn: ahora },
    { estado: 'respondido', respuesta: 'Respuesta', respondidoEn: 'hoy' }]) await assertFails(updateDoc(ref, cambio));
  await assertFails(setDoc(doc(db('a'), 'Soporte/invalido'), { ...soporte(), mensaje: 42 }));
});
test('catálogo: descripcion opcional, foto Cloudinary propia, límites y CRUD del dueño', async () => {
  const ref = doc(db('a'), 'Negocios/a/Inventario/i');
  const foto = 'https://res.cloudinary.com/gfbufvrk/image/upload/v1/eventaflex/catalogo/a_cat_1.jpg';
  await assertSucceeds(updateDoc(ref, { descripcion: 'Silla blanca acolchada', fotoPath: foto }));
  await assertSucceeds(updateDoc(ref, { control: 'ninguno', stockTotal: deleteField() }));
  await assertSucceeds(updateDoc(ref, { activo: false }));
  for (const cambio of [{ descripcion: 'x'.repeat(301) }, { descripcion: 5 }, { nombre: '' },
    { nombre: 'x'.repeat(81) }, { categoria: '' }, { categoria: 'x'.repeat(41) },
    { fotoPath: 'https://res.cloudinary.com/gfbufvrk/image/upload/v1/b_cat_1.jpg' },
    { fotoPath: 'https://res.cloudinary.com/otra/image/upload/v1/a_cat_1.jpg' },
    { fotoPath: 'https://evil.example/a_cat_1.jpg' }]) {
    await assertFails(updateDoc(ref, cambio));
  }
  await assertSucceeds(setDoc(doc(db('a'), 'Negocios/a/Inventario/nuevo'),
    { ...inventario(), descripcion: '', fotoPath: foto }));
  await assertFails(getDoc(doc(db('b'), 'Negocios/a/Inventario/nuevo')));
  await assertSucceeds(deleteDoc(doc(db('a'), 'Negocios/a/Inventario/nuevo')));
});
test('combos (v2.26): hasta 2 fotos extra propias; más, vacías o ajenas se rechazan', async () => {
  const ref = doc(db('a'), 'Negocios/a/Inventario/i');
  const url = (n) => `https://res.cloudinary.com/gfbufvrk/image/upload/v1/eventaflex/catalogo/a_cat_${n}.jpg`;
  await assertSucceeds(updateDoc(ref, { categoria: 'Combos', fotoPath: url(1), fotosExtra: [url(2), url(3)] }));
  await assertSucceeds(updateDoc(ref, { fotosExtra: [url(4)] }));
  await assertSucceeds(updateDoc(ref, { fotosExtra: deleteField() }));
  for (const fotosExtra of [[url(2), url(3), url(4)], [''], 'texto', [5],
    ['https://res.cloudinary.com/gfbufvrk/image/upload/v1/b_cat_1.jpg'],
    [url(2), 'https://evil.example/a_cat_1.jpg']]) {
    await assertFails(updateDoc(ref, { fotosExtra }));
  }
  await assertFails(getDoc(doc(db('b'), 'Negocios/a/Inventario/i')));
});
test('clientes: correo y cédula/RUC opcionales, WhatsApp internacional y límites', async () => {
  const ref = doc(db('a'), 'Negocios/a/Clientes/c');
  await assertSucceeds(updateDoc(ref, { correo: 'ana@correo.ec', identificacion: '1312345678',
    direccionReferencia: 'Barrio Centro' }));
  await assertSucceeds(updateDoc(ref, { identificacion: '1312345678001' }));
  await assertSucceeds(updateDoc(ref, { identificacion: '', correo: '' }));
  for (const cambio of [{ whatsapp: '0991234567' }, { whatsapp: '+59399' }, { identificacion: '123' },
    { identificacion: 1312345678 }, { correo: 5 }, { correo: 'x'.repeat(101) }, { nombre: '' },
    { nombre: 'x'.repeat(101) }, { notas: 'x'.repeat(501) }, { direccionReferencia: 'x'.repeat(201) },
    { cedula: '1312345678' }]) {
    await assertFails(updateDoc(ref, cambio));
  }
  const nuevo = doc(db('a'), 'Negocios/a/Clientes/nuevo');
  await assertSucceeds(setDoc(nuevo, { ...cliente(), correo: '', identificacion: '' }));
  await assertFails(getDoc(doc(db('b'), 'Negocios/a/Clientes/nuevo')));
  await assertSucceeds(deleteDoc(nuevo));
});
test('tipos críticos y rutas Storage de otro negocio son rechazados', async () => {
  const fs = db('a');
  for (const [ruta, cambio] of [['Inventario/i', { precioCentavos: 25.5 }], ['Inventario/i', { control: 'otro' }],
    ['Inventario/i', { reglaCobro: 'otro' }], ['Inventario/i', { stockTotal: -1 }],
    ['Inventario/i', { fotoPath: 'negocios/b/catalogo/i.jpg' }], ['Clientes/c', { categoria: 'VIP' }],
    ['Clientes/c', { latitud: 91 }], ['Eventos/e', { totalCentavos: 25.5 }], ['Eventos/e', { estado: 'otro' }],
    ['Eventos/e', { fechaClave: '02/12/2026' }], ['Eventos/e', { pagos: {} }],
    ['Eventos/e/Gastos/g', { montoCentavos: 5.5 }], ['Eventos/e/Gastos/g', { tipo: 'ayudante' }],
    ['Portafolio/p', { fotoPath: 'negocios/b/portafolio/p.jpg' }], ['Recordatorios/r', { completado: 'si' }]]) {
    await assertFails(updateDoc(doc(fs, `Negocios/a/${ruta}`), cambio));
  }
});
test('pagos existentes no desaparecen; eventos terminales y sus gastos no se editan', async () => {
  const fs = db('a');
  const ref = doc(fs, 'Negocios/a/Eventos/e');
  const pago = { id: 'p1', montoCentavos: 1000, fecha: ahora, nota: '' };
  await assertSucceeds(updateDoc(ref, { pagos: [pago], totalPagadoCentavos: 1000, estado: 'reservaParcial' }));
  await assertFails(updateDoc(ref, { pagos: [] }));
  await assertFails(deleteDoc(ref));
  await assertSucceeds(updateDoc(ref, { estado: 'cancelado' }));
  await assertFails(updateDoc(ref, { notas: 'Cambio' }));
  await assertFails(updateDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/g'), { montoCentavos: 600 }));
});
test('cobro por día (DERCAS v2.9): Inventario acepta dia y los ítems guardan duracion', async () => {
  const fs = db('a');
  const inv = doc(fs, 'Negocios/a/Inventario/i');
  await assertSucceeds(updateDoc(inv, { reglaCobro: 'dia' }));
  await assertSucceeds(updateDoc(inv, { reglaCobro: 'hora' }));
  await assertFails(updateDoc(inv, { reglaCobro: 'semana' }));
  await assertFails(updateDoc(inv, { unidadCobro: 'dia' }));
  const carpas = { inventarioId: 'i', nombre: 'Carpas', cantidad: 5, duracion: 2,
    precioUnitarioCentavos: 1500, reglaCobro: 'dia', control: 'stock', subtotalCentavos: 15000 };
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a/Eventos/e'), { items: [carpas], totalCentavos: 15000 }));
  await assertFails(getDoc(doc(db('b'), 'Negocios/a/Inventario/i')));
});test('cotizaciones: Enviada, estado coherente con pagos y cliente actualizado en lote', async () => {
  const fs = db('a');
  const ref = doc(fs, 'Negocios/a/Eventos/e');
  const item = { inventarioId: 'i', nombre: 'Silla', cantidad: 2, duracion: 1, precioUnitarioCentavos: 1275,
    reglaCobro: 'unidad', control: 'stock', subtotalCentavos: 2550 };
  await assertSucceeds(updateDoc(ref, { estado: 'enviado', items: [item] }));
  // Sin pagos no puede figurar como Reserva parcial ni Confirmado.
  await assertFails(updateDoc(ref, { estado: 'reservaParcial' }));
  await assertFails(updateDoc(ref, { estado: 'confirmado' }));
  const p1 = { id: 'p1', montoCentavos: 1000, fecha: ahora, nota: 'Abono' };
  // Con anticipo no puede seguir como Enviada ni declararse Confirmado.
  await assertFails(updateDoc(ref, { pagos: [p1], totalPagadoCentavos: 1000 }));
  await assertFails(updateDoc(ref, { pagos: [p1], totalPagadoCentavos: 1000, estado: 'confirmado' }));
  await assertSucceeds(updateDoc(ref, { pagos: [p1], totalPagadoCentavos: 1000, estado: 'reservaParcial' }));
  const p2 = { id: 'p2', montoCentavos: 1550, fecha: ahora, nota: 'Saldo' };
  // Pago del saldo + contador del cliente en el mismo lote (DERCAS 10).
  const lote = writeBatch(fs);
  lote.update(ref, { pagos: [p1, p2], totalPagadoCentavos: 2550, estado: 'confirmado' });
  lote.update(doc(fs, 'Negocios/a/Clientes/c'), { totalEventos: increment(1), categoria: 'recurrente' });
  await assertSucceeds(lote.commit());
  await assertFails(updateDoc(ref, { estado: 'reservaParcial' }));
  await assertSucceeds(updateDoc(ref, { estado: 'finalizado' }));
  // Límites de tamaño y el otro negocio no puede tocarla.
  const nuevo = doc(fs, 'Negocios/a/Eventos/n');
  await assertFails(setDoc(nuevo, { ...evento(), notas: 'x'.repeat(501) }));
  await assertFails(setDoc(nuevo, { ...evento(), items: Array(101).fill(item) }));
  await assertFails(setDoc(doc(db('b'), 'Negocios/a/Eventos/n'), evento()));
  await assertFails(setDoc(nuevo, { ...evento(), totalPagadoCentavos: 100 }));
});
test('coordenadas opcionales, dinero entero y gastos ayudante válidos', async () => {
  const fs = db('a');
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a/Clientes/c'), { direccionReferencia: 'Direccion sintetica' }));
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a/Clientes/c'), { latitud: -0.69, longitud: -80.09 }));
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/ay'),
    { ...gasto(), tipo: 'ayudante', nombreAyudante: 'Persona sintetica' }));
});
test('v2.24 VIP manual: booleano opcional; marcado exige categoría vip; desmarcar lo quita', async () => {
  const ref = doc(db('a'), 'Negocios/a/Clientes/c');
  await assertSucceeds(updateDoc(ref, { esVipManual: true, categoria: 'vip' }));
  // Desmarcado: se borra el campo y la categoría vuelve a la automática.
  await assertSucceeds(updateDoc(ref, { esVipManual: deleteField(), categoria: 'nuevo' }));
  await assertSucceeds(updateDoc(ref, { esVipManual: false }));
  for (const cambio of [{ esVipManual: true, categoria: 'nuevo' }, { esVipManual: 'si', categoria: 'vip' },
    { esVipManual: 1, categoria: 'vip' }]) {
    await assertFails(updateDoc(ref, cambio));
  }
  const nuevo = doc(db('a'), 'Negocios/a/Clientes/vip');
  await assertSucceeds(setDoc(nuevo, { ...cliente(), categoria: 'vip', esVipManual: true }));
  await assertFails(getDoc(doc(db('b'), 'Negocios/a/Clientes/vip')));
  await assertSucceeds(deleteDoc(nuevo));
});
test('v2.23 envío: cortesía o cobrado con concepto; tipos y límites; método de pago en pagos', async () => {
  const fs = db('a');
  const ruta = 'Negocios/a/Eventos/e';
  // Opcional: un evento sin envío sigue siendo válido (eventos anteriores).
  await assertSucceeds(setDoc(doc(fs, ruta), evento()));
  await assertSucceeds(setDoc(doc(fs, ruta), { ...evento(), envioGratis: true, costoEnvioCentavos: 0, conceptoEnvio: '' }));
  await assertSucceeds(setDoc(doc(fs, ruta), { ...evento(), envioGratis: false, costoEnvioCentavos: 1500,
    conceptoEnvio: 'Zona urbana Chone', totalCentavos: 4050 }));
  await assertSucceeds(setDoc(doc(fs, ruta), { ...evento(), estado: 'reservaParcial', totalPagadoCentavos: 1000,
    pagos: [{ id: 'p1', montoCentavos: 1000, fecha: ahora, nota: '', metodoPago: 'transferencia' }] }));
  for (const malo of [
    { envioGratis: true, costoEnvioCentavos: 500, conceptoEnvio: 'Cortesia con monto' },
    { costoEnvioCentavos: 500, conceptoEnvio: '' },
    { costoEnvioCentavos: -1, conceptoEnvio: 'Negativo' },
    { costoEnvioCentavos: 5.5, conceptoEnvio: 'Decimal' },
    { costoEnvioCentavos: 100000001, conceptoEnvio: 'Excesivo' },
    { costoEnvioCentavos: 500, conceptoEnvio: 'x'.repeat(81) },
    { envioGratis: 'si' },
    { costoEnvio: 500 },
  ]) {
    await assertFails(setDoc(doc(fs, ruta), { ...evento(), ...malo }));
  }
});
test('rutas desconocidas y consultas collectionGroup denegadas', async () => {
  for (const fs of [db('a'), db('admin', { admin: true })]) {
    for (const ruta of ['Otra/x', 'Negocios/a/Otra/x', 'Negocios/a/Clientes/c/Privado/x', 'Negocios/a/Gastos/g']) {
      await assertFails(getDoc(doc(fs, ruta)));
      await assertFails(setDoc(doc(fs, ruta), tiempos));
    }
    await assertFails(getDocs(collectionGroup(fs, 'Clientes')));
  }
});

test('F6 gastos: concepto, monto y ayudante con límites; otro negocio no lee ni escribe', async () => {
  const fs = db('a');
  const ruta = 'Negocios/a/Eventos/e/Gastos/f6';
  await assertSucceeds(setDoc(doc(fs, ruta), { ...gasto(), tipo: 'transporte', montoCentavos: 100000000 }));
  for (const malo of [{ concepto: '' }, { concepto: 'x'.repeat(81) }, { montoCentavos: 0 }, { montoCentavos: -500 },
    { montoCentavos: 100000001 }, { tipo: 'ayudante', nombreAyudante: '' },
    { tipo: 'ayudante', nombreAyudante: 'y'.repeat(61) }, { tipo: 'insumo', nombreAyudante: 'Sobra' }]) {
    await assertFails(setDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/malo'), { ...gasto(), ...malo }));
  }
  await assertSucceeds(deleteDoc(doc(fs, ruta)));
  await assertFails(getDocs(collection(db('b'), 'Negocios/a/Eventos/e/Gastos')));
  await assertFails(setDoc(doc(db('b'), 'Negocios/a/Eventos/e/Gastos/intruso'), gasto()));
  await assertFails(getDocs(collection(db('admin', { admin: true }), 'Negocios/a/Eventos/e/Gastos')));
});

test('F7 recordatorios: título y eventoId con límites; completar y borrar; aislamiento', async () => {
  const fs = db('a');
  const ruta = 'Negocios/a/Recordatorios/f7';
  await assertSucceeds(setDoc(doc(fs, ruta), { ...datos('Recordatorios/r', 'a'), titulo: 'Comprar insumos', eventoId: 'e' }));
  await assertSucceeds(updateDoc(doc(fs, ruta), { completado: true, actualizadoEn: ahora }));
  for (const malo of [{ titulo: '' }, { titulo: 'x'.repeat(101) }, { eventoId: 'y'.repeat(101) }, { completado: 'si' },
    { fechaHora: '2026-12-05' }, { prioridad: 1 }]) {
    await assertFails(setDoc(doc(fs, 'Negocios/a/Recordatorios/malo'), { ...datos('Recordatorios/r', 'a'), ...malo }));
  }
  await assertFails(getDocs(collection(db('b'), 'Negocios/a/Recordatorios')));
  await assertFails(getDocs(collection(db('admin', { admin: true }), 'Negocios/a/Recordatorios')));
  await assertSucceeds(deleteDoc(doc(fs, ruta)));
});

test('v2.11 Soporte público: sin sesión crea ticket pre-login válido con prioridad crítica', async () => {
  const anon = entorno.unauthenticatedContext().firestore();
  await assertSucceeds(setDoc(doc(anon, 'Soporte/publico1'), ticketPublico()));
  for (const [categoria, prioridad] of [['cobro', 'media'], ['tecnico', 'media'], ['consulta', 'baja']]) {
    await assertSucceeds(addDoc(collection(anon, 'Soporte'), { ...ticketPublico(), categoria, prioridad }));
  }
  const admin = db('admin', { admin: true });
  const guardado = (await getDoc(doc(admin, 'Soporte/publico1'))).data();
  assert.equal(guardado.prioridad, 'critica');
  assert.equal(guardado.origen, 'pre_login');
});

test('v2.11 Soporte público: payloads inválidos rechazados', async () => {
  const anon = entorno.unauthenticatedContext().firestore();
  const { correoContacto, ...sinCorreo } = ticketPublico();
  const malos = [
    sinCorreo,
    { nombreNegocio: 'A' }, { nombreNegocio: 'x'.repeat(81) },
    { correoContacto: 'a@b' }, { correoContacto: 'x'.repeat(101) },
    { telefonoContacto: '123456' }, { telefonoContacto: '1'.repeat(21) },
    { categoria: 'otra' }, { prioridad: 'alta' }, { origen: 'app_autenticada' }, { origen: 'web' },
    { estado: 'respondido' }, { estado: 'cerrado' }, { mensaje: 'Corto' }, { mensaje: 'x'.repeat(501) },
    { creadoEn: ahora }, { negocioId: 'a' }, { respuesta: 'Falsa' }, { respondidoEn: ahora },
    { campoExtra: true }, { mensaje: 42 },
  ];
  for (const malo of malos) {
    await assertFails(setDoc(doc(anon, 'Soporte/malo'), malo === sinCorreo ? malo : { ...ticketPublico(), ...malo }));
  }
  // Un usuario autenticado no puede hacerse pasar por pre-login.
  await assertFails(setDoc(doc(db('a'), 'Soporte/finge'), ticketPublico()));
});

test('v2.11 Soporte público: sin lectura, edición ni borrado públicos; solo admin lista', async () => {
  await entorno.withSecurityRulesDisabled(async c => {
    await setDoc(doc(c.firestore(), 'Soporte/pub'), { ...ticketPublico(), creadoEn: ahora });
  });
  const anon = entorno.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(anon, 'Soporte/pub')));
  await assertFails(getDocs(collection(anon, 'Soporte')));
  await assertFails(updateDoc(doc(anon, 'Soporte/pub'), { prioridad: 'baja' }));
  await assertFails(deleteDoc(doc(anon, 'Soporte/pub')));
  for (const otro of [db('a'), db('b')]) {
    await assertFails(getDoc(doc(otro, 'Soporte/pub')));
    await assertFails(getDocs(collection(otro, 'Soporte')));
  }
  const admin = db('admin', { admin: true });
  await assertSucceeds(getDocs(query(collection(admin, 'Soporte'), where('prioridad', '==', 'critica'))));
  await assertFails(updateDoc(doc(admin, 'Soporte/pub'), { prioridad: 'baja' }));
  await assertSucceeds(updateDoc(doc(admin, 'Soporte/pub'), { estado: 'respondido', respuesta: 'Te escribimos por WhatsApp.', respondidoEn: ahora }));
  await assertSucceeds(updateDoc(doc(admin, 'Soporte/pub'), { estado: 'cerrado' }));
  await assertFails(deleteDoc(doc(admin, 'Soporte/pub')));
});

test('v2.11 Soporte del dueño: clasificación opcional y validada; no puede marcarse pre-login', async () => {
  const fs = db('a');
  await assertSucceeds(setDoc(doc(fs, 'Soporte/clasificado'), { ...soporte(), categoria: 'tecnico', prioridad: 'media',
    origen: 'app_autenticada', telefonoContacto: '0991234567' }));
  await assertSucceeds(getDocs(query(collection(fs, 'Soporte'), where('negocioId', '==', 'a'))));
  for (const malo of [{ origen: 'pre_login' }, { prioridad: 'urgente' }, { categoria: 'ventas' }, { telefonoContacto: '12' }]) {
    await assertFails(setDoc(doc(fs, 'Soporte/malo'), { ...soporte(), ...malo }));
  }
});

// B4 (DERCAS 18, 22.1 y 23): control privado y bloqueo durable de escrituras.
const eliminacion = estado => ({ estado, paso: 'subcolecciones', intentos: 1, solicitadaEn: ahora, actualizadoEn: ahora });
async function marcarEliminacion(uid, estado) {
  await entorno.withSecurityRulesDisabled(async c => setDoc(doc(c.firestore(), `Eliminaciones/${uid}`), eliminacion(estado)));
}
test('B4: nadie lee ni escribe Eliminaciones desde un cliente (dueño, admin ni anónimo)', async () => {
  await marcarEliminacion('a', 'en_proceso');
  for (const fs of [db('a'), db('admin', { admin: true }), entorno.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(doc(fs, 'Eliminaciones/a')));
    await assertFails(getDocs(collection(fs, 'Eliminaciones')));
    await assertFails(setDoc(doc(fs, 'Eliminaciones/a'), eliminacion('fallida')));
    await assertFails(deleteDoc(doc(fs, 'Eliminaciones/a')));
  }
  await assertFails(setDoc(doc(db('b'), 'Eliminaciones/b'), eliminacion('solicitada')));
});
test('B4: con eliminación en curso el dueño lee pero no escribe, ni sube Soporte ni se re-registra', async () => {
  for (const estado of ['solicitada', 'en_proceso', 'completada']) {
    await marcarEliminacion('a', estado);
    const fs = db('a');
    await assertSucceeds(getDoc(doc(fs, 'Negocios/a')));
    for (const ruta of rutas) {
      await assertSucceeds(getDoc(doc(fs, `Negocios/a/${ruta}`)));
      await assertFails(updateDoc(doc(fs, `Negocios/a/${ruta}`), { actualizadoEn: serverTimestamp() }));
      await assertFails(setDoc(doc(fs, `Negocios/a/${ruta}-nuevo`), datos(ruta, 'a')));
    }
    await assertFails(deleteDoc(doc(fs, 'Negocios/a/Clientes/c')));
    await assertFails(updateDoc(doc(fs, 'Negocios/a'), { nombre: 'Otro', actualizadoEn: serverTimestamp() }));
    await assertFails(setDoc(doc(fs, 'Soporte/nuevo-a'), soporte('a')));
  }
  // Re-registro tras borrar el documento, antes de eliminar Auth: rechazado.
  await entorno.withSecurityRulesDisabled(async c => deleteDoc(doc(c.firestore(), 'Negocios/a')));
  await assertFails(setDoc(doc(db('a'), 'Negocios/a'), negocioNuevo()));
  // Otro negocio no se ve afectado.
  await assertSucceeds(updateDoc(doc(db('b'), 'Negocios/b/Clientes/c'), { notas: 'Sigue igual' }));
});
test('B4: estado fallida reabre las escrituras del dueño (recuperación manual)', async () => {
  await marcarEliminacion('a', 'fallida');
  const fs = db('a');
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a/Clientes/c'), { notas: 'Recuperado' }));
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a'), { nombre: 'Recuperado', actualizadoEn: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(fs, 'Soporte/nuevo-a'), soporte('a')));
});

// v2.21 (DERCAS 22.1 y 23): alertas de intentos fallidos. Solo el Worker las
// crea; el superadmin las lee y las atiende borrando el correo.
const alerta = () => ({ correo: 'intento@ejemplo.test', tipoAcceso: 'app_dueno_negocio', estado: 'pendiente',
  reportes: 1, creadaEn: ahora, actualizadaEn: ahora });
const atender = uid => ({ estado: 'atendida', correo: '', atendidaEn: serverTimestamp(), atendidaPor: uid });
async function sembrarAlerta(id = 'x') {
  await entorno.withSecurityRulesDisabled(async c => setDoc(doc(c.firestore(), `AlertasSeguridad/${id}`), alerta()));
}
test('v2.21: AlertasSeguridad solo la lee el admin; dueños y anónimos no leen, crean ni borran', async () => {
  await sembrarAlerta();
  const admin = db('admin', { admin: true });
  await assertSucceeds(getDoc(doc(admin, 'AlertasSeguridad/x')));
  await assertSucceeds(getDocs(collection(admin, 'AlertasSeguridad')));
  await assertFails(setDoc(doc(admin, 'AlertasSeguridad/nueva'), alerta()));
  await assertFails(deleteDoc(doc(admin, 'AlertasSeguridad/x')));
  for (const fs of [db('a'), entorno.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(doc(fs, 'AlertasSeguridad/x')));
    await assertFails(getDocs(collection(fs, 'AlertasSeguridad')));
    await assertFails(setDoc(doc(fs, 'AlertasSeguridad/y'), alerta()));
    await assertFails(updateDoc(doc(fs, 'AlertasSeguridad/x'), atender('a')));
    await assertFails(deleteDoc(doc(fs, 'AlertasSeguridad/x')));
  }
});
test('v2.21: el admin atiende borrando el correo, con su uid y la hora del servidor; nada más', async () => {
  await sembrarAlerta();
  const admin = db('admin', { admin: true });
  const ref = doc(admin, 'AlertasSeguridad/x');
  // Sin borrar el correo, con otro uid, con reloj del cliente o tocando otros campos: rechazado.
  await assertFails(updateDoc(ref, { ...atender('admin'), correo: 'intento@ejemplo.test' }));
  await assertFails(updateDoc(ref, atender('otro')));
  await assertFails(updateDoc(ref, { ...atender('admin'), atendidaEn: ahora }));
  await assertFails(updateDoc(ref, { ...atender('admin'), reportes: 0 }));
  await assertFails(updateDoc(ref, { ...atender('admin'), estado: 'pendiente' }));
  await assertSucceeds(updateDoc(ref, atender('admin')));
  // Una vez atendida no se reabre ni se vuelve a editar.
  await assertFails(updateDoc(ref, { estado: 'pendiente' }));
  await assertFails(updateDoc(ref, atender('admin')));
});

test('v2.27: Recuperaciones y BloqueosAcceso son privadas; AuditoriaSoporte solo la lee el admin', async () => {
  await entorno.withSecurityRulesDisabled(async c => {
    const fs = c.firestore();
    await setDoc(doc(fs, 'Recuperaciones/a'), { codigoHash: 'x', intentos: 0 });
    await setDoc(doc(fs, `BloqueosAcceso/${'b'.repeat(40)}`), { tipoAcceso: 'app_dueno_negocio' });
    await setDoc(doc(fs, 'AuditoriaSoporte/r1'), { accion: 'desbloquear', negocioId: 'a', adminUid: 'super' });
  });
  const admin = db('super', { admin: true }), dueno = db('a'), anonimo = entorno.unauthenticatedContext().firestore();
  for (const fs of [admin, dueno, anonimo]) {
    await assertFails(getDoc(doc(fs, 'Recuperaciones/a')));
    await assertFails(setDoc(doc(fs, 'Recuperaciones/a'), { codigoHash: 'y' }));
    await assertFails(getDoc(doc(fs, `BloqueosAcceso/${'b'.repeat(40)}`)));
    await assertFails(setDoc(doc(fs, `BloqueosAcceso/${'c'.repeat(40)}`), { tipoAcceso: 'panel_admin' }));
    await assertFails(setDoc(doc(fs, 'AuditoriaSoporte/r2'), { accion: 'correo' }));
    await assertFails(deleteDoc(doc(fs, 'AuditoriaSoporte/r1')));
  }
  await assertSucceeds(getDoc(doc(admin, 'AuditoriaSoporte/r1')));
  await assertFails(getDoc(doc(dueno, 'AuditoriaSoporte/r1')));
});

test('v2.27: resincronizarEn lo pone solo el Worker; el dueño sigue guardando su perfil sin tocarlo', async () => {
  await entorno.withSecurityRulesDisabled(async c => updateDoc(doc(c.firestore(), 'Negocios/a'), { resincronizarEn: ahora }));
  const dueno = db('a'), admin = db('super', { admin: true });
  await assertSucceeds(updateDoc(doc(dueno, 'Negocios/a'), { nombre: 'Nuevo nombre sintetico' }));
  await assertFails(updateDoc(doc(dueno, 'Negocios/a'), { resincronizarEn: serverTimestamp() }));
  await assertFails(updateDoc(doc(dueno, 'Negocios/a'), { resincronizarEn: deleteField() }));
  await assertFails(updateDoc(doc(dueno, 'Negocios/b'), { resincronizarEn: serverTimestamp() }));
  await assertFails(updateDoc(doc(admin, 'Negocios/a'), { resincronizarEn: serverTimestamp() }));
});

test('v2.27: reporte técnico con subtipo solo en la categoría técnica', async () => {
  const dueno = db('a');
  const base = { ...soporte('a'), categoria: 'tecnico', prioridad: 'critica', mensaje: 'La agenda no sincroniza desde ayer.' };
  for (const subtipo of ['sincronizacion', 'almacenamiento', 'red', 'otro']) {
    await assertSucceeds(addDoc(collection(dueno, 'Soporte'), { ...base, subtipo }));
  }
  await assertFails(addDoc(collection(dueno, 'Soporte'), { ...base, subtipo: 'virus' }));
  await assertFails(addDoc(collection(dueno, 'Soporte'), { ...base, categoria: 'cobro', subtipo: 'red' }));
  // El admin responde un reporte con subtipo sin alterarlo.
  const ref = await addDoc(collection(dueno, 'Soporte'), { ...base, subtipo: 'red' });
  const admin = db('super', { admin: true });
  await assertSucceeds(updateDoc(doc(admin, ref.path), { estado: 'respondido', respuesta: 'Revisa tu señal.', respondidoEn: serverTimestamp() }));
  await assertFails(updateDoc(doc(admin, ref.path), { subtipo: 'otro' }));
});

test('v2.27: origen recuperacion_whatsapp solo lo crea el Worker; el admin lo responde', async () => {
  const intento = { ...soporte('a'), categoria: 'acceso', prioridad: 'critica', origen: 'recuperacion_whatsapp',
    mensaje: 'Pide un codigo de recuperacion por WhatsApp.' };
  await assertFails(addDoc(collection(db('a'), 'Soporte'), intento));
  const { negocioId, ...sinNegocio } = intento;
  assert.equal(negocioId, 'a');
  await assertFails(addDoc(collection(entorno.unauthenticatedContext().firestore(), 'Soporte'),
    { ...sinNegocio, correoContacto: 'x@ejemplo.test', telefonoContacto: '+593990000000' }));
  await entorno.withSecurityRulesDisabled(async c => setDoc(doc(c.firestore(), 'Soporte/rw1'), { ...intento, creadoEn: ahora, actualizadoEn: ahora }));
  const admin = db('super', { admin: true });
  await assertSucceeds(updateDoc(doc(admin, 'Soporte/rw1'), { estado: 'respondido', respuesta: 'Te enviamos tu codigo.', respondidoEn: serverTimestamp() }));
  // El dueño ve su solicitud en el historial de la app.
  await assertSucceeds(getDoc(doc(db('a'), 'Soporte/rw1')));
});

// v2.30 (DERCAS 23 y 24.3): App Web de clientes con acceso pagado.
const web = uid => db(uid, { canal: 'web' });
const accesoWeb = (valor, por = 'admin') =>
  ({ accesoWeb: valor, accesoWebActualizadoEn: serverTimestamp(), accesoWebActualizadoPor: por });

test('v2.30: una sesión web sin accesoWeb no lee ni escribe nada; la app móvil sigue igual', async () => {
  const refNegocio = 'Negocios/a';
  // Ausente, false: bloqueado. Solo `true` abre.
  for (const valor of [undefined, false]) {
    if (valor !== undefined) {
      await entorno.withSecurityRulesDisabled(async c => updateDoc(doc(c.firestore(), refNegocio), { accesoWeb: valor }));
    }
    await assertFails(getDoc(doc(web('a'), refNegocio)));
    await assertFails(updateDoc(doc(web('a'), refNegocio), { ultimoAcceso: serverTimestamp() }));
    for (const ruta of rutas) {
      await assertFails(getDoc(doc(web('a'), `${refNegocio}/${ruta}`)));
      await assertFails(setDoc(doc(web('a'), `${refNegocio}/${ruta}`), datos(ruta, 'a')));
      await assertFails(deleteDoc(doc(web('a'), `${refNegocio}/${ruta}`)));
      await assertSucceeds(getDoc(doc(db('a'), `${refNegocio}/${ruta}`)));
    }
    await assertFails(getDocs(collection(web('a'), `${refNegocio}/Clientes`)));
    await assertFails(getDoc(doc(web('a'), 'Soporte/a')));
    await assertFails(addDoc(collection(web('a'), 'Soporte'), soporte('a')));
    await assertSucceeds(updateDoc(doc(db('a'), refNegocio), { ultimoAcceso: serverTimestamp() }));
  }
});

test('v2.30: con accesoWeb la sesión web usa sus datos, nunca los de otro; al quitarlo se corta', async () => {
  const admin = db('admin', { admin: true });
  await assertSucceeds(updateDoc(doc(admin, 'Negocios/a'), accesoWeb(true)));
  await assertSucceeds(getDoc(doc(web('a'), 'Negocios/a')));
  await assertSucceeds(updateDoc(doc(web('a'), 'Negocios/a'), { nombre: 'Desde la web', actualizadoEn: serverTimestamp() }));
  for (const ruta of rutas) {
    await assertSucceeds(getDoc(doc(web('a'), `Negocios/a/${ruta}`)));
    await assertFails(getDoc(doc(web('a'), `Negocios/b/${ruta}`)));
  }
  await assertSucceeds(getDocs(collection(web('a'), 'Negocios/a/Clientes')));
  await assertSucceeds(updateDoc(doc(web('a'), 'Negocios/a/Clientes/c'), { notas: 'Desde la web' }));
  await assertSucceeds(addDoc(collection(web('a'), 'Soporte'), soporte('a')));
  await assertFails(getDoc(doc(web('b'), 'Negocios/b')));

  await assertSucceeds(updateDoc(doc(admin, 'Negocios/a'), accesoWeb(false)));
  await assertFails(getDoc(doc(web('a'), 'Negocios/a')));
  await assertFails(getDoc(doc(web('a'), 'Negocios/a/Clientes/c')));
  await assertSucceeds(getDoc(doc(db('a'), 'Negocios/a/Clientes/c')));
});

test('v2.30: suspendido bloquea la web aunque tenga accesoWeb', async () => {
  const admin = db('admin', { admin: true });
  await assertSucceeds(updateDoc(doc(admin, 'Negocios/a'), accesoWeb(true)));
  await assertSucceeds(updateDoc(doc(admin, 'Negocios/a'), auditoria('suspendido')));
  await assertFails(getDoc(doc(web('a'), 'Negocios/a')));
  for (const ruta of rutas) await assertFails(getDoc(doc(web('a'), `Negocios/a/${ruta}`)));
  await assertSucceeds(updateDoc(doc(admin, 'Negocios/a'), auditoria('activo')));
  await assertSucceeds(getDoc(doc(web('a'), 'Negocios/a')));
});

test('v2.30: solo el superadmin cambia accesoWeb, con auditoría y separado del estado', async () => {
  const ref = doc(db('admin', { admin: true }), 'Negocios/a');
  await assertFails(updateDoc(ref, { accesoWeb: true }));
  await assertFails(updateDoc(ref, accesoWeb('true')));
  await assertFails(updateDoc(ref, accesoWeb(true, 'otro-admin')));
  await assertFails(updateDoc(ref, { ...accesoWeb(true), accesoWebActualizadoEn: Timestamp.now() }));
  await assertFails(updateDoc(ref, { ...accesoWeb(true), nombre: 'Prohibido' }));
  await assertFails(updateDoc(ref, { ...accesoWeb(true), ...auditoria('suspendido') }));
  await assertSucceeds(updateDoc(ref, accesoWeb(true)));

  // El dueño no se lo concede, no lo cambia ni lo borra, desde la app ni la web.
  for (const uid of ['a', 'b']) {
    for (const fs of [db(uid), web(uid)]) {
      const propio = doc(fs, `Negocios/${uid}`);
      await assertFails(updateDoc(propio, { accesoWeb: uid !== 'a' }));
      await assertFails(updateDoc(propio, accesoWeb(true, uid)));
      if (uid === 'a') await assertFails(updateDoc(propio, { accesoWeb: deleteField(),
        accesoWebActualizadoEn: deleteField(), accesoWebActualizadoPor: deleteField() }));
    }
  }
  // La app móvil ya instalada sigue guardando el perfil con el campo presente.
  await assertSucceeds(setDoc(doc(db('a'), 'Negocios/a'), { ultimoAcceso: serverTimestamp() }, { merge: true }));
  await assertSucceeds(updateDoc(doc(db('a'), 'Negocios/a'), { nombre: 'Desde el teléfono', actualizadoEn: serverTimestamp() }));
});

test('v2.30: no se crean cuentas desde la web ni con accesoWeb incluido', async () => {
  await assertFails(setDoc(doc(web('nuevo'), 'Negocios/nuevo'), negocioNuevo()));
  await assertFails(setDoc(doc(db('nuevo'), 'Negocios/nuevo'), { ...negocioNuevo(), accesoWeb: true }));
  await assertFails(setDoc(doc(db('nuevo'), 'Negocios/nuevo'), { ...negocioNuevo(), accesoWeb: false }));
  await assertSucceeds(setDoc(doc(db('nuevo'), 'Negocios/nuevo'), negocioNuevo()));
});

// v2.31 (DERCAS 22.1): Portafolio y Maqueta sincronizados entre teléfono y web.
const sellos = { creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp() };
const recorte = (uid = 'a', inv = 'i') => ({ tipo: 'recorte', inventarioId: inv, proporcion: 1.5,
  fotoPath: `negocios/${uid}/maqueta/recorte_${inv}.png`, ...sellos });
const pieza = (uid = 'a', id = 'p1') => ({ tipo: 'pieza', nombre: 'Arco de globos', precioCentavos: 2500,
  categoria: 'Decoracion', proporcion: 0.8, fotoPath: `negocios/${uid}/maqueta/${id}.png`, ...sellos });
const plantilla = () => ({ tipo: 'plantilla', nombre: 'Boda clasica', presupuestoCentavos: 50000, envioCentavos: 1500,
  colocaciones: [{ id: 'i', x: 0.5, y: 0.5, escala: 1, rotacion: 0 }], ...sellos });
const conAccesoWeb = valor => entorno.withSecurityRulesDisabled(c => updateDoc(doc(c.firestore(), 'Negocios/a'), { accesoWeb: valor }));

test('v2.31 portafolio: orden, fechaClave, título y ruta exacta de la foto', async () => {
  const fs = db('a');
  const base = datos('Portafolio/p', 'a');
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Portafolio/p'), { ...base, orden: 999, fechaClave: '2026-12-20' }));
  for (const malo of [{ orden: -1 }, { orden: 1000 }, { orden: 1.5 }, { fechaClave: '20/12/2026' }, { titulo: '' },
    { titulo: 'x'.repeat(61) }, { categoria: 'x'.repeat(41) }, { fotoPath: 'negocios/a/portafolio/otro.jpg' },
    { fotoPath: 'https://res.cloudinary.com/x/negocios/a/portafolio/p.jpg' }, { extra: true }]) {
    await assertFails(setDoc(doc(fs, 'Negocios/a/Portafolio/p'), { ...base, ...malo }), JSON.stringify(malo));
  }
  const { orden, ...sinOrden } = base;
  await assertFails(setDoc(doc(fs, 'Negocios/a/Portafolio/p'), sinOrden));
  await assertFails(setDoc(doc(fs, 'Negocios/a/Portafolio/con.punto'), { ...base,
    fotoPath: 'negocios/a/portafolio/con.punto.jpg' }));
});

test('v2.31 maqueta: recorte, pieza y plantilla válidos; dueño lee, edita y borra', async () => {
  const fs = db('a');
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Maqueta/recorte_i'), recorte()));
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Maqueta/p1'), pieza()));
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Maqueta/p2'), { ...pieza('a', 'p2'), tope: 9999 }));
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Maqueta/p3'), { ...pieza('a', 'p3'), inventarioId: 'i' }));
  await assertSucceeds(setDoc(doc(fs, 'Negocios/a/Maqueta/t1'), plantilla()));
  await assertSucceeds(getDocs(collection(fs, 'Negocios/a/Maqueta')));
  // Editar conserva creadoEn y renueva actualizadoEn con la hora del servidor.
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a/Maqueta/p1'), { nombre: 'Arco nuevo', actualizadoEn: serverTimestamp() }));
  await assertFails(updateDoc(doc(fs, 'Negocios/a/Maqueta/p1'), { nombre: 'Sin sello' }));
  await assertFails(updateDoc(doc(fs, 'Negocios/a/Maqueta/p1'), { creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp() }));
  await assertSucceeds(deleteDoc(doc(fs, 'Negocios/a/Maqueta/t1')));
});

test('v2.31 maqueta: tipos, límites, rutas y reloj del cliente rechazados', async () => {
  const fs = db('a');
  const malos = [
    ['recorte_i', { ...recorte(), proporcion: 0.01 }], ['recorte_i', { ...recorte(), proporcion: 21 }],
    ['recorte_x', recorte()], ['recorte_i', { ...recorte(), fotoPath: 'negocios/b/maqueta/recorte_i.png' }],
    ['recorte_i', { ...recorte(), fotoPath: 'negocios/a/maqueta/recorte_i.jpg' }],
    ['p1', { ...pieza(), precioCentavos: 0 }], ['p1', { ...pieza(), precioCentavos: 100000001 }],
    ['p1', { ...pieza(), precioCentavos: 25.5 }], ['p1', { ...pieza(), nombre: '' }],
    ['p1', { ...pieza(), nombre: 'x'.repeat(61) }], ['p1', { ...pieza(), tope: 0 }], ['p1', { ...pieza(), tope: 10000 }],
    ['p1', { ...pieza(), inventarioId: 'i', tope: 5 }], ['p1', { ...pieza(), fotoPath: 'negocios/a/maqueta/p9.png' }],
    ['t1', { ...plantilla(), nombre: 'x'.repeat(41) }], ['t1', { ...plantilla(), envioCentavos: -1 }],
    ['t1', { ...plantilla(), colocaciones: Array.from({ length: 201 }, () => ({ id: 'i', x: 0, y: 0 })) }],
    // La foto del espacio del cliente no tiene campo (DERCAS 18).
    ['t1', { ...plantilla(), fondo: 'negocios/a/maqueta/fondo.jpg' }],
    ['f1', { tipo: 'fondo', fotoPath: 'negocios/a/maqueta/f1.jpg', ...sellos }],
    ['p1', { ...pieza(), creadoEn: ahora, actualizadoEn: ahora }],
    ['con.punto', { ...pieza('a', 'con.punto') }],
  ];
  for (const [id, d] of malos) await assertFails(setDoc(doc(fs, `Negocios/a/Maqueta/${id}`), d), id);
});

test('v2.31 maqueta: aislamiento, suspensión, superadmin y sesión web sin acceso', async () => {
  await assertSucceeds(setDoc(doc(db('a'), 'Negocios/a/Maqueta/p1'), pieza()));
  await assertFails(getDoc(doc(db('b'), 'Negocios/a/Maqueta/p1')));
  await assertFails(setDoc(doc(db('b'), 'Negocios/a/Maqueta/p2'), pieza('a', 'p2')));
  await assertFails(deleteDoc(doc(db('b'), 'Negocios/a/Maqueta/p1')));
  await assertFails(getDoc(doc(db('admin', { admin: true }), 'Negocios/a/Maqueta/p1')));
  await assertFails(setDoc(doc(db('suspendido'), 'Negocios/suspendido/Maqueta/p1'), pieza('suspendido')));
  await assertFails(getDocs(collectionGroup(db('a'), 'Maqueta')));
  // Sesión web: solo con el acceso pagado activo.
  await assertFails(getDoc(doc(web('a'), 'Negocios/a/Maqueta/p1')));
  await assertFails(setDoc(doc(web('a'), 'Negocios/a/Portafolio/p'), datos('Portafolio/p', 'a')));
  await conAccesoWeb(true);
  await assertSucceeds(getDoc(doc(web('a'), 'Negocios/a/Maqueta/p1')));
  await assertSucceeds(setDoc(doc(web('a'), 'Negocios/a/Maqueta/t1'), plantilla()));
  await assertSucceeds(setDoc(doc(web('a'), 'Negocios/a/Portafolio/p'), datos('Portafolio/p', 'a')));
  await conAccesoWeb(false);
  await assertFails(getDoc(doc(web('a'), 'Negocios/a/Maqueta/t1')));
});

// v2.35 (DERCAS 11 y 22.1): gastos anulados inmutables y corrección enlazada.
const anular = (motivo = 'Monto mal escrito', extra = {}) => ({ anulado: true, anuladoEn: serverTimestamp(),
  motivoAnulacion: motivo, actualizadoEn: serverTimestamp(), ...extra });
const corregido = (original, extra = {}) => ({ ...gasto(), montoCentavos: 700, corrigeA: original,
  creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp(), ...extra });
async function eventoCon(id, estado) {
  await entorno.withSecurityRulesDisabled(async contexto => {
    const fs = contexto.firestore();
    await setDoc(doc(fs, `Negocios/a/Eventos/${id}`), { ...evento(), estado });
    await setDoc(doc(fs, `Negocios/a/Eventos/${id}/Gastos/g`), gasto());
  });
}
async function corregir(fs, ev, original, nuevo, extraNuevo = {}) {
  const lote = writeBatch(fs);
  lote.update(doc(fs, `Negocios/a/Eventos/${ev}/Gastos/${original}`), anular('Monto corregido', { reemplazadoPor: nuevo }));
  lote.set(doc(fs, `Negocios/a/Eventos/${ev}/Gastos/${nuevo}`), corregido(original, extraNuevo));
  return lote.commit();
}

test('v2.35 gastos: se anulan con motivo y quedan inmutables', async () => {
  const fs = db('a');
  const g = doc(fs, 'Negocios/a/Eventos/e/Gastos/g');
  // Un update ya no cambia el monto: la anulación es el único cambio posible.
  await assertFails(updateDoc(g, { montoCentavos: 600, actualizadoEn: serverTimestamp() }));
  await assertFails(updateDoc(g, { concepto: 'Otro concepto' }));
  // Reintento de red del alta: mismos datos, marcas del servidor nuevas.
  await assertSucceeds(setDoc(g, { ...gasto(), creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp() }));
  await assertFails(updateDoc(g, anular('')));
  await assertFails(updateDoc(g, anular('x'.repeat(121))));
  await assertFails(updateDoc(g, anular('Motivo', { anuladoEn: Timestamp.now() })));
  await assertFails(updateDoc(g, anular('Motivo', { montoCentavos: 1 })));
  await assertSucceeds(updateDoc(g, anular()));
  // Anulado: no se edita, no se desanula y no se borra.
  await assertFails(updateDoc(g, { motivoAnulacion: 'Otro motivo', actualizadoEn: serverTimestamp() }));
  await assertFails(updateDoc(g, { anulado: false, actualizadoEn: serverTimestamp() }));
  await assertFails(updateDoc(g, { anulado: deleteField(), anuladoEn: deleteField(), motivoAnulacion: deleteField() }));
  await assertFails(updateDoc(g, anular('Otra vez')));
  await assertFails(deleteDoc(g));
  await assertFails(setDoc(g, { ...gasto(), creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp() }));
  // Ningún gasto nace anulado.
  await assertFails(setDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/nace'), { ...gasto(), anulado: true,
    anuladoEn: serverTimestamp(), motivoAnulacion: 'Motivo' }));
});

test('v2.35 gastos: la corrección solo entra en un lote que anula al original', async () => {
  const fs = db('a');
  await assertSucceeds(corregir(fs, 'e', 'g', 'g2'));
  const original = (await getDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/g'))).data();
  assert.equal(original.reemplazadoPor, 'g2');
  assert.equal(original.montoCentavos, 500); // el original se conserva tal cual
  // El gasto corregido no se borra; si estaba mal, se anula y se corrige otra vez.
  await assertFails(deleteDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/g2')));
  await assertSucceeds(corregir(fs, 'e', 'g2', 'g3'));
  // Un original ya anulado no admite otra corrección.
  await assertFails(corregir(fs, 'e', 'g', 'g4'));
});

test('v2.35 gastos: enlaces incompletos o inventados se rechazan', async () => {
  const fs = db('a');
  await entorno.withSecurityRulesDisabled(async contexto =>
    setDoc(doc(contexto.firestore(), 'Negocios/a/Eventos/e/Gastos/otro'), gasto()));
  // Corrección suelta, sin anular el original.
  await assertFails(setDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/suelto'), corregido('g')));
  // Original inexistente (por ejemplo, de otro evento) o que apunta a sí mismo.
  await assertFails(setDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/x'), corregido('noexiste')));
  await assertFails(corregir(fs, 'e', 'g', 'g', {}));
  // Anulación que promete un reemplazo que no se crea, o que ya existía.
  await assertFails(updateDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/g'), anular('Motivo', { reemplazadoPor: 'fantasma' })));
  await assertFails(updateDoc(doc(fs, 'Negocios/a/Eventos/e/Gastos/g'), anular('Motivo', { reemplazadoPor: 'otro' })));
  // Reemplazo que apunta a otro original.
  const lote = writeBatch(fs);
  lote.update(doc(fs, 'Negocios/a/Eventos/e/Gastos/g'), anular('Motivo', { reemplazadoPor: 'g2' }));
  lote.set(doc(fs, 'Negocios/a/Eventos/e/Gastos/g2'), corregido('otro'));
  await assertFails(lote.commit());
});

test('v2.35 gastos: en Finalizado solo anulación y corrección; en Cancelado, nada', async () => {
  const fs = db('a');
  await eventoCon('fin', 'finalizado');
  await eventoCon('can', 'cancelado');
  await assertFails(setDoc(doc(fs, 'Negocios/a/Eventos/fin/Gastos/nuevo'), gasto()));
  await assertFails(deleteDoc(doc(fs, 'Negocios/a/Eventos/fin/Gastos/g')));
  await assertSucceeds(corregir(fs, 'fin', 'g', 'g2'));
  await assertSucceeds(updateDoc(doc(fs, 'Negocios/a/Eventos/fin/Gastos/g2'), anular()));
  await assertFails(updateDoc(doc(fs, 'Negocios/a/Eventos/can/Gastos/g'), anular()));
  await assertFails(corregir(fs, 'can', 'g', 'g2'));
  await assertFails(deleteDoc(doc(fs, 'Negocios/a/Eventos/can/Gastos/g')));
});

test('v2.35 gastos: transición, aislamiento, suspensión y superadmin', async () => {
  // Transición: un gasto vigente y normal de un evento abierto aún se borra (APK anterior).
  await assertSucceeds(deleteDoc(doc(db('a'), 'Negocios/a/Eventos/e/Gastos/g')));
  await entorno.withSecurityRulesDisabled(async contexto =>
    setDoc(doc(contexto.firestore(), 'Negocios/a/Eventos/e/Gastos/g'), gasto()));
  await assertFails(updateDoc(doc(db('b'), 'Negocios/a/Eventos/e/Gastos/g'), anular()));
  await assertFails(corregir(db('b'), 'e', 'g', 'g2'));
  await assertFails(updateDoc(doc(db('admin', { admin: true }), 'Negocios/a/Eventos/e/Gastos/g'), anular()));
  await assertFails(updateDoc(doc(db('suspendido'), 'Negocios/suspendido/Eventos/e/Gastos/g'), anular()));
  await assertFails(updateDoc(doc(web('a'), 'Negocios/a/Eventos/e/Gastos/g'), anular()));
});
