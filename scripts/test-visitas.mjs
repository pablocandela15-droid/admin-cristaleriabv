// Visitas técnicas (supabase/migrations/20261130140000_visitas_tecnicas.sql) y su vuelta atrás, encima de todas las
// anteriores, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS y barrera de sesión; la web (anon) no lee nada; el panel lee con «Ver» en
// visitas y con «Editar» cambia solo los ajustes y las columnas permitidas de una visita; los CHECK de franjas y tipos;
// crear visita (choque de horas, enlace con la solicitud de Presupuestos, aviso en la campana solo para quien ve
// visitas); el límite por IP; responder, aplicar, caducar y cerrar propuestas; el calendario vuelve a «pendiente» al
// cambiar algo que sale en él; Telegram, IA y tareas; y la vuelta atrás y su reaplicación.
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
  "supabase/migrations/20261130100000_web_asistente.sql",
  "supabase/migrations/20261130110000_trafico_rrss_solo_super_admin.sql",
  "supabase/migrations/20261130120000_web_asistente_mensaje.sql",
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261130140000_visitas_tecnicas.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261130140000_visitas_tecnicas_ROLLBACK.sql");
const KM_MAX = await leer("supabase/migrations/20261204210000_visitas_km_max.sql");
const KM_MAX_ROLLBACK = await leer("supabase/rollbacks/20261204210000_visitas_km_max_ROLLBACK.sql");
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
  await q("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-audit-source": "visitas-web" })]);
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

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of PREVIAS) await aplicar(m);
await aplicar(MIGRACION);
await aplicar(MIGRACION);
// Solo añade una columna: sin pasar por instalar_auditoria_panel (que es para tablas nuevas).
await db.exec(adaptar(KM_MAX));
await db.exec(adaptar(KM_MAX));

const TABLAS = ["visitas_config", "visitas_tecnicas", "visitas_propuestas", "visitas_optimizaciones", "visitas_google",
  "visitas_google_tokens", "visitas_oauth_estados", "visitas_geocache", "visitas_limite"];
igual((await q("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1) and not relrowsecurity",
  [TABLAS])).rows, [], "todas con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where tablename = any($1)", [["visitas_google_tokens", "visitas_oauth_estados", "visitas_geocache", "visitas_limite"]]), 0,
  "las secretas y auxiliares, sin políticas (solo service role)");
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename like 'visitas%'"), 5,
  "las del panel, con la barrera de sesión bloqueada");
const cfg = await uno("select activo, franjas, tipos, antelacion_min_dias a, antelacion_max_dias b, horas_respuesta h, dias_optimizacion d from public.visitas_config");
igual(cfg.franjas, [{ dia: 2, inicio: "08:00", fin: "10:00" }, { dia: 3, inicio: "09:00", fin: "11:00" }, { dia: 5, inicio: "10:00", fin: "12:00" }],
  "de partida: martes 8-10, miércoles 9-11 y viernes 10-12");
igual([cfg.activo, cfg.a, cfg.b, cfg.h, cfg.d], [false, 2, 42, 24, 7], "apagado, de 2 días a 6 semanas, 24 h para responder, optimiza 7 días antes");
igual(cfg.tipos.map((t) => t.minutos), [30, 45, 60], "duraciones de partida 30/45/60");
ok(await auditada("visitas_config") && await auditada("visitas_tecnicas"), "ajustes y visitas se auditan");
igual(await auditada("visitas_google_tokens"), false, "los tokens no");
igual((await uno("select array['visita_nueva','visita_respuesta'] <@ tipos_al_momento x from public.avisos_telegram_config")).x, true,
  "las reservas y respuestas van a Telegram al momento");
igual((await uno("select activo from public.ia_funciones where funcion = 'visitas-ia'")).activo, true, "la IA de los mensajes, en Costes");
igual((await q("select jobname from cron.job where jobname like 'visitas%' order by 1")).rows.map((r) => r.jobname),
  ["visitas-mantenimiento", "visitas-programador"], "tareas programadas instaladas");

