// Chat de facturas «inteligente» (supabase/migrations/20261204200000_chat_facturas_inteligente.sql) y su vuelta atrás,
// encima del núcleo y Facturas, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; búsqueda tolerante de productos (erratas, plurales, sinónimos, medidas con o sin
// espacios, cifras sueltas que no valen dentro de otra cifra, palabras de relleno, regex); proveedores aproximados
// (sin S.L., con erratas, empate «hierros»); totales con fila TOTAL por proveedor, mes y producto; facturas enteras por
// número, importe, estado y producto (también sin líneas); compatibilidad de chat_buscar_facturas; permisos (solo
// service_role); que los índices existen; y la vuelta atrás y su reaplicación.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { fuzzystrmatch } from "@electric-sql/pglite/contrib/fuzzystrmatch";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const FACTURAS = await leer("supabase/migrations/20261121100000_facturas.sql");
const MIGRACION = await leer("supabase/migrations/20261204200000_chat_facturas_inteligente.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261204200000_chat_facturas_inteligente_ROLLBACK.sql");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent, fuzzystrmatch } });
const q = (sql, params) => db.query(sql, params);
const filas = async (sql, params) => (await q(sql, params)).rows;
await db.exec(BASE);
await db.exec(adaptar(NUCLEO));
await db.exec(adaptar(FACTURAS));

// ─── Datos: proveedores, facturas y líneas parecidas a las reales ──────────────────────────────────────────────
await db.exec(`
  insert into public.proveedores (id, nombre, cif) values
    (1, 'HIERROS JÁTIVA, S.L.', 'B11111111'), (2, 'HIERROS GRANJA SL', 'B22222222'),
    (3, 'Aramar - Suministros Para el Vidrio S.L.', 'B33333333'), (4, 'F.SOLA CRISTALERÍA E SOLA, S.L.', 'B44444444'),
    (5, 'Herrajes Elche, S.L.', 'B55555555'), (6, 'BP Oil España, S.A. Unipersonal', 'A66666666');
  insert into public.facturas (id, proveedor, proveedor_id, numero_documento, fecha, subtotal, iva, total, verificada, alertas_validacion) values
    (1, 'HIERROS JÁTIVA, S.L.', 1, 'FV-2026/0412', '2026-11-10', 100, 21, 121, true, null),
    (2, 'HIERROS JÁTIVA, S.L.', 1, 'FV-2026/0388', '2026-10-05', 200, 42, 242, false, '[{"tipo":"total"}]'),
    (3, 'HIERROS GRANJA SL', 2, 'A-77', '2026-11-20', 50, 10.5, 60.5, false, null),
    (4, 'Aramar - Suministros Para el Vidrio S.L.', 3, '26/1001', '2026-11-28', 300, 63, 363, true, null),
    (5, 'F.SOLA CRISTALERÍA E SOLA, S.L.', 4, 'FS 9001', '2026-09-30', 1000, 210, 1210, true, null),
    (6, 'BP Oil España, S.A. Unipersonal', 6, 'BP-1', '2025-12-31', 80, 16.8, 96.8, true, null),
    (7, 'Herrajes Elche, S.L.', 5, 'HE-5', '2026-11-02', 40, 8.4, 48.4, true, null);
  insert into public.productos_factura (factura_id, nombre, cantidad, unidad, precio_unitario, total, orden) values
    (1, 'TORNILLO P/BROCA CAB. EXTRAPLANA DIN 4.2X14 NEGRO', 100, 'ud', 0.03, 3, 1),
    (1, 'TUBO CUADRADO 80 X 3 GALVANIZADO', 6, 'ml', 9.20, 55.2, 2),
    (2, 'TUBO CUADRADO 80 X 3 GALVANIZADO', 12, 'ml', 9.50, 114, 1),
    (3, 'Pletina 30x3 mm', 10, 'ml', 2, 20, 1),
    (4, 'Silicona N-25 RAL 8014', 10, 'ud', 4.40, 44, 1),
    (4, 'Silicona N-16 negra', 10, 'ud', 4.10, 41, 2),
    (4, 'Pinza mampara vidrio-pared cromo', 4, 'ud', 12.5, 50, 3),
    (5, 'Hoja laminar 4+4 Incoloro', 10, 'm2', 18.96, 189.6, 1),
    (5, 'FSConfort 6/14 bajo emisivo y control solar 4 mm', 5, 'm2', 48.20, 241, 2),
    (5, 'Float 8 mm templado 2T', 3, 'm2', 30, 90, 3),
    (5, 'Float 18 mm', 1, 'm2', 80, 80, 4),
    (6, 'Diesel', 50, 'l', 1.22, 61, 1),
    (6, 'Ultim GOA', 10, 'l', 1.49, 14.9, 2);
`);
// La factura 7 (Herrajes Elche) no tiene líneas: debe salir en las búsquedas de facturas enteras.

