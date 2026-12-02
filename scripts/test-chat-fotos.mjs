// Fotos del chat de la web (supabase/migrations/20261202230000_chat_fotos_conocimiento.sql) y su vuelta atrás, encima
// del núcleo, la web y Web › Asistente, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces (la carga de fotos no duplica); RLS y barrera de sesión; la web (anon) no lee
// nada; el panel ve las fotos y los catálogos con «Ver» en Contenido y elige la fuente con «Editar»; los CHECK;
// la reserva de la Edge Function devuelve los ajustes de fotos en todas sus respuestas; la PoC (Profiltek) cargada
// y elegida; sin precios; y la vuelta atrás y su reaplicación.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const WEB = await leer("supabase/migrations/20261123100000_web_y_presupuestos.sql");
const ASISTENTE = await leer("supabase/migrations/20261130100000_web_asistente.sql");
const MENSAJE = await leer("supabase/migrations/20261130120000_web_asistente_mensaje.sql");
const MIGRACION = await leer("supabase/migrations/20261202230000_chat_fotos_conocimiento.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261202230000_chat_fotos_conocimiento_ROLLBACK.sql");
const CATALOGO = JSON.parse(await leer("supabase/conocimiento/profiltek--catalogo-seleccion-2026-27.json"));
const sinAuditoria = (sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const cuenta = async (sql, params) => (await uno(sql, params)).n;

const VER = "22222222-2222-4222-8222-222222222222";
const EDITA = "33333333-3333-4333-8333-333333333333";
const STAFF = "44444444-4444-4444-8444-444444444444";
const sesion = (id) => id.replace(/^./, "a");
const comoUsuario = async (id) => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, role: "authenticated", session_id: sesion(id) })]);
  await q("select set_config('request.headers', '{}', false)");
  await db.exec("set role authenticated");
};
const comoWeb = async () => {
  await db.exec("reset role");
  await q(`select set_config('request.jwt.claims', '{"role":"anon"}', false)`);
  await q("select set_config('request.headers', '{}', false)");
  await db.exec("set role anon");
};
const comoFuncion = async () => {
  await db.exec("reset role");
  await q(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`);
  await q("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-audit-source": "web-chat" })]);
  await db.exec("set role service_role");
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
const IP = "a".repeat(64);
const reservar = async (prueba = false) => {
  await comoFuncion();
  return (await uno("select public.web_asistente_reservar($1, $2) r", [IP, prueba])).r;
};

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
await aplicar(WEB);
await aplicar(ASISTENTE);
await aplicar(MENSAJE);
// Catálogos de texto del chat de Proyectos (20261201140000), en pequeño: web_fotos_catalogos() los lista también.
await comoServidor();
await db.exec(`create table if not exists public.catalogos_paginas (catalogo_id text, proveedor text, titulo text, pagina int, uso_interno boolean not null default false);
  insert into public.catalogos_paginas values ('profiltek--catalogo-seleccion-2026-27', 'Profiltek', 'Catálogo Selección 2026/27', 1, false),
    ('aramar--catalogo-6-0', 'Aramar', 'Catálogo 6.0', 1, false), ('interno--tarifa', 'X', 'Tarifa', 1, true);`);
await aplicar(MIGRACION);
await aplicar(MIGRACION);

igual(await cuenta("select count(*)::int n from public.chat_fotos_conocimiento"), CATALOGO.fotos.length, "las fotos de la PoC, sin duplicar");
igual(await cuenta("select count(distinct catalogo_id)::int n from public.chat_fotos_conocimiento"), 1, "de un catálogo");
ok((await uno("select relrowsecurity r from pg_class where oid = 'public.chat_fotos_conocimiento'::regclass")).r, "con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename = 'chat_fotos_conocimiento'"), 1,
  "y la barrera de sesión");
igual(await uno("select fotos_fuente, fotos_catalogos from public.web_asistente"),
  { fotos_fuente: "catalogos", fotos_catalogos: ["profiltek--catalogo-seleccion-2026-27"] }, "el asistente enseña las fotos de Profiltek");
const texto = JSON.stringify((await q("select atributos, palabras_clave, modelo from public.chat_fotos_conocimiento")).rows);
ok(!/€|precio|tarifa|pvp/i.test(texto), "sin precios ni tarifas");
const fila = await uno("select * from public.chat_fotos_conocimiento where id = 'profiltek-hp307-negro'");
ok(fila && fila.atributos.perfileria === "minima" && fila.atributos.color === "negro" && fila.imagen.startsWith("/conocimiento/profiltek/"),
  "cada foto con sus atributos y su ruta en la web");

// ─── 2. Permisos ────────────────────────────────────────────────────────────
await db.exec(`
  insert into auth.users (id, email) values ('${VER}', 'ver@example.com'), ('${EDITA}', 'edita@example.com'), ('${STAFF}', 'staff@example.com');
  insert into auth.sessions (id, user_id) values ('${sesion(VER)}', '${VER}'), ('${sesion(EDITA)}', '${EDITA}'), ('${sesion(STAFF)}', '${STAFF}');
  insert into public.user_roles (user_id, role) values ('${VER}', 'staff'), ('${EDITA}', 'staff'), ('${STAFF}', 'staff');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'web_contenido', true, false), ('${EDITA}', 'web_contenido', true, true), ('${STAFF}', 'web_fotos', true, true);
`);
await comoWeb();
await falla(q("select * from public.chat_fotos_conocimiento"), /permission denied/, "la web (anon) no lee las fotos");
await falla(q("select * from public.web_fotos_catalogos()"), /permission denied/, "ni los catálogos");
await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.chat_fotos_conocimiento"), 0, "sin permiso en Contenido no ve fotos");
await falla(q("select * from public.web_fotos_catalogos()"), /permiso/, "ni los catálogos");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.chat_fotos_conocimiento"), CATALOGO.fotos.length, "con «Ver» en Contenido ve las fotos");
igual((await q("select catalogo_id, fotos from public.web_fotos_catalogos()")).rows, [
  { catalogo_id: "profiltek--catalogo-seleccion-2026-27", fotos: CATALOGO.fotos.length },
  { catalogo_id: "aramar--catalogo-6-0", fotos: 0 },
], "los catálogos: primero los que tienen fotos; los de uso interno no salen");
await falla(q("insert into public.chat_fotos_conocimiento (id, catalogo_id, catalogo_titulo, proveedor, imagen) values ('x1', 'c', 'C', 'P', '/conocimiento/x.webp')"),
  /permission denied/, "el panel no escribe fotos");
await q("update public.web_asistente set fotos_fuente = 'books'");
await comoServidor();
igual((await uno("select fotos_fuente f from public.web_asistente")).f, "catalogos", "con solo «Ver» no cambia la fuente");
await comoUsuario(EDITA);
await q("update public.web_asistente set fotos_fuente = 'books', fotos_catalogos = '{}'");
await comoServidor();
igual(await uno("select fotos_fuente, fotos_catalogos from public.web_asistente"), { fotos_fuente: "books", fotos_catalogos: [] }, "con «Editar» sí");
await comoUsuario(EDITA);
await falla(q("update public.web_asistente set fotos_fuente = 'todas'"), /check/i, "solo ninguna, catalogos o books");
await falla(q(`update public.web_asistente set fotos_catalogos = array(select 'c' || g from generate_series(1, 51) g)`), /check/i, "hasta 50 catálogos");

// ─── 3. La reserva lleva los ajustes de fotos ───────────────────────────────
await comoServidor();
await q("update public.web_asistente set fotos_fuente = 'catalogos', fotos_catalogos = array['profiltek--catalogo-seleccion-2026-27'], activo = false");
let r = await reservar();
igual([r.ok, r.motivo, r.fotos_fuente, r.fotos_catalogos], [false, "apagado", "catalogos", ["profiltek--catalogo-seleccion-2026-27"]],
  "apagado: sin IA, pero con los ajustes de fotos (las fotos salen igual)");
r = await reservar(true);
igual([r.ok, r.fotos_fuente], [true, "catalogos"], "la prueba del panel, también");
await comoServidor();
await q("update public.web_asistente set activo = true, max_mensajes_ip_hora = 1");
r = await reservar();
igual([r.ok, r.fotos_fuente, typeof r.modelo], [true, "catalogos", "string"], "encendido: con modelo y fotos");
r = await reservar();
igual([r.ok, r.motivo, r.fotos_fuente], [false, "limite_ip", "catalogos"], "en un límite, también con los ajustes de fotos");

// ─── 4. Vuelta atrás y reaplicación ─────────────────────────────────────────
await aplicar(ROLLBACK);
igual(await cuenta("select count(*)::int n from pg_class where relname = 'chat_fotos_conocimiento'"), 0, "la vuelta atrás quita la tabla");
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'web_asistente' and column_name like 'fotos%'"), 0, "y los ajustes");
await comoServidor();
await q("update public.web_asistente set max_mensajes_ip_hora = 20");
r = await reservar(true);
igual([r.ok, r.fotos_fuente, typeof r.mensaje_limite], [true, undefined, "string"], "y la reserva queda como antes");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from public.chat_fotos_conocimiento"), CATALOGO.fotos.length, "se puede volver a aplicar");

console.log(`test-chat-fotos: ${comprobaciones} comprobaciones OK`);