// CHECK de franjas y tipos.
await comoServidor();
await falla(q(`update public.visitas_config set franjas = '[{"dia":8,"inicio":"08:00","fin":"10:00"}]'`), /check/, "día de la semana fuera de rango");
await falla(q(`update public.visitas_config set franjas = '[{"dia":2,"inicio":"10:00","fin":"08:00"}]'`), /check/, "franja al revés");
await falla(q(`update public.visitas_config set tipos = '[]'`), /check/, "al menos un tipo");
await falla(q(`update public.visitas_config set tipos = '[{"clave":"a","nombre":"A","minutos":30},{"clave":"a","nombre":"B","minutos":30}]'`), /check/, "claves repetidas");
await falla(q(`update public.visitas_config set tipos = '[{"clave":"a","nombre":"A","minutos":5}]'`), /check/, "duración mínima 10 min");
await falla(q("update public.visitas_config set antelacion_min_dias = 10, antelacion_max_dias = 5"), /check/, "antelación al revés");
igual((await uno("select km_max_entre_visitas k from public.visitas_config")).k, 15, "tope de 15 km entre visitas seguidas de partida");
await falla(q("update public.visitas_config set km_max_entre_visitas = -1"), /check/, "el tope de km no puede ser negativo");
await falla(q("update public.visitas_config set km_max_entre_visitas = 500"), /check/, "ni pasar de 200 km");