async function aplicar() {
  await db.exec("reset role");
  await db.exec(adaptar(MIGRACION));
}
const comoFuncion = async () => { await db.exec("reset role"); await db.exec("set role service_role"); };
const comoUsuario = async () => { await db.exec("reset role"); await db.exec("set role authenticated"); };

// ─── 1. Se aplica (y dos veces) ────────────────────────────────────────────────────────────────────────────────
await aplicar();
await aplicar();
const indices = (await filas(`select indexname from pg_indexes where schemaname = 'public' and indexname = any($1)`, [[
  "productos_factura_nombre_trgm_idx", "productos_factura_compacto_trgm_idx", "facturas_numero_compacto_trgm_idx",
  "facturas_proveedor_fecha_idx", "facturas_total_idx", "proveedores_nombre_chat_trgm_idx",
]])).length;
igual(indices, 6, "los seis índices existen");

await comoFuncion();
const productos = async (texto, extra = {}) =>
  (await filas(`select producto, proveedor, coincidencia from public.chat_buscar_lineas(p_texto => $1, p_patron => $2, p_proveedor => $3, p_orden => $4)`,
    [texto, extra.patron ?? null, extra.proveedor ?? null, extra.orden ?? "relevancia"])).map((r) => r.producto);

// ─── 2. Normalización ──────────────────────────────────────────────────────────────────────────────────────────
igual((await filas("select public.chat_nombre_proveedor('HIERROS JÁTIVA, S.L.') n"))[0].n, "hierros jativa", "sin forma jurídica");
igual((await filas("select public.chat_nombre_proveedor('ACEROS Y PERFILES ELCHE S.COOP.V.') n"))[0].n, "aceros y perfiles elche", "sin S.COOP.V.");
igual((await filas("select public.chat_compacto('TUBO 80 X 3') n"))[0].n, "tubo80x3", "compacto");
igual((await filas("select public.chat_palabras('¿Cuál es el precio del vidrio laminado de 4+4?') p"))[0].p.sort(), ["4+4", "cual", "laminado", "vidrio"].sort(), "palabras útiles");

