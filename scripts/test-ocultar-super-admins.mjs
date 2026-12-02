// Los super admins solo los ven otros super admins (supabase/migrations/20261202120000_ocultar_super_admins.sql) y su
// vuelta atrás, encima del núcleo, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: quien tiene «Ver» en Usuarios lee roles y permisos de los demás pero no los de los super admins, ni ninguna
// fila de super_admins; cada uno sigue viendo lo suyo; el super admin lo ve todo; un usuario normal no puede
// editar ni borrar a un super admin; se aplica dos veces; la vuelta atrás devuelve el comportamiento de antes.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const MIGRACION = await leer("supabase/migrations/20261202120000_ocultar_super_admins.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261202120000_ocultar_super_admins_ROLLBACK.sql");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);

const SA = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const STAFF = "33333333-3333-4333-8333-333333333333";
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
const ids = async (sql) => (await q(sql)).rows.map((r) => r.user_id).sort();
const vistos = async (id) => {
  await comoUsuario(id);
  const r = {
    roles: await ids("select distinct user_id from public.user_roles"),
    permisos: await ids("select distinct user_id from public.user_permissions"),
    superAdmins: await ids("select user_id from public.super_admins"),
  };
  await comoServidor();
  return r;
};

// ─── 1. Base ────────────────────────────────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
await db.exec(`
  insert into auth.users (id, email) values ('${SA}', 'sa@example.com'), ('${ADMIN}', 'admin@example.com'), ('${STAFF}', 'staff@example.com');
  insert into auth.sessions (id, user_id) values ('${sesion(SA)}', '${SA}'), ('${sesion(ADMIN)}', '${ADMIN}'), ('${sesion(STAFF)}', '${STAFF}');
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ('${SA}', 'admin'), ('${ADMIN}', 'admin'), ('${STAFF}', 'staff');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${SA}', 'facturas', true, true), ('${ADMIN}', 'usuarios', true, false), ('${STAFF}', 'facturas', true, false);
`);
const todos = [SA, ADMIN, STAFF].sort();
igual((await vistos(ADMIN)).superAdmins, [SA], "antes: con «Ver» en Usuarios se leía la fila (y el email) del super admin");

// ─── 2. Se aplica (dos veces) ───────────────────────────────────────────────
await db.exec(adaptar(MIGRACION));
await db.exec(adaptar(MIGRACION));

igual(await vistos(ADMIN), { roles: [ADMIN, STAFF].sort(), permisos: [ADMIN, STAFF].sort(), superAdmins: [] },
  "con «Ver» en Usuarios ve a los demás pero no al super admin");
igual(await vistos(STAFF), { roles: [STAFF], permisos: [STAFF], superAdmins: [] }, "sin «Ver» en Usuarios, solo lo suyo");
igual(await vistos(SA), { roles: todos, permisos: todos, superAdmins: [SA] }, "el super admin lo ve todo");

// Editar o borrar a un super admin: la RLS no deja (0 filas tocadas).
await comoUsuario(ADMIN);
const tocadas = [
  (await q(`update public.user_roles set role = 'staff' where user_id = '${SA}'`)).affectedRows,
  (await q(`delete from public.user_permissions where user_id = '${SA}'`)).affectedRows,
  (await q(`delete from public.super_admins where user_id = '${SA}'`)).affectedRows,
];
await comoServidor();
igual(tocadas, [0, 0, 0], "un usuario normal no puede editar ni borrar al super admin");
igual((await q(`select role from public.user_roles where user_id = '${SA}'`)).rows, [{ role: "admin" }], "el super admin sigue igual");

// ─── 3. Vuelta atrás y reaplicación ─────────────────────────────────────────
await db.exec(adaptar(ROLLBACK));
igual(await vistos(ADMIN), { roles: todos, permisos: todos, superAdmins: [SA] }, "con la vuelta atrás vuelve a verlo (como antes)");
await db.exec(adaptar(MIGRACION));
igual((await vistos(ADMIN)).superAdmins, [], "se vuelve a aplicar");

console.log(`test-ocultar-super-admins: ${comprobaciones} comprobaciones correctas.`);
