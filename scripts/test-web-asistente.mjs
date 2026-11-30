// Web › Asistente (supabase/migrations/20261130100000_web_asistente.sql y 20261130120000_web_asistente_mensaje.sql) y sus
// vueltas atrás, encima del núcleo y la web
// editable, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS y barrera de sesión; la web (anon) no lee nada; el panel lee con «Ver» en
// Contenido y cambia con «Editar» (solo las columnas de ajustes); los CHECK; la reserva de la Edge Function (apagado,
// por visitante y hora, por día, por gasto del mes en ia_uso, la prueba del panel que no mira nada) y el error; el
// resumen solo con permiso; nadie del panel llama a las funciones de la Edge Function; la función de IA registrada; y
// la vuelta atrás y su reaplicación.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const WEB = await leer("supabase/migrations/20261123100000_web_y_presupuestos.sql");
const MIGRACION = await leer("supabase/migrations/20261130100000_web_asistente.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261130100000_web_asistente_ROLLBACK.sql");
const MENSAJE = await leer("supabase/migrations/20261130120000_web_asistente_mensaje.sql");
const ROLLBACK_MENSAJE = await leer("supabase/rollbacks/20261130120000_web_asistente_mensaje_ROLLBACK.sql");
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
const auditada = async (t) => (await cuenta(`select count(*)::int n from pg_trigger where tgname = 'trg_auditoria' and tgrelid = 'public.${t}'::regclass`)) === 1;

const IP_A = "a".repeat(64);
const IP_B = "b".repeat(64);
const reservar = async (ip = IP_A, prueba = false) => {
  await comoFuncion();
  return (await uno("select public.web_asistente_reservar($1, $2) r", [ip, prueba])).r;
};
const ajustar = async (sql) => {
  await comoServidor();
  await q(`update public.web_asistente set ${sql}`);
};

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
await aplicar(WEB);
await aplicar(MIGRACION);
await aplicar(MIGRACION);
await aplicar(MENSAJE);
await aplicar(MENSAJE);

const TABLAS = ["web_asistente", "web_asistente_peticiones"];
igual((await q("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1) and not relrowsecurity",
  [TABLAS])).rows, [], "todas con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename = 'web_asistente'"), 1,
  "los ajustes, con la barrera de sesión bloqueada");
igual(await cuenta("select count(*)::int n from pg_policies where tablename = 'web_asistente_peticiones'"), 0, "las peticiones, sin políticas");
igual(await cuenta("select count(*)::int n from public.web_asistente"), 1, "una sola fila de ajustes");
igual((await uno("select activo, modelo, max_mensajes_dia, max_mensajes_ip_hora, gasto_max_mes_usd::text g from public.web_asistente")),
  { activo: false, modelo: "gpt-5.4-mini", max_mensajes_dia: 200, max_mensajes_ip_hora: 20, g: "5.00" },
  "de partida: apagado, con el mini y límites prudentes");
ok((await uno("select instrucciones i from public.web_asistente")).i.includes("Visita técnica"), "con instrucciones de partida");
igual((await uno("select mensaje_limite m from public.web_asistente")).m, "Si tienes más dudas, pregúntanos por WhatsApp a la oficina: {whatsapp}",
  "y el mensaje si no puede responder, con el WhatsApp de la oficina");
igual((await uno("select funcion, activo from public.ia_funciones where funcion = 'web-chat'")), { funcion: "web-chat", activo: true },
  "el asistente registrado en las funciones de IA (Costes)");
ok(await auditada("web_asistente"), "los ajustes se auditan");
igual(await auditada("web_asistente_peticiones"), false, "las peticiones no (datos derivados)");