// ─── 3. Productos tolerantes ───────────────────────────────────────────────────────────────────────────────────
ok((await productos("tornillos")).some((p) => p.startsWith("TORNILLO")), "plural «tornillos»");
igual((await productos("sikicona")).length, 2, "errata «sikicona» encuentra las dos siliconas");
ok((await productos("pinzas para maparas"))[0].startsWith("Pinza mampara"), "errata y plural «pinzas para maparas»");
igual((await productos("gasoil")).sort(), ["Diesel", "Ultim GOA"], "sinónimo gasoil = diésel = GOA");
ok((await productos("vidrio laminado 4+4")).includes("Hoja laminar 4+4 Incoloro"), "laminado = laminar y vidrio sobra");
ok((await productos("cámara")).some((p) => p.startsWith("FSConfort")), "cámara = FSConfort");
igual(await productos("tubo cuadrado 80x3"), ["TUBO CUADRADO 80 X 3 GALVANIZADO", "TUBO CUADRADO 80 X 3 GALVANIZADO"], "80x3 = 80 X 3");
igual(await productos("templado 8"), ["Float 8 mm templado 2T"], "el 8 no vale dentro del 18");
ok((await productos("silicona negra"))[0] === "Silicona N-16 negra", "lo que más coincide primero");
igual(await productos(null, { patron: "^silicona n-(16|25)" }), ["Silicona N-25 RAL 8014", "Silicona N-16 negra"], "patrón regex");
igual((await productos("precio")).length, 13, "solo palabras de relleno = sin filtro de producto");
{ // «pinza de ducha negra»: ninguna línea tiene 2 de 3; con la mitad, la pinza (y lo que lleva «negra») con su «1/3».
  const r = await filas("select producto, coincidencia from public.chat_buscar_lineas('pinza de mampara dorada')");
  ok(r.length > 0 && r[0].coincidencia === "2/3", "lo que más encaja primero");
  const parcial = await filas("select producto, coincidencia from public.chat_buscar_lineas('bisagra mampara')");
  ok(parcial.some((x) => x.producto.startsWith("Pinza mampara") && x.coincidencia === "1/2"), "si nada encaja entero, las que encajan a medias, marcadas");
}
igual((await filas("select producto from public.chat_buscar_lineas(p_texto => 'tubo cuadrado 80x3', p_proveedor => 'hierros', p_orden => 'reciente')")).map((r) => r.producto)[0],
  "TUBO CUADRADO 80 X 3 GALVANIZADO", "con orden «reciente», antes las que encajan del todo");
await falla(q("select * from public.chat_buscar_lineas(p_patron => '(')"), /regular expression|invalid/i, "un regex roto da error (la función lo convierte en mensaje)");

// ─── 4. Proveedores aproximados ────────────────────────────────────────────────────────────────────────────────
const prov = async (t) => (await filas("select nombre from public.chat_proveedores_coinciden($1) order by nombre", [t])).map((r) => r.nombre);
igual(await prov("Hierros Jativa SL"), ["HIERROS JÁTIVA, S.L."], "con S.L. y sin acento, solo Játiva");
igual(await prov("hierros"), ["HIERROS GRANJA SL", "HIERROS JÁTIVA, S.L."], "«hierros» empata: los dos");
igual(await prov("aramr"), ["Aramar - Suministros Para el Vidrio S.L."], "errata «aramr»");
igual(await prov("F Sola"), ["F.SOLA CRISTALERÍA E SOLA, S.L."], "«F Sola» = F.SOLA");
igual(await prov("herrajes elx"), ["Herrajes Elche, S.L."], "«herrajes elx»");
igual(await prov("zzzz"), [], "nada si no se parece");
igual((await productos("tubo", { proveedor: "jativa" })).length, 2, "líneas filtradas por proveedor aproximado");

// ─── 5. Facturas enteras ───────────────────────────────────────────────────────────────────────────────────────
const docs = async (a) => (await filas(`select numero from public.chat_buscar_documentos(p_proveedor => $1, p_numero => $2, p_importe_min => $3,
   p_estado => $4, p_producto => $5, p_orden => $6)`, [a.proveedor ?? null, a.numero ?? null, a.min ?? null, a.estado ?? null, a.producto ?? null, a.orden ?? "reciente"])).map((r) => r.numero);
igual(await docs({ numero: "412" }), ["FV-2026/0412"], "por parte del número");
igual(await docs({ numero: "fv 2026 0388" }), ["FV-2026/0388"], "número sin guiones ni barras");
igual(await docs({ min: 300, orden: "importe_alto" }), ["FS 9001", "26/1001"], "por importe, de mayor a menor");
{ // Las alertas las calcula el disparador de facturas (aquí, por descuadres de los datos de prueba): solo HE-5 no tiene.
  const conAlertas = await docs({ estado: "con_alertas" });
  ok(conAlertas.length === 6 && !conAlertas.includes("HE-5"), "con alertas");
  igual(await docs({ estado: "sin_verificar", orden: "antiguo" }), ["FV-2026/0388", "A-77"], "sin verificar");
}
igual(await docs({ proveedor: "herrajes elche" }), ["HE-5"], "también facturas sin líneas");
igual(await docs({ producto: "gasoleo" }), ["BP-1"], "facturas que llevan un producto");

