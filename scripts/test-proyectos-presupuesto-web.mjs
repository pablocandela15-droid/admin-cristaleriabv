// Web › Presupuestos › «Pasar a proyecto» (supabase/migrations/20261201300000_proyectos_presupuesto_web.sql) y su
// vuelta atrás, encima de todas las anteriores, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va
// dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica dos veces; con «Editar» en Proyectos (y solo «Ver» en Presupuestos) se crea el proyecto de una
// solicitud de la web con su presupuesto_id y se lee qué solicitudes están pasadas; una solicitud no se pasa dos
// veces; borrar la solicitud deja el proyecto sin ella; y la vuelta atrás quita la columna y se reaplica.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const MIGRACION_NOMBRE = "20261201300000_proyectos_presupuesto_web.sql";
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
// Todas las migraciones anteriores a esta (menos el núcleo), en orden.
const PREVIAS = await Promise.all(
  (await readdir("supabase/migrations"))
    .filter((f) => f.endsWith(".sql") && f > "20261118120000_nucleo_panel.sql" && f < MIGRACION_NOMBRE)
    .sort()
    .map((f) => leer(`supabase/migrations/${f}`)),
);
const MIGRACION = await leer(`supabase/migrations/${MIGRACION_NOMBRE}`);
const ROLLBACK = await leer("supabase/rollbacks/20261201300000_proyectos_presupuesto_web_ROLLBACK.sql");
const sinAuditoria = (sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const cuenta = async (sql, params) => (await uno(sql, params)).n;

const EDITA = "33333333-3333-4333-8333-333333333333";
const sesion = (id) => id.replace(/^./, "a");
const comoUsuario = async (id) => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, role: "authenticated", session_id: sesion(id) })]);
  await q("select set_config('request.headers', '{}', false)");
  await db.exec("set role authenticated");
};
const comoServidor = async () => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', '', false)");
  await q("select set_config('request.headers', '', false)");
};
async function aplicar(sql) {
  await comoServidor();
  await db.exec(adaptar(sql));
  await q("select public.instalar_auditoria_panel()");
  await db.exec(sinAuditoria(sql));
}

// ─── 1. Se aplica (y dos veces) ─────────────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of PREVIAS) await aplicar(m);
await aplicar(MIGRACION);
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'proyectos' and column_name = 'presupuesto_id'"), 1, "añade proyectos.presupuesto_id");

// ─── 2. Pasar una solicitud de la web a proyecto ────────────────────────────
await db.exec(`
  insert into auth.users (id, email) values ('${EDITA}', 'edita@example.com');
  insert into auth.sessions (id, user_id) values ('${sesion(EDITA)}', '${EDITA}');
  insert into public.user_roles (user_id, role) values ('${EDITA}', 'staff');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${EDITA}', 'proyectos', true, true), ('${EDITA}', 'presupuestos', true, false);
`);
const sol = await uno("insert into public.presupuestos (cliente_nombre, origen, estado) values ('Ana López', 'web', 'solicitud') returning id");
const sol2 = await uno("insert into public.presupuestos (cliente_nombre, origen, estado) values ('Bea', 'web', 'solicitud') returning id");

await comoUsuario(EDITA);
const cli = await uno("insert into public.clientes (nombre, telefono, origen) values ('Ana López', '650066323', 'web') returning id");
const p = await uno("insert into public.proyectos (nombre, cliente_id, estado, presupuesto_id) values ('Mampara · Ana López', $1, 'cliente', $2) returning id, numero", [cli.id, sol.id]);
igual((await uno("select presupuesto_id from public.proyectos where id = $1", [p.id])).presupuesto_id, sol.id, "el proyecto guarda su solicitud");
igual(await cuenta("select count(*)::int n from public.proyectos where presupuesto_id is not null"), 1, "y se lee qué solicitudes están pasadas");
await falla(q("insert into public.proyectos (nombre, cliente_id, presupuesto_id) values ('Otra vez', $1, $2)", [cli.id, sol.id]), /duplicate|unique/i,
  "una solicitud no se pasa dos veces");
await q("insert into public.proyectos (nombre, cliente_id) values ('Sin solicitud', $1)", [cli.id]);
await q("insert into public.proyectos (nombre, cliente_id) values ('Sin solicitud 2', $1)", [cli.id]);
await falla(q("insert into public.proyectos (nombre, cliente_id, presupuesto_id) values ('X', $1, gen_random_uuid())", [cli.id]), /foreign key|violates/,
  "la solicitud tiene que existir");
await q("insert into public.proyectos (nombre, cliente_id, presupuesto_id) values ('Bea', $1, $2)", [cli.id, sol2.id]);

await comoServidor();
await q("delete from public.presupuestos where id = $1", [sol.id]);
igual((await uno("select presupuesto_id from public.proyectos where id = $1", [p.id])).presupuesto_id, null, "borrar la solicitud deja el proyecto sin ella");

// ─── 3. Vuelta atrás y reaplicación ─────────────────────────────────────────
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'proyectos' and column_name = 'presupuesto_id'"), 0, "la vuelta atrás quita la columna");
igual(await cuenta("select count(*)::int n from public.proyectos"), 4, "y deja los proyectos");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'proyectos' and column_name = 'presupuesto_id'"), 1, "y se vuelve a aplicar");

console.log(`test-proyectos-presupuesto-web: ${comprobaciones} comprobaciones OK`);
