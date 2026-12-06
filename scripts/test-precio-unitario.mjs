// Precio unitario con todos sus decimales (supabase/migrations/20261206180000_precio_unitario_decimales.sql) encima
// del núcleo y Facturas, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: la migración se aplica (también con el trigger de avisos que nombra la columna); el precio guarda 4 decimales;
// un precio impreso redondeado (0,13 por 0,1338) ya no da «descuadre_linea» y uno de verdad sí; los avisos guardados
// se recalculan; el trigger de avisos sigue funcionando; y la vuelta atrás.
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
const MIGRACION = await leer("supabase/migrations/20261206180000_precio_unitario_decimales.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261206180000_precio_unitario_decimales_ROLLBACK.sql");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent, fuzzystrmatch } });
const filas = async (sql, params) => (await db.query(sql, params)).rows;
await db.exec(BASE);
await db.exec(adaptar(NUCLEO));
await db.exec(adaptar(FACTURAS));

const codigos = async (id) =>
  (await filas(`select coalesce(alertas_validacion, '[]'::jsonb) a from public.facturas where id = $1`, [id]))[0].a.map((x) => x.codigo);

// Antes de la migración: la columna corta a 2 decimales y salta el falso aviso.
await db.exec(`
  insert into public.facturas (id, proveedor, numero_documento, fecha, subtotal, iva, total) values
    (1, 'HERRAJES ELCHE, SL', '202605271', '2026-11-30', 2.68, 0.56, 3.24),
    (2, 'OTRO', 'X-1', '2026-11-30', 100, 21, 121);
  insert into public.productos_factura (factura_id, nombre, cantidad, precio_unitario, total) values
    (1, 'CONTERA CUADRADA 20X20 BLANCO', 20, 0.1338, 2.68),
    (2, 'DESCUADRE DE VERDAD', 10, 5, 100);
`);
ok((await filas(`select precio_unitario from public.productos_factura where factura_id = 1`))[0].precio_unitario == 0.13, "antes se cortaba a 0,13");
ok((await codigos(1)).includes("descuadre_linea"), "antes salía el falso «Línea mal»");

await db.exec(adaptar(MIGRACION));
ok(!(await codigos(1)).includes("descuadre_linea"), "tras la migración, el aviso de la factura guardada desaparece");
ok((await codigos(2)).includes("descuadre_linea"), "un descuadre de verdad (5 × 10 = 50 frente a 100) sigue avisando");

await db.exec(`update public.productos_factura set precio_unitario = 0.1338 where factura_id = 1`);
ok(Number((await filas(`select precio_unitario from public.productos_factura where factura_id = 1`))[0].precio_unitario) === 0.1338,
  "el precio se guarda con 4 decimales");
ok(!(await codigos(1)).includes("descuadre_linea"), "con el precio exacto tampoco avisa");

await db.exec(`update public.productos_factura set precio_unitario = 0.05 where factura_id = 1`);
ok((await codigos(1)).includes("descuadre_linea"), "el trigger de avisos sigue funcionando al cambiar el precio (0,05 × 20 = 1 frente a 2,68)");

await db.exec(adaptar(ROLLBACK));
await db.exec(`update public.productos_factura set precio_unitario = 0.13 where factura_id = 1`);
ok((await codigos(1)).includes("descuadre_linea"), "la vuelta atrás devuelve la comprobación anterior");

console.log(`✔ precio unitario con decimales: ${comprobaciones} comprobaciones`);
await db.close();