// ─── 6. Resúmenes ──────────────────────────────────────────────────────────────────────────────────────────────
const total = (await filas("select * from public.chat_resumen_facturas()"))[0];
igual([total.grupo, total.facturas, Number(total.total)], ["TOTAL", 7, 2141.7], "total de todas las facturas");
const porProv = await filas("select grupo, facturas, total::float t from public.chat_resumen_facturas(p_agrupar => 'proveedor', p_desde => '2026-01-01')");
igual(porProv[0].grupo, "TOTAL", "la fila TOTAL va primero");
igual(porProv[1].grupo, "F.SOLA CRISTALERÍA E SOLA, S.L.", "luego el de más gasto");
ok(!porProv.some((r) => r.grupo.startsWith("BP")), "fechas: BP es de 2025");
const hierros = await filas("select grupo, facturas, base::float b from public.chat_resumen_facturas(p_agrupar => 'mes', p_proveedor => 'hierros jativa')");
igual(hierros.map((r) => r.grupo), ["TOTAL", "2026-11", "2026-10"], "por mes, lo más reciente primero");
igual(hierros[0].b, 300, "base de Hierros Játiva");
const tubo = (await filas("select * from public.chat_resumen_facturas(p_producto => 'tubo cuadrado 80x3')"))[0];
igual([tubo.lineas, Number(tubo.cantidad), Number(tubo.precio_min), Number(tubo.precio_max), Number(tubo.ultimo_precio)], [2, 18, 9.2, 9.5, 9.2], "precios de un producto");
const porProducto = await filas("select grupo from public.chat_resumen_facturas(p_agrupar => 'producto', p_producto => 'silicona')");
igual(porProducto.length, 3, "TOTAL + dos siliconas");

// ─── 7. Proveedores con actividad ──────────────────────────────────────────────────────────────────────────────
const top = await filas("select proveedor, facturas from public.chat_buscar_proveedores(null, 3)");
igual(top[0].proveedor, "F.SOLA CRISTALERÍA E SOLA, S.L.", "sin texto, el de más gasto");
igual((await filas("select proveedor from public.chat_buscar_proveedores('granja')"))[0].proveedor, "HIERROS GRANJA SL", "por nombre");

// ─── 8. Compatibilidad ─────────────────────────────────────────────────────────────────────────────────────────
igual((await filas("select producto from public.chat_buscar_facturas('tornillos')")).length, 1, "chat_buscar_facturas usa la búsqueda nueva");

// ─── 9. Permisos ───────────────────────────────────────────────────────────────────────────────────────────────
await comoUsuario();
for (const f of ["chat_buscar_lineas('x')", "chat_buscar_documentos()", "chat_resumen_facturas()", "chat_buscar_proveedores()", "chat_proveedores_coinciden('x')", "chat_lineas_coincidentes('x')"]) {
  await falla(q(`select * from public.${f}`), /permission denied/i, `authenticated no ejecuta ${f}`);
}
// Las de normalización sí (los índices las usan al insertar).
ok((await filas("select public.chat_compacto('A b') c"))[0].c === "ab", "chat_compacto la puede usar cualquiera");

// ─── 10. Vuelta atrás y reaplicación ───────────────────────────────────────────────────────────────────────────
await db.exec("reset role");
await db.exec(ROLLBACK);
igual((await filas("select count(*)::int n from pg_proc where proname in ('chat_buscar_lineas','chat_resumen_facturas','chat_buscar_documentos','chat_compacto')"))[0].n, 0, "la vuelta atrás quita las funciones");
igual((await filas("select count(*)::int n from pg_indexes where indexname = 'productos_factura_nombre_trgm_idx'"))[0].n, 0, "y los índices");
await aplicar();
await comoFuncion();
ok((await productos("tornillos")).length === 1, "se puede volver a aplicar");

console.log(`✔ chat de facturas: ${comprobaciones} comprobaciones`);
await db.close();
