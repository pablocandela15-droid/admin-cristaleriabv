// Base de conocimiento del chat de facturas (supabase/migrations/20261204230000_chat_base_conocimiento.sql) encima de
// 20261204200000_chat_facturas_inteligente.sql, y su vuelta atrás, contra un Postgres en memoria (PGlite). Nunca toca
// Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; vocabulario inicial y disparador (alta, cambio de nombre, baja); sinónimos
// desde la tabla (y que añadir uno cambia la búsqueda); palabras cortas enteras («porte» no es «soporte» ni
// «portero»), comienzo de palabra («tornillo» no es «destornillador»), singular = plural; erratas solo si la palabra
// no existe; solo las líneas que coinciden con más palabras; unidades que no cuentan («5 mm» = «5mm»); apodos de
// proveedor; permisos; y la vuelta atrás (las funciones vuelven a su versión anterior) y su reaplicación.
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
const CHAT = await leer("supabase/migrations/20261204200000_chat_facturas_inteligente.sql");
const MIGRACION = await leer("supabase/migrations/20261204230000_chat_base_conocimiento.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261204230000_chat_base_conocimiento_ROLLBACK.sql");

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

await db.exec(`
  insert into public.proveedores (id, nombre, cif) values
    (1, 'HIERROS JÁTIVA, S.L.', 'B11111111'), (2, 'Aramar - Suministros Para el Vidrio S.L.', 'B33333333'),
    (3, 'IMPERI12 ASESORES, S.L.', 'B44444444'), (4, 'B2Mobility GmbH', 'X55555555'), (5, 'Herrajes Elche, S.L.', 'B66666666');
  insert into public.facturas (id, proveedor, proveedor_id, numero_documento, fecha, subtotal, iva, total) values
    (1, 'HIERROS JÁTIVA, S.L.', 1, 'H-1', '2026-11-10', 100, 21, 121),
    (2, 'Aramar - Suministros Para el Vidrio S.L.', 2, 'A-1', '2026-11-20', 300, 63, 363),
    (3, 'IMPERI12 ASESORES, S.L.', 3, 'I-1', '2026-11-30', 150, 31.5, 181.5),
    (4, 'B2Mobility GmbH', 4, 'B-1', '2026-11-15', 80, 16.8, 96.8),
    (5, 'Herrajes Elche, S.L.', 5, 'E-1', '2026-11-02', 40, 8.4, 48.4);
  insert into public.productos_factura (factura_id, nombre, cantidad, unidad, precio_unitario, total, orden) values
    (1, 'TORNILLO P/BROCA CAB. EXTRAPLANA 4.2X14', 100, 'ud', 0.03, 3, 1),
    (1, 'Destornillador profesional PH2', 1, 'ud', 6, 6, 2),
    (2, 'Portes', 1, 'ud', 15, 15, 1),
    (2, 'Soporte vidrio vertical', 4, 'ud', 7, 28, 2),
    (2, 'Goma negra N-16', 10, 'ml', 1, 10, 3),
    (2, 'Goma negra N-25', 10, 'ml', 1.2, 12, 4),
    (2, 'Masilla negra 16 cartuchos', 1, 'ud', 20, 20, 5),
    (2, 'Float 5mm incoloro', 2, 'm2', 12, 24, 6),
    (2, 'Float 6 mm incoloro', 2, 'm2', 14, 28, 7),
    (3, 'Asesoría fiscal noviembre', 1, 'ud', 150, 150, 1),
    (4, 'Diesel e+', 50, 'l', 1.3, 65, 1),
    (4, 'JGO ACC DOBLE FRENO', 1, 'ud', 15, 15, 2),
    (5, 'Cerradero inox', 2, 'ud', 3, 6, 1),
    (5, 'Cerradura TESA 2210', 1, 'ud', 34, 34, 2),
    (5, 'Mecanismo portero automático', 1, 'ud', 60, 60, 3);
`);

const aplicar = async () => { await db.exec("reset role"); await db.exec(adaptar(MIGRACION)); };
const comoFuncion = async () => { await db.exec("reset role"); await db.exec("set role service_role"); };
await db.exec(adaptar(CHAT));

// ─── 1. Se aplica (y dos veces) ────────────────────────────────────────────────────────────────────────────────
await aplicar();
await aplicar();
igual((await filas("select count(*)::int n from public.chat_vocabulario"))[0].n, 15, "vocabulario: un nombre por línea distinta");
ok((await filas("select count(*)::int n from public.chat_sinonimos_oficio"))[0].n > 50, "sinónimos sembrados");
igual((await filas("select apodo from public.chat_apodos_proveedor where proveedor_id = 3 order by apodo")).map((r) => r.apodo),
  ["asesor", "asesoria", "contable", "gestoria"], "apodos enlazados por nombre (solo los proveedores que existen)");

await comoFuncion();
const productos = async (texto) =>
  (await filas("select producto from public.chat_buscar_lineas(p_texto => $1) order by producto", [texto])).map((r) => r.producto);

