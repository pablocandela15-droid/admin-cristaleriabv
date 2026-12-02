// Facturas › Correo (supabase/migrations/20261201400000_correo_facturas.sql) e Importar desde Drive
// (20261201500000_importar_drive.sql) y sus vueltas atrás, encima del núcleo y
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
const DRIVE = await leer("supabase/migrations/20261201500000_importar_drive.sql");
const DRIVE_ROLLBACK = await leer("supabase/rollbacks/20261201500000_importar_drive_ROLLBACK.sql");
const DESCARTADO = await leer("supabase/migrations/20261202100000_correo_descartado.sql");
const DESCARTADO_ROLLBACK = await leer("supabase/rollbacks/20261202100000_correo_descartado_ROLLBACK.sql");
const LIMPIEZA = await leer("supabase/migrations/20261202200000_drive_limpieza.sql");
const LIMPIEZA_ROLLBACK = await leer("supabase/rollbacks/20261202200000_drive_limpieza_ROLLBACK.sql");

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
  // Importar desde Drive (20261201500000), encima.
  await db.exec(adaptar(DRIVE));
  await q("select public.instalar_auditoria_panel()");
  await db.exec(MIGRACION.match(/^drop trigger if exists trg_auditoria on public\.correo_\w+;$/gm).join("\n"));
  await db.exec("drop trigger if exists trg_auditoria on public.drive_importaciones;");
  await db.exec(adaptar(DESCARTADO));
  await db.exec(adaptar(LIMPIEZA));
}

// ─── 1. Se aplica (y dos veces) ─────────────────────────────────────────────
await aplicar();
await aplicar();
const TABLAS = ["correo_cuentas", "correo_cuentas_secretos", "correo_adjuntos", "drive_importaciones"];
igual(await cuenta("select count(*)::int n from pg_class where relname = any($1) and relrowsecurity", [TABLAS]), 4, "RLS en las cuatro tablas");
igual((await q("select jobname from cron.job where jobname = 'correo-facturas'")).rows.length, 1, "tarea programada cada 5 minutos");
igual(await cuenta("select count(*)::int n from pg_trigger where tgname = 'trg_auditoria' and (tgrelid::regclass::text like 'correo_%' or tgrelid::regclass::text = 'drive_importaciones')"), 0, "fuera de la auditoría");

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
// Lo que no es factura queda «descartado».
await q("update public.correo_adjuntos set estado = 'descartado' where uid = 10");
await falla(q("update public.correo_adjuntos set estado = 'tirado' where uid = 10"), /check/i, "solo estados conocidos");
await q("update public.correo_adjuntos set estado = 'leyendo' where uid = 10");
// Importar desde Drive: un fichero de Drive no lleva cuenta ni UID; cada uno se importa una vez.
const imp = (await uno(`insert into public.drive_importaciones (carpeta_id, nombre, creado_por, carpetas)
  values ('1AbCdEfGhIjKlMnOp', 'Facturas viejas', $1, '["1AbCdEfGhIjKlMnOp"]') returning id`, [EDITA])).id;
await falla(q("insert into public.drive_importaciones (carpeta_id, nombre) values ('mal id!', 'x')"), /check/i, "id de carpeta válido");
igual((await q("select id from public.drive_reclamar_importacion($1)", [imp])).rows.length, 1, "se reclama la importación");
igual((await q("select id from public.drive_reclamar_importacion($1)", [imp])).rows.length, 0, "y no dos veces a la vez");
igual((await uno("select estado from public.drive_importaciones where id = $1", [imp])).estado, "leyendo", "pasa a «leyendo»");
await q(`insert into public.correo_adjuntos (origen, importacion_id, drive_origen_id, nombre, mime, bytes, sha256)
  values ('drive', $1, 'fichero0000001', 'a.pdf', 'application/pdf', 10, repeat('c', 64))`, [imp]);