// ─── 2. Usuarios y lectura ──────────────────────────────────────────────────
const usuarios = [[SA, "sa@example.com"], [VER, "ver@example.com"], [EDITA, "edita@example.com"], [STAFF, "staff@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ${usuarios.slice(1).map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'visitas', true, false), ('${VER}', 'dashboard', true, false), ('${EDITA}', 'visitas', true, true),
    ('${STAFF}', 'dashboard', true, true);
`);

// ─── 3. Crear visitas (Edge Function) ───────────────────────────────────────
const datos = (extra = {}) => ({
  fecha: "2026-12-15", hora_inicio: "08:00", duracion_min: 30, tipo_clave: "medicion", tipo_nombre: "Medir ventanas o mampara",
  cliente_nombre: "Ana López", cliente_telefono: "600111222", direccion: "C/ Mayor, 1", poblacion: "Elche", lat: 38.2669, lng: -0.6984,
  ...extra,
});
const crear = async (d) => { await comoFuncion(); return (await uno("select public.visitas_crear($1::jsonb) r", [JSON.stringify(d)])).r; };

await comoWeb();
await falla(q("select * from public.visitas_tecnicas"), /permission denied/, "la web (anon) no lee las visitas");
await falla(q("select public.visitas_crear('{}'::jsonb)"), /permission denied/, "ni crea visitas por su cuenta");
await comoUsuario(EDITA);
await falla(q("select public.visitas_crear($1::jsonb)", [JSON.stringify(datos())]), /permission denied/, "el panel tampoco: va por la función");

const v1 = await crear(datos());
ok(v1.ok && /^VT-\d{5}$/.test(v1.referencia), "crea la visita con su referencia");
igual((await crear(datos({ hora_inicio: "08:15", cliente_nombre: "Otro" }))).motivo, "ocupada", "no deja otra que la pise");
igual((await crear(datos({ hora_inicio: "08:32", cliente_nombre: "Otro" }))).motivo, "ocupada", "ni dentro del margen de 5 min");
const v2 = await crear(datos({ hora_inicio: "09:00", cliente_nombre: "Luis Pérez", poblacion: "Santa Pola", lat: 38.1916, lng: -0.5658 }));
ok(v2.ok, "con hueco, sí");
const forzada = await crear(datos({ hora_inicio: "09:10", cliente_nombre: "Urgente", forzar: true, origen: "panel" }));
ok(forzada.ok, "desde el panel se puede forzar");
await comoServidor();
await q("update public.visitas_tecnicas set estado = 'cancelada' where id = $1", [forzada.id]);
igual((await uno("select google_estado, cancelada_en is not null c from public.visitas_tecnicas where id = $1", [forzada.id])),
  { google_estado: "pendiente", c: true }, "cancelar la deja pendiente de borrar del calendario");
igual((await uno("select google_estado from public.visitas_tecnicas where id = $1", [v1.id])).google_estado, "sin_conexion",
  "sin Google conectado, la visita queda «sin conexión»");

// Enlace con la solicitud de Presupuestos.
await comoServidor();
const pres = await uno("insert into public.presupuestos (estado, origen, cliente_nombre) values ('solicitud', 'web', 'Ana López') returning id, numero");
const v3 = await crear(datos({ fecha: "2026-12-16", hora_inicio: "09:00", presupuesto_numero: pres.numero }));
igual((await uno("select presupuesto_web_id p from public.visitas_tecnicas where id = $1", [v3.id])).p, pres.id, "se enlaza con su solicitud de la web");
const v4 = await crear(datos({ fecha: "2026-12-16", hora_inicio: "10:00", presupuesto_numero: pres.numero }));
igual((await uno("select presupuesto_web_id p from public.visitas_tecnicas where id = $1", [v4.id])).p, null, "una solicitud, una sola visita");

// Avisos de la campana.
await comoServidor();
ok((await cuenta("select count(*)::int n from public.notificaciones_dashboard where tipo = 'visita_nueva'")) >= 4, "aviso por cada visita");
igual((await uno("select datos->>'enlace' e from public.notificaciones_dashboard where referencia_id = $1", [v1.id])).e, `/visitas?id=${v1.id}`,
  "el aviso lleva a la visita");
await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.notificaciones_dashboard where tipo like 'visita%'"), 0, "sin permiso en visitas no ve esos avisos");
igual(await cuenta("select count(*)::int n from public.visitas_tecnicas"), 0, "ni las visitas");
await comoUsuario(VER);
ok((await cuenta("select count(*)::int n from public.notificaciones_dashboard where tipo like 'visita%'")) >= 4, "con «Ver» en visitas, sí");
ok((await cuenta("select count(*)::int n from public.visitas_tecnicas")) >= 4, "y las visitas");
await q("update public.visitas_tecnicas set notas_internas = 'x'");
await q("update public.visitas_config set activo = true");
await comoServidor();
igual(await cuenta("select count(*)::int n from public.visitas_tecnicas where notas_internas is not null"), 0, "con solo «Ver» no cambia nada");
igual((await uno("select activo from public.visitas_config")).activo, false, "ni los ajustes");

// Edición desde el panel.
await comoUsuario(EDITA);
await q("update public.visitas_config set activo = true, horas_respuesta = 48, km_max_entre_visitas = 20");
await q("update public.visitas_tecnicas set notas_internas = 'Llamar antes', proyecto_id = gen_random_uuid() where id = $1", [v1.id]);
await falla(q("update public.visitas_tecnicas set hora_inicio = '11:00' where id = $1", [v1.id]), /permission denied/, "la hora solo la cambian las funciones");
await falla(q("update public.visitas_config set actualizado_por = gen_random_uuid()"), /permission denied/, "ni el autor de los ajustes");
await falla(q("select * from public.visitas_google_tokens"), /permission denied/, "ni lee los tokens");
await comoServidor();
igual((await uno("select activo, horas_respuesta h, km_max_entre_visitas k, actualizado_por p from public.visitas_config")), { activo: true, h: 48, k: 20, p: EDITA }, "con «Editar», sí (también el tope de km)");
igual((await uno("select notas_internas n, proyecto_id is not null p, google_estado g from public.visitas_tecnicas where id = $1", [v1.id])),
  { n: "Llamar antes", p: true, g: "sin_conexion" }, "notas y proyecto, sin tocar el calendario");

// ─── 4. Límite por IP ───────────────────────────────────────────────────────
await comoFuncion();
const IP = "c".repeat(64);
for (let i = 0; i < 3; i++) ok((await uno("select public.visitas_pasar_limite($1, 'reservar', 3) r", [IP])).r, `reserva ${i + 1} de 3`);
igual((await uno("select public.visitas_pasar_limite($1, 'reservar', 3) r", [IP])).r, false, "la cuarta en una hora, no");
igual((await uno("select public.visitas_pasar_limite($1, 'huecos', 3) r", [IP])).r, true, "cada acción con su contador");

// ─── 5. Propuestas ──────────────────────────────────────────────────────────
await comoServidor();
const opt = await uno(`insert into public.visitas_optimizaciones (fecha, franja_inicio, franja_fin, resultado, viaje_actual, viaje_nuevo)
                       values ('2026-12-15', '08:00', '10:00', 'propuesta', 80, 60) returning id`);
const p1 = await uno(`insert into public.visitas_propuestas (optimizacion_id, visita_id, hora_actual, hora_propuesta, caduca_en)
                      values ($1, $2, '08:00', '09:00', now() + interval '1 day') returning id`, [opt.id, v1.id]);
const p2 = await uno(`insert into public.visitas_propuestas (optimizacion_id, visita_id, hora_actual, hora_propuesta, caduca_en)
                      values ($1, $2, '09:00', '08:00', now() + interval '1 day') returning id`, [opt.id, v2.id]);
await falla(q(`insert into public.visitas_propuestas (optimizacion_id, visita_id, hora_actual, hora_propuesta, caduca_en)
               values ($1, $2, '08:00', '08:30', now() + interval '1 day')`, [opt.id, v1.id]), /unique|duplicate/, "una propuesta abierta por visita");

await comoFuncion();
const r1 = (await uno("select public.visitas_responder_propuesta($1, true) r", [p1.id])).r;
igual([r1.estado, r1.aplicada], ["aceptada", false], "acepta: queda aceptada, aún sin aplicar");
igual((await uno("select public.visitas_responder_propuesta($1, false) r", [p1.id])).r.estado, "aceptada", "no se puede cambiar la respuesta");
igual((await uno("select public.visitas_responder_propuesta($1, true) r", [p2.id])).r.estado, "aceptada", "el otro también acepta");
// El intercambio se aplica de una vez (la función ya ha comprobado los viajes).
igual((await uno("select public.visitas_aplicar_propuestas($1::uuid[]) n", [[p1.id, p2.id]])).n, 2, "se aplican las dos");
await comoServidor();
igual((await q("select cliente_nombre, to_char(hora_inicio,'HH24:MI') h, to_char(hora_reservada,'HH24:MI') r, google_estado g from public.visitas_tecnicas where id = any($1) order by hora_inicio",
  [[v1.id, v2.id]])).rows,
  [{ cliente_nombre: "Luis Pérez", h: "08:00", r: "09:00", g: "pendiente" }, { cliente_nombre: "Ana López", h: "09:00", r: "08:00", g: "pendiente" }],
  "las horas cambian, se guarda la reservada y el calendario queda pendiente");
ok((await cuenta("select count(*)::int n from public.notificaciones_dashboard where tipo = 'visita_respuesta'")) === 2, "aviso por cada respuesta");

// Caducada, rechazada, anulada y aceptada sin poder aplicarse.
await comoServidor();
const opt2 = await uno(`insert into public.visitas_optimizaciones (fecha, franja_inicio, franja_fin, resultado) values ('2026-12-16', '09:00', '11:00', 'propuesta') returning id`);
const pc = await uno(`insert into public.visitas_propuestas (optimizacion_id, visita_id, hora_actual, hora_propuesta, caduca_en)
                      values ($1, $2, '09:00', '09:30', now() - interval '1 minute') returning id`, [opt2.id, v3.id]);
const pa = await uno(`insert into public.visitas_propuestas (optimizacion_id, visita_id, hora_actual, hora_propuesta, caduca_en)
                      values ($1, $2, '10:00', '09:00', now() + interval '1 hour') returning id`, [opt2.id, v4.id]);
await comoFuncion();
igual((await uno("select public.visitas_responder_propuesta($1, true) r", [pc.id])).r.estado, "caducada", "pasado el plazo, caduca");
igual((await uno("select public.visitas_responder_propuesta($1, true) r", [pa.id])).r.estado, "aceptada", "la otra acepta");
const cierre = (await uno("select public.visitas_cerrar_propuestas() r")).r;
igual(cierre, { caducadas: 0, sin_aplicar: 1 }, "sin pendientes en su optimización, la aceptada queda sin aplicar");
await comoServidor();
igual((await uno("select hora_inicio::text h from public.visitas_tecnicas where id = $1", [v4.id])).h, "10:00:00", "y mantiene su hora");
ok((await cuenta("select count(*)::int n from public.notificaciones_dashboard where titulo like 'Cambios de hora aceptados%'")) === 1, "con aviso para avisar al cliente");

const opt3 = await uno(`insert into public.visitas_optimizaciones (fecha, franja_inicio, franja_fin, resultado) values ('2026-12-17', '09:00', '11:00', 'propuesta') returning id`);
const v5 = await crear(datos({ fecha: "2026-12-17", hora_inicio: "09:00" }));
await comoServidor();
const pn = await uno(`insert into public.visitas_propuestas (optimizacion_id, visita_id, hora_actual, hora_propuesta, caduca_en)
                      values ($1, $2, '09:00', '10:00', now() + interval '1 hour') returning id`, [opt3.id, v5.id]);
await q("update public.visitas_tecnicas set estado = 'cancelada' where id = $1", [v5.id]);
await comoFuncion();
igual((await uno("select public.visitas_responder_propuesta($1, true) r", [pn.id])).r.estado, "anulada", "visita cancelada: la propuesta se anula");
igual((await uno("select public.visitas_responder_propuesta(gen_random_uuid(), true) r")).r, { ok: false, motivo: "no_existe" }, "una que no existe");

// ─── 6. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(KM_MAX_ROLLBACK));
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'visitas_config' and column_name = 'km_max_entre_visitas'"), 0,
  "la vuelta atrás del tope de km quita la columna");
await db.exec(adaptar(KM_MAX));
await db.exec(adaptar(KM_MAX_ROLLBACK));
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname like 'visitas%'"), 0,
  "la vuelta atrás quita todas las tablas");
igual(await cuenta("select count(*)::int n from cron.job where jobname like 'visitas%'"), 0, "y las tareas");
igual((await uno("select public.seccion_aviso('visita_nueva') s")).s, "dashboard", "y la sección de sus avisos");
igual((await uno("select 'visita_nueva' = any(tipos_al_momento) x from public.avisos_telegram_config")).x, false, "y Telegram");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from public.visitas_config"), 1, "y se vuelve a aplicar");

console.log(`test-visitas: ${comprobaciones} comprobaciones OK`);
