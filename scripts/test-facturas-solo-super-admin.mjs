// Facturas solo para el super admin (supabase/migrations/20261209210000_facturas_solo_super_admin.sql) y su vuelta
// atrás, encima del núcleo y de Facturas, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: aunque alguien tenga «facturas» o «facturas_subida» en user_permissions, has_section_permission,
// can_read_section, facturas_puede_subir_usuario y la RLS le dicen que no; el super admin sigue entrando; los permisos guardados
// no se borran; quien tenía Facturas de inicio pasa a «lo de siempre»; las demás secciones (Tráfico web y RRSS,
// también) siguen igual; se aplica dos veces; la vuelta atrás devuelve el comportamiento de antes.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const FACTURAS = await leer("supabase/migrations/20261121100000_facturas.sql");
const TRAFICO_RRSS = await leer("supabase/migrations/20261130110000_trafico_rrss_solo_super_admin.sql");
const MIGRACION = await leer("supabase/migrations/20261209210000_facturas_solo_super_admin.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261209210000_facturas_solo_super_admin_ROLLBACK.sql");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const cuenta = async (sql, params) => (await uno(sql, params)).n;

const SA = "11111111-1111-4111-8111-111111111111";
const EQUIPO = "22222222-2222-4222-8222-222222222222";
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
}
const permiso = async (id, seccion, modo) => {
  await comoServidor();
  return (await uno("select public.has_section_permission($1, $2, $3) p", [id, seccion, modo])).p;
};

// ─── 1. Base y datos de antes ───────────────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert on storage.objects to authenticated");
await db.exec(adaptar(NUCLEO));
await aplicar(FACTURAS);
await aplicar(TRAFICO_RRSS);

await db.exec(`
  insert into auth.users (id, email) values ('${SA}', 'sa@example.com'), ('${EQUIPO}', 'equipo@example.com');
  insert into auth.sessions (id, user_id) values ('${sesion(SA)}', '${SA}'), ('${sesion(EQUIPO)}', '${EQUIPO}');
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role, seccion_inicio) values ('${EQUIPO}', 'staff', 'facturas');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${EQUIPO}', 'facturas', true, true), ('${EQUIPO}', 'facturas_subida', true, false), ('${EQUIPO}', 'dashboard', true, false);
  insert into public.proveedores (nombre) values ('Hierros Játiva SL');
`);
ok(await permiso(EQUIPO, "facturas", "edit"), "antes: con el permiso, el equipo editaba Facturas");
await comoUsuario(EQUIPO);
igual(await cuenta("select count(*)::int n from public.proveedores"), 1, "antes: el equipo leía los proveedores de Facturas");

// ─── 2. Se aplica (dos veces) ───────────────────────────────────────────────
await aplicar(MIGRACION);
await aplicar(MIGRACION);
igual((await q("select section_key from public.user_permissions where user_id = $1 order by 1", [EQUIPO])).rows.map((r) => r.section_key),
  ["dashboard", "facturas", "facturas_subida"], "los permisos guardados no se borran");
igual((await uno("select seccion_inicio s from public.user_roles where user_id = $1", [EQUIPO])).s, null, "deja de abrir Facturas al entrar");

// ─── 3. Solo el super admin ─────────────────────────────────────────────────
for (const s of ["facturas", "facturas_subida", "trafico_web", "rrss"]) {
  for (const modo of ["view", "edit"]) {
    igual(await permiso(EQUIPO, s, modo), false, `el equipo no tiene «${modo}» en ${s}`);
    igual(await permiso(SA, s, modo), true, `el super admin sí tiene «${modo}» en ${s}`);
  }
}
igual(await permiso(EQUIPO, "dashboard", "view"), true, "las demás secciones siguen igual");

await comoUsuario(EQUIPO);
igual(await uno("select public.can_read_section('facturas') r, public.can_edit_section('facturas') e, public.facturas_puede_subir_usuario(auth.uid()) s"),
  { r: false, e: false, s: false }, "can_read_section, can_edit_section y facturas_puede_subir_usuario, también que no");
igual(await cuenta("select count(*)::int n from public.proveedores"), 0, "la RLS ya no le deja leer los proveedores");
await comoUsuario(SA);
igual(await cuenta("select count(*)::int n from public.proveedores"), 1, "el super admin sí");

// ─── 4. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK));
igual(await permiso(EQUIPO, "facturas", "edit"), true, "con la vuelta atrás, el permiso guardado vuelve a valer");
igual(await permiso(EQUIPO, "facturas_subida", "view"), true, "también la subida");
igual(await permiso(EQUIPO, "rrss", "view"), false, "y Tráfico web y RRSS siguen solo del super admin");
await aplicar(MIGRACION);
igual(await permiso(EQUIPO, "facturas", "view"), false, "se vuelve a aplicar");

console.log(`test-facturas-solo-super-admin: ${comprobaciones} comprobaciones correctas.`);
