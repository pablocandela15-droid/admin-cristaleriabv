// Facturas › Correo (supabase/migrations/20261201400000_correo_facturas.sql) y su vuelta atrás, encima del núcleo y
// de Facturas, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS en sus tablas; el panel (con «Editar» en Facturas) lee las cuentas y los
// adjuntos pero NO la contraseña cifrada, ni escribe nada; «Ver» no ve nada; una cuenta se reclama una sola vez a la
// vez; el disparador del cron no llama sin cuentas; la tarea programada; fuera de la auditoría; y la vuelta atrás.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const FACTURAS = await leer("supabase/migrations/20261121100000_facturas.sql");
const MIGRACION = await leer("supabase/migrations/20261201400000_correo_facturas.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261201400000_correo_facturas_ROLLBACK.sql");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const cuenta = async (sql, params) => (await uno(sql, params)).n;
await db.exec(BASE);
await db.exec(adaptar(NUCLEO));
await db.exec(adaptar(FACTURAS));
await q("select public.instalar_auditoria_panel()");

const VER = "33333333-3333-4333-8333-333333333333";
const EDITA = "44444444-4444-4444-8444-444444444444";
const sesion = (id) => id.replace(/^./, "a");
const comoUsuario = async (id) => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, role: "authenticated", session_id: sesion(id) })]);
  await q("select set_config('request.headers', '{}', false)");
  await db.exec("set role authenticated");
};
const comoFuncion = async () => {
  await db.exec("reset role");
  await q(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`);
  await q(`select set_config('request.headers', '{"x-audit-source":"correo-facturas"}', false)`);
  await db.exec("set role service_role");
};
const comoServidor = async () => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', '', false)");
  await q("select set_config('request.headers', '', false)");
};
async function aplicar() {
  await comoServidor();
  await db.exec(adaptar(MIGRACION));
  await q("select public.instalar_auditoria_panel()");
  // La migración quita la auditoría de sus tablas; en Supabase la pone el disparador de eventos y la quita ella.
  await db.exec(MIGRACION.match(/^drop trigger if exists trg_auditoria on public\.correo_\w+;$/gm).join("\n"));
}

// ─── 1. Se aplica (y dos veces) ─────────────────────────────────────────────
await aplicar();
await aplicar();
const TABLAS = ["correo_cuentas", "correo_cuentas_secretos", "correo_adjuntos"];
igual(await cuenta("select count(*)::int n from pg_class where relname = any($1) and relrowsecurity", [TABLAS]), 3, "RLS en las tres tablas");
igual((await q("select jobname from cron.job where jobname = 'correo-facturas'")).rows.length, 1, "tarea programada cada 5 minutos");
igual(await cuenta("select count(*)::int n from pg_trigger where tgname = 'trg_auditoria' and tgrelid::regclass::text like 'correo_%'"), 0, "fuera de la auditoría");

// ─── 2. Usuarios ────────────────────────────────────────────────────────────
await comoServidor();
await db.exec(`
  insert into auth.users (id, email) values ('${VER}', 'ver@staff.local'), ('${EDITA}', 'edita@staff.local');
  insert into auth.sessions (id, user_id) values ('${sesion(VER)}', '${VER}'), ('${sesion(EDITA)}', '${EDITA}');
  insert into public.user_roles (user_id, role) values ('${VER}', 'staff'), ('${EDITA}', 'manager');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'facturas', true, false), ('${EDITA}', 'facturas', true, true);
`);

// ─── 3. La función guarda una cuenta ────────────────────────────────────────
igual((await uno("select public.correo_disparar() r")).r, "sin_cuentas", "sin cuentas el cron no llama");
await comoFuncion();
const c = (await uno(`insert into public.correo_cuentas (nombre, email, servidor, usuario, creado_por)
  values ('Facturas', 'facturas@cristaleriabv.com', 'imap.cristaleriabv.com', 'facturas@cristaleriabv.com', $1) returning id`, [EDITA])).id;
await q("insert into public.correo_cuentas_secretos (cuenta_id, contrasena) values ($1, 'v1.aaaa.bbbb')", [c]);
await falla(q("insert into public.correo_cuentas_secretos (cuenta_id, contrasena) values ($1, 'en claro')", [c]), /check|duplicate/i, "la contraseña solo cifrada");
await falla(q(`insert into public.correo_cuentas (nombre, email, servidor, usuario) values ('x', 'FACTURAS@cristaleriabv.com', 'imap.x.com', 'u')`),
  /duplicate|unique/i, "una cuenta por correo y carpeta");
igual((await q("select id from public.correo_reclamar_cuenta($1)", [c])).rows.length, 1, "se reclama la cuenta");
igual((await q("select id from public.correo_reclamar_cuenta($1)", [c])).rows.length, 0, "y no dos veces a la vez");
await q(`insert into public.correo_adjuntos (cuenta_id, uid, nombre, mime, bytes, sha256, copia_path)
  values ($1, 10, 'R1865.pdf', 'application/pdf', 1000, repeat('a', 64), 'correo/2026/12/1.pdf')`, [c]);
await falla(q(`insert into public.correo_adjuntos (cuenta_id, uid, nombre, mime, bytes, sha256)
  values ($1, 10, 'R1865.pdf', 'application/pdf', 1000, repeat('a', 64))`, [c]), /duplicate|unique/i, "el mismo adjunto del mismo correo, una vez");
await comoServidor();
igual((await uno("select public.correo_disparar() r")).r, "sin_vault", "con cuentas, llama (aquí no hay Vault)");

// ─── 4. El panel ────────────────────────────────────────────────────────────
await comoUsuario(EDITA);
igual(await cuenta("select count(*)::int n from public.correo_cuentas"), 1, "con «Editar» ve las cuentas");
igual(await cuenta("select count(*)::int n from public.correo_adjuntos"), 1, "y lo que ha llegado");
await falla(q("select contrasena from public.correo_cuentas_secretos"), /permission denied/i, "pero nunca la contraseña");
await falla(q("update public.correo_cuentas set activa = false"), /permission denied/i, "ni cambia cuentas (eso va por la función)");
await falla(q("insert into public.correo_adjuntos (uid, nombre, mime, bytes, sha256) values (1, 'a.pdf', 'application/pdf', 1, repeat('b', 64))"),
  /permission denied/i, "ni escribe adjuntos");
await falla(q("select public.correo_reclamar_cuenta($1)", [c]), /permission denied/i, "ni reclama cuentas");
await falla(q("select public.correo_disparar()"), /permission denied/i, "ni lanza el cron");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.correo_cuentas"), 0, "con solo «Ver» no ve las cuentas");
igual(await cuenta("select count(*)::int n from public.correo_adjuntos"), 0, "ni los adjuntos");

// ─── 5. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class where relname = any($1)", [TABLAS]), 0, "la vuelta atrás quita las tablas");
igual((await q("select jobname from cron.job where jobname = 'correo-facturas'")).rows.length, 0, "y la tarea");
await db.exec(adaptar(ROLLBACK));
await aplicar();
igual(await cuenta("select count(*)::int n from pg_class where relname = any($1)", [TABLAS]), 3, "se vuelve a aplicar");

console.log(`Correo de facturas (PGlite): ${comprobaciones} comprobaciones OK`);