await falla(q(`insert into public.correo_adjuntos (origen, drive_origen_id, nombre, mime, bytes, sha256)
  values ('drive', 'fichero0000001', 'a.pdf', 'application/pdf', 10, repeat('d', 64))`), /duplicate|unique/i, "cada fichero de Drive, una vez");
await falla(q(`insert into public.correo_adjuntos (nombre, mime, bytes, sha256) values ('b.pdf', 'application/pdf', 10, repeat('e', 64))`),
  /check/i, "uno del correo sigue necesitando UID");
await falla(q(`insert into public.correo_adjuntos (origen, uid, nombre, mime, bytes, sha256) values ('fax', 1, 'b.pdf', 'application/pdf', 10, repeat('e', 64))`),
  /check/i, "origen correo o drive");
await comoServidor();
igual((await uno("select public.correo_disparar() r")).r, "sin_vault", "con cuentas, llama (aquí no hay Vault)");

// ─── 4. El panel ────────────────────────────────────────────────────────────
await comoUsuario(EDITA);
igual(await cuenta("select count(*)::int n from public.correo_cuentas"), 1, "con «Editar» ve las cuentas");
igual(await cuenta("select count(*)::int n from public.correo_adjuntos where origen = 'correo'"), 1, "y lo que ha llegado");
await falla(q("select contrasena from public.correo_cuentas_secretos"), /permission denied/i, "pero nunca la contraseña");
await falla(q("update public.correo_cuentas set activa = false"), /permission denied/i, "ni cambia cuentas (eso va por la función)");
await falla(q("insert into public.correo_adjuntos (uid, nombre, mime, bytes, sha256) values (1, 'a.pdf', 'application/pdf', 1, repeat('b', 64))"),
  /permission denied/i, "ni escribe adjuntos");
await falla(q("select public.correo_reclamar_cuenta($1)", [c]), /permission denied/i, "ni reclama cuentas");
await falla(q("select public.correo_disparar()"), /permission denied/i, "ni lanza el cron");
igual(await cuenta("select count(*)::int n from public.correo_adjuntos"), 2, "también los importados de Drive");
igual((await uno("select nombre, leidos from public.drive_importaciones")).nombre, "Facturas viejas", "ve el avance de la importación");
await falla(q("select ficheros from public.drive_importaciones"), /permission denied/i, "pero no la cola");
await falla(q("insert into public.drive_importaciones (carpeta_id, nombre) values ('1AbCdEfGhIjKlMnOp', 'x')"), /permission denied/i,
  "ni crea importaciones (eso va por la función)");
await falla(q("select public.drive_reclamar_importacion($1)", [imp]), /permission denied/i, "ni las reclama");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.drive_importaciones"), 0, "con solo «Ver» no ve las importaciones");
igual(await cuenta("select count(*)::int n from public.correo_cuentas"), 0, "con solo «Ver» no ve las cuentas");
igual(await cuenta("select count(*)::int n from public.correo_adjuntos"), 0, "ni los adjuntos");

// ─── 4b. Apartar lo que no es factura ───────────────────────────────────────
await comoServidor();
const cuentasActivas = (await q("select id from public.correo_cuentas where activa")).rows.map((r) => r.id);
await q("update public.correo_cuentas set activa = false");
const leyendo = (await q("select id from public.correo_adjuntos where estado = 'leyendo'")).rows.map((r) => r.id);
await q("update public.correo_adjuntos set estado = 'guardado' where estado = 'leyendo'");
await q("update public.drive_importaciones set estado = 'terminada'");
igual((await uno("select public.correo_disparar() r")).r, "sin_cuentas", "sin nada que hacer, el cron no llama");
await q(`insert into public.drive_inventario (id, importacion_id, padre, nombre, mime, destino)
  values ('apartado000001', $1, 'carpeta000001', 'oferta.html', 'text/html', '_NO_FACTURAS')`, [imp]);