// ─── 2. Precisión ──────────────────────────────────────────────────────────────────────────────────────────────
igual(await productos("portes"), ["Portes"], "«portes» no trae «soporte» ni «portero»");
igual(await productos("transporte"), ["Portes"], "transporte = portes");
igual(await productos("tornillos"), ["TORNILLO P/BROCA CAB. EXTRAPLANA 4.2X14"], "plural y sin «destornillador»");
igual(await productos("gasoil"), ["Diesel e+"], "«goa» no vale dentro de «jgo acc»");
igual(await productos("cerradero"), ["Cerradero inox"], "existe tal cual: no se busca como errata de «cerradura»");
igual(await productos("cerradeor"), ["Cerradero inox"], "errata de verdad, sí");
igual(await productos("goma negra 16"), ["Goma negra N-16"], "solo las que tienen las tres palabras");
igual(await productos("float 5 mm"), ["Float 5mm incoloro"], "«mm» no cuenta y «5» sí, con o sin espacio");
igual(await productos("goma negro 16"), ["Goma negra N-16"], "negro = negra (colores de la tabla de sinónimos)");
igual(await productos("tornilos"), ["TORNILLO P/BROCA CAB. EXTRAPLANA 4.2X14"], "errata «tornilos»");
{
  const r = await filas("select coincidencia from public.chat_buscar_lineas('goma azul')");
  ok(r.length === 2 && r.every((x) => x.coincidencia === "1/2"), "si nada encaja entero, lo mejor que haya (marcado 1/2)");
}

// ─── 3. Sinónimos editables ────────────────────────────────────────────────────────────────────────────────────
igual(await productos("sellador"), ["Masilla negra 16 cartuchos"], "sellador = masilla (de la tabla)");
await db.exec("reset role");
await db.exec("insert into public.chat_sinonimos_oficio (grupo, termino) values ('cristal', 'cristal'), ('cristal', 'float')");
await comoFuncion();
igual((await productos("cristal")).length, 2, "un sinónimo nuevo en la tabla cambia la búsqueda al momento");

// ─── 4. Apodos de proveedor ────────────────────────────────────────────────────────────────────────────────────
const prov = async (t) => (await filas("select nombre from public.chat_proveedores_coinciden($1) order by nombre", [t])).map((r) => r.nombre);
igual(await prov("la gestoria"), ["IMPERI12 ASESORES, S.L."], "«la gestoría» = Imperi12");
igual(await prov("gasolinera"), ["B2Mobility GmbH"], "«gasolinera» = B2Mobility");
igual(await prov("aramr"), ["Aramar - Suministros Para el Vidrio S.L."], "las erratas siguen funcionando");

// ─── 5. Disparador del vocabulario ─────────────────────────────────────────────────────────────────────────────
await db.exec("reset role");
await db.exec("insert into public.productos_factura (factura_id, nombre, cantidad, total) values (2, 'Portes', 1, 15), (2, 'Felpudo coco', 1, 9)");
igual((await filas("select lineas from public.chat_vocabulario where nombre_busqueda = 'portes'"))[0].lineas, 2, "alta: suma una línea");
await db.exec("update public.productos_factura set nombre = 'Felpudo coco grande' where nombre = 'Felpudo coco'");
igual((await filas("select nombre_busqueda from public.chat_vocabulario where nombre_busqueda like 'felpudo%'")).map((r) => r.nombre_busqueda),
  ["felpudo coco grande"], "cambio de nombre: sale el viejo y entra el nuevo");
await db.exec("delete from public.productos_factura where nombre = 'Felpudo coco grande'");
igual((await filas("select count(*)::int n from public.chat_vocabulario where nombre_busqueda like 'felpudo%'"))[0].n, 0, "baja: desaparece");
await comoFuncion();
igual((await productos("portes")).length, 2, "las líneas nuevas se encuentran al momento");

// ─── 6. Permisos ───────────────────────────────────────────────────────────────────────────────────────────────
await db.exec("reset role");
await db.exec("set role authenticated");
for (const t of ["chat_sinonimos_oficio", "chat_apodos_proveedor", "chat_vocabulario"]) {
  await falla(q(`select * from public.${t}`), /permission denied/i, `authenticated no lee ${t}`);
}
await falla(q("select * from public.chat_lineas_coincidentes('x')"), /permission denied/i, "ni ejecuta la búsqueda");

// ─── 7. Vuelta atrás y reaplicación ────────────────────────────────────────────────────────────────────────────
await db.exec("reset role");
await db.exec(ROLLBACK);
igual((await filas("select count(*)::int n from pg_tables where tablename in ('chat_vocabulario','chat_sinonimos_oficio','chat_apodos_proveedor')"))[0].n, 0, "la vuelta atrás quita las tablas");
igual((await filas("select count(*)::int n from pg_trigger where tgname = 'chat_vocabulario_sincronizar'"))[0].n, 0, "y el disparador");
await comoFuncion();
ok((await productos("portes")).length > 2, "y la búsqueda vuelve a la versión anterior (con «soporte»)");
await aplicar();
await comoFuncion();
igual((await productos("portes")).length, 2, "se puede volver a aplicar");

console.log(`✔ base de conocimiento del chat: ${comprobaciones} comprobaciones`);
await db.close();