// ─── 2. Usuarios y lectura ──────────────────────────────────────────────────
const usuarios = [[SA, "sa@example.com"], [VER, "ver@example.com"], [EDITA, "edita@example.com"], [STAFF, "staff@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ${usuarios.slice(1).map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'web_contenido', true, false), ('${EDITA}', 'web_contenido', true, true), ('${STAFF}', 'web_fotos', true, true);
`);

await comoWeb();
await falla(q("select * from public.web_asistente"), /permission denied/, "la web (anon) no lee los ajustes");
await falla(q("select public.web_asistente_reservar($1)", [IP_A]), /permission denied/, "ni pide paso por su cuenta");
await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.web_asistente"), 0, "sin permiso en Contenido no ve nada");
await falla(q("select public.web_asistente_resumen()"), /permiso/, "ni el resumen");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.web_asistente"), 1, "con «Ver» en Contenido ve los ajustes");
ok((await uno("select public.web_asistente_resumen() r")).r.gasto_mes_usd !== undefined, "y el resumen");
await q("update public.web_asistente set activo = true");
await comoServidor();
igual((await uno("select activo from public.web_asistente")).activo, false, "pero con solo «Ver» no cambia nada");
await comoUsuario(VER);
await falla(q("select public.web_asistente_reservar($1, true)", [IP_A]), /permission denied/, "ni se salta la función con la prueba");

// ─── 3. Edición ─────────────────────────────────────────────────────────────
await comoUsuario(EDITA);
await q("update public.web_asistente set activo = true, modelo = 'gpt-4o-mini', instrucciones = 'Habla de usted.', max_mensajes_dia = 3, max_mensajes_ip_hora = 2, gasto_max_mes_usd = 1");
await comoServidor();
const fila = await uno("select activo, modelo, instrucciones, max_mensajes_dia, max_mensajes_ip_hora, actualizado_por from public.web_asistente");
igual(fila, { activo: true, modelo: "gpt-4o-mini", instrucciones: "Habla de usted.", max_mensajes_dia: 3, max_mensajes_ip_hora: 2, actualizado_por: EDITA },
  "con «Editar» cambia los ajustes y queda quién");
await comoUsuario(EDITA);
await falla(q("update public.web_asistente set id = 2"), /permission denied/, "no cambia el id");
await falla(q("insert into public.web_asistente (id) values (1)"), /permission denied/, "ni crea filas");
await falla(q("delete from public.web_asistente"), /permission denied/, "ni la borra");
await falla(q("update public.web_asistente set modelo = 'mal modelo!'"), /check/i, "el modelo, con nombre válido");
await falla(q("update public.web_asistente set max_mensajes_dia = 0"), /check/i, "los límites, en rango");
await falla(q("update public.web_asistente set gasto_max_mes_usd = 0"), /check/i, "y el gasto, también");
await falla(q("update public.web_asistente set instrucciones = repeat('x', 4001)"), /check/i, "las instrucciones, 4000 como mucho");
await q("update public.web_asistente set mensaje_limite = '¿Más dudas? WhatsApp {whatsapp}'");
await falla(q("update public.web_asistente set mensaje_limite = '  '"), /check/i, "el mensaje, no vacío");
await falla(q("update public.web_asistente set mensaje_limite = repeat('x', 501)"), /check/i, "y 500 como mucho");
await falla(q("select * from public.web_asistente_peticiones"), /permission denied/, "las peticiones no las lee nadie del panel");

// ─── 4. Reserva de la Edge Function ─────────────────────────────────────────
let r = await reservar();
igual([r.ok, r.modelo, r.instrucciones, r.mensaje_limite], [true, "gpt-4o-mini", "Habla de usted.", "¿Más dudas? WhatsApp {whatsapp}"],
  "encendido: pasa con el modelo, las instrucciones y el mensaje");
ok(Number.isInteger(r.id), "y con id para marcar el error");
await comoFuncion();
await q("select public.web_asistente_marcar($1, 'error')", [r.id]);
igual((await uno("select resultado from public.web_asistente_peticiones where id = $1", [r.id])).resultado, "error", "el fallo se apunta");
await q("select public.web_asistente_marcar($1, 'ia')", [r.id]);
igual((await uno("select resultado from public.web_asistente_peticiones where id = $1", [r.id])).resultado, "error", "y no se puede deshacer");
r = await reservar();
igual(r.ok, true, "segunda del mismo visitante: pasa");
igual(await reservar(), { ok: false, motivo: "limite_ip", mensaje_limite: "¿Más dudas? WhatsApp {whatsapp}" },
  "tercera en la hora: límite por visitante (los errores cuentan), con el mensaje");
r = await reservar(IP_B);
igual(r.ok, true, "otro visitante pasa");
igual((await reservar(IP_B)).motivo, "limite_dia", "cuarta del día: límite diario");
r = await reservar(IP_B, true);
igual([r.ok, r.modelo], [true, "gpt-4o-mini"], "la prueba del panel no mira los límites");

await ajustar("max_mensajes_dia = 100, max_mensajes_ip_hora = 100");
await comoServidor();
await q(`insert into public.ia_uso (funcion, modelo, prompt_tokens, completion_tokens, llamadas, coste_usd, estado)
         values ('web-chat', 'gpt-4o-mini', 1000, 100, 1, 0.6, 'ok'), ('web-chat', 'gpt-4o-mini', 1000, 100, 1, 0.5, 'ok'),
                ('otra-funcion', 'gpt-4o-mini', 1000, 100, 1, 9, 'ok')`);
igual((await reservar(IP_B)).motivo, "limite_gasto", "con el gasto del mes por encima del máximo: límite de gasto (solo cuenta web-chat)");
await ajustar("gasto_max_mes_usd = 2");
igual((await reservar(IP_B)).ok, true, "subiendo el máximo vuelve a pasar");

await ajustar("activo = false");
igual(await reservar(IP_B), { ok: false, motivo: "apagado" }, "apagado: no pasa");
igual((await reservar(IP_B, true)).ok, true, "pero la prueba del panel sí");
await falla(reservar("corta"), /no válida/, "la huella de IP, con forma de hash");

// ─── 5. Resumen ─────────────────────────────────────────────────────────────
await comoUsuario(VER);
const res = (await uno("select public.web_asistente_resumen() r")).r;
igual([res.hoy_ia, res.hoy_error, res.hoy_limitadas, res.mes_pruebas], [3, 1, 3, 2], "el resumen cuenta respuestas, errores, límites y pruebas");
igual(Number(res.gasto_mes_usd), 1.1, "y el gasto del mes del asistente");
await comoUsuario(EDITA);
await falla(q("select public.web_asistente_gasto_mes()"), /permission denied/, "el panel no llama a las funciones internas");

// ─── 6. Vuelta atrás y nueva aplicación ─────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK_MENSAJE));
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'web_asistente' and column_name = 'mensaje_limite'"), 0,
  "la vuelta atrás del mensaje quita la columna");
igual((await reservar(IP_B, true)).mensaje_limite, undefined, "y la reserva vuelve a la de antes");
await aplicar(MENSAJE);
igual((await reservar(IP_B, true)).mensaje_limite, "Si tienes más dudas, pregúntanos por WhatsApp a la oficina: {whatsapp}", "se vuelve a aplicar");
await comoServidor();
await db.exec(adaptar(ROLLBACK_MENSAJE));
await db.exec(adaptar(ROLLBACK));
igual((await q("select tablename from pg_tables where schemaname = 'public' and tablename = any($1)", [TABLAS])).rows, [], "la vuelta atrás quita sus tablas");
igual(await cuenta("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'web_asistente%'"), 0,
  "y sus funciones");
igual((await uno("select activo from public.ia_funciones where funcion = 'web-chat'")).activo, false, "la función de IA queda inactiva (su gasto se conserva)");
igual(await cuenta("select count(*)::int n from public.ia_uso where funcion = 'web-chat'"), 2, "el gasto registrado sigue");
ok(await cuenta("select count(*)::int n from public.web_contenido") === 4, "la web sigue");
await aplicar(MIGRACION);
await aplicar(MENSAJE);
igual((await q("select tablename from pg_tables where schemaname = 'public' and tablename = any($1)", [TABLAS])).rows.length, TABLAS.length, "se vuelve a aplicar");
igual(await reservar(), { ok: false, motivo: "apagado" }, "y arranca apagado");
igual((await uno("select activo from public.ia_funciones where funcion = 'web-chat'")).activo, true, "con la función de IA activa otra vez");

console.log(`test-web-asistente: ${comprobaciones} comprobaciones correctas.`);