igual((await uno("select public.correo_disparar() r")).r, "sin_vault", "con algo por apartar, llama");
await q("update public.drive_inventario set movido_at = now(), movido_a = 'destino000001' where id = 'apartado000001'");
igual((await uno("select public.correo_disparar() r")).r, "sin_cuentas", "ya movido, no");
await q("update public.drive_inventario set clase = 'devolver' where id = 'apartado000001'");
igual((await uno("select public.correo_disparar() r")).r, "sin_vault", "por devolver, sí");
await falla(q("update public.drive_inventario set destino = 'no facturas' where id = 'apartado000001'"), /check/i, "destino con nombre de carpeta válido");
await q("insert into public.drive_limpieza_carpetas (clave, carpeta_id) values ('carpeta000001:_NO_FACTURAS', 'destino000001')");
await comoUsuario(EDITA);
await falla(q("select * from public.drive_limpieza_carpetas"), /permission denied/i, "las carpetas destino, solo la función");
igual((await q("select patron from public.correo_remitentes_excluidos order by patron")).rows.map((r) => r.patron),
  ["chatgpt.com", "google.com", "openai.com"], "con «Editar» ve los remitentes excluidos (Google y ChatGPT, de serie)");
await q("insert into public.correo_remitentes_excluidos (patron) values ('avisos@banco.es')");
await falla(q("insert into public.correo_remitentes_excluidos (patron) values ('No Vale')"), /check/i, "patrón en minúsculas y sin espacios");
await q("delete from public.correo_remitentes_excluidos where patron = 'avisos@banco.es'");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.correo_remitentes_excluidos"), 0, "con solo «Ver» no los ve");
await falla(q("insert into public.correo_remitentes_excluidos (patron) values ('x.com')"), /row-level security|permission denied/i, "ni los añade");
await comoUsuario(EDITA);
await comoServidor();
await q("delete from public.drive_inventario where id = 'apartado000001'");
await q("update public.correo_cuentas set activa = true where id = any($1)", [cuentasActivas]);
await q("update public.correo_adjuntos set estado = 'leyendo' where id = any($1)", [leyendo]);

// ─── 5. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(LIMPIEZA_ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class where relname in ('drive_limpieza_carpetas', 'correo_remitentes_excluidos')"), 0, "la vuelta atrás de la limpieza quita sus tablas");
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'drive_inventario' and column_name = 'destino'"), 0, "y sus columnas");
igual((await uno("select public.correo_disparar() r")).r, "sin_vault", "y el cron sigue");
await db.exec(adaptar(LIMPIEZA_ROLLBACK));
// La de «descartado»: vuelven a «error».
await q("update public.correo_adjuntos set estado = 'descartado' where uid = 10");
await db.exec(adaptar(DESCARTADO_ROLLBACK));
igual((await uno("select estado from public.correo_adjuntos where uid = 10")).estado, "error", "la vuelta atrás pasa los descartados a error");
await db.exec(adaptar(DESCARTADO_ROLLBACK));
// Solo la de Drive: quedan las cuentas y los adjuntos del correo, y el cron como estaba.
await db.exec(adaptar(DRIVE_ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class where relname = 'drive_importaciones'"), 0, "la vuelta atrás de Drive quita sus importaciones");
igual(await cuenta("select count(*)::int n from public.correo_adjuntos"), 1, "y lo importado, dejando lo del correo");
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'correo_adjuntos' and column_name = 'origen'"), 0, "y sus columnas");
igual((await uno("select public.correo_disparar() r")).r, "sin_vault", "el cron sigue funcionando");
await db.exec(adaptar(DRIVE_ROLLBACK));
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class where relname = any($1)", [TABLAS]), 0, "la vuelta atrás quita las tablas");
igual((await q("select jobname from cron.job where jobname = 'correo-facturas'")).rows.length, 0, "y la tarea");
await db.exec(adaptar(ROLLBACK));
await aplicar();
igual(await cuenta("select count(*)::int n from pg_class where relname = any($1)", [TABLAS]), 4, "se vuelve a aplicar");

console.log(`Correo de facturas (PGlite): ${comprobaciones} comprobaciones OK`);
