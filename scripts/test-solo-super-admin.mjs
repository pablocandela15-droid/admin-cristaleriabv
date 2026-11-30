// Tráfico web y RRSS solo para el super admin (supabase/migrations/20261130110000_trafico_rrss_solo_super_admin.sql) y su
// vuelta atrás, encima del núcleo, la web editable, Tráfico web, Logs web, Newsletter y RRSS, contra un Postgres en
// memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: quita los permisos, roles, secciones de inicio e interruptores de las dos secciones (y nada más); aunque
// alguien tenga una fila en user_permissions, has_section_permission/can_read_section/can_edit_section le dicen que no
// y la RLS no le deja leer ni escribir; el super admin sigue entrando; las demás secciones no cambian; se aplica dos
// veces; la vuelta atrás devuelve el comportamiento de antes y se puede reaplicar.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const PREVIAS = await Promise.all([
  "supabase/migrations/20261123100000_web_y_presupuestos.sql",
  "supabase/migrations/20261124100000_presupuestos_iva_incluido.sql",
  "supabase/migrations/20261124110000_trafico_web.sql",
  "supabase/migrations/20261124120000_logs_web.sql",
  "supabase/migrations/20261124173700_newsletter.sql",
  "supabase/migrations/20261125100000_rrss.sql",
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261130110000_trafico_rrss_solo_super_admin.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261130110000_trafico_rrss_solo_super_admin_ROLLBACK.sql");
const sinAuditoria = (sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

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
  await db.exec(sinAuditoria(sql));
}
const permiso = async (id, seccion, modo) => {
  await comoServidor();
  return (await uno("select public.has_section_permission($1, $2, $3) p", [id, seccion, modo])).p;
};
const darPermisos = async () => {
  await comoServidor();
  await q(`insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ($1, 'trafico_web', true, true), ($1, 'rrss', true, true) on conflict do nothing`, [EQUIPO]);
};

// ─── 1. Base y datos de antes ───────────────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of PREVIAS) await aplicar(m);

await db.exec(`
  insert into auth.users (id, email) values ('${SA}', 'sa@example.com'), ('${EQUIPO}', 'equipo@example.com');
  insert into auth.sessions (id, user_id) values ('${sesion(SA)}', '${SA}'), ('${sesion(EQUIPO)}', '${EQUIPO}');
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role, seccion_inicio) values ('${EQUIPO}', 'staff', 'rrss');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${EQUIPO}', 'trafico_web', true, true), ('${EQUIPO}', 'rrss', true, true), ('${EQUIPO}', 'presupuestos', true, false);
  insert into public.admin_feature_toggles (section_key, label, enabled) values ('rrss', 'RRSS', false), ('trafico_web', 'Tráfico web', true),
    ('newsletter', 'Newsletter', false);
  insert into public.user_role_presets (name, base_role, permissions) values ('Marketing', 'staff',
    '[{"section_key":"rrss","can_view":true,"can_edit":true},{"section_key":"trafico_web","can_view":true,"can_edit":false},{"section_key":"newsletter","can_view":true,"can_edit":true}]');
`);
ok(await permiso(EQUIPO, "rrss", "edit"), "antes: con el permiso, el equipo editaba RRSS");

// ─── 2. Se aplica (dos veces) ───────────────────────────────────────────────
await aplicar(MIGRACION);
await aplicar(MIGRACION);
igual((await q("select section_key from public.user_permissions where user_id = $1 order by 1", [EQUIPO])).rows, [{ section_key: "presupuestos" }],
  "quita los permisos de Tráfico web y RRSS y deja los demás");
igual((await uno("select permissions from public.user_role_presets where name = 'Marketing'")).permissions,
  [{ section_key: "newsletter", can_view: true, can_edit: true }], "y de los roles preconfigurados");
igual((await uno("select seccion_inicio s from public.user_roles where user_id = $1", [EQUIPO])).s, null, "y como sección de inicio");
const interruptores = (await q("select section_key from public.admin_feature_toggles")).rows.map((r) => r.section_key);
ok(!interruptores.includes("rrss") && !interruptores.includes("trafico_web") && interruptores.includes("newsletter"), "y sus interruptores (los demás siguen)");

// ─── 3. Aunque vuelva a haber un permiso guardado, solo el super admin ────────
await darPermisos();
for (const s of ["trafico_web", "rrss"]) {
  for (const modo of ["view", "edit"]) {
    igual(await permiso(EQUIPO, s, modo), false, `el equipo no tiene «${modo}» en ${s}`);
    igual(await permiso(SA, s, modo), true, `el super admin sí tiene «${modo}» en ${s}`);
  }
}
igual(await permiso(EQUIPO, "presupuestos", "view"), true, "las demás secciones siguen igual (ver)");
igual(await permiso(EQUIPO, "presupuestos", "edit"), false, "las demás secciones siguen igual (sin editar)");

await comoUsuario(EQUIPO);
igual((await uno("select public.can_read_section('rrss') r, public.can_edit_section('trafico_web') e")), { r: false, e: false },
  "can_read_section/can_edit_section, también que no");
await q("select count(*) from public.rrss_piezas"); // la RLS no da error: simplemente no devuelve nada
igual(await cuenta("select count(*)::int n from public.trafico_web_diario"), 0, "la RLS no le deja leer el tráfico");
await falla(q("insert into public.rrss_piezas (red, formato) values ('instagram', 'foto')"), /row-level security|permission denied|violates/,
  "ni crear publicaciones");

await comoUsuario(SA);
igual((await uno("insert into public.rrss_piezas (red, formato) values ('instagram', 'foto') returning estado")).estado, "borrador",
  "el super admin crea publicaciones");

// ─── 4. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK));
await darPermisos();
igual(await permiso(EQUIPO, "rrss", "edit"), true, "con la vuelta atrás, el permiso guardado vuelve a valer");
igual(await permiso(EQUIPO, "trafico_web", "view"), true, "también en Tráfico web");
await aplicar(MIGRACION);
igual(await permiso(EQUIPO, "rrss", "view"), false, "se vuelve a aplicar");
igual(await cuenta("select count(*)::int n from public.user_permissions where section_key in ('trafico_web', 'rrss')"), 0, "y limpia otra vez");

console.log(`test-solo-super-admin: ${comprobaciones} comprobaciones correctas.`);
