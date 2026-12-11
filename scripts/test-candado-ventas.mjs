// Candado de «Ventas» (supabase/migrations/20261210300000_candado_ventas.sql y 20261211100000_candado_clave_libre.sql)
// y sus vueltas atrás, encima de FactuGlass
// y ContaGlass, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica dos veces; las tablas son privadas; sin contraseña todo sigue como antes; solo el super admin la
// pone (y no se guarda en claro); con ella puesta, 'ventas' y 'contabilidad' se niegan a todos (super admin incluido)
// hasta escribirla en ESA sesión: permisos, RLS y funciones de los dos módulos; las demás secciones no cambian; fallos
// y espera tras cinco seguidos; cierre por inactividad, latido y tope; cierre a mano; cambio y retirada de la
// contraseña; minutos de inactividad; registro de accesos (quién lo lee y qué apunta); y la vuelta atrás.
// Del 11/12/2026: la contraseña admite cualquier carácter y cualquier largo (las de más de 72 bytes cuentan enteras), y
// ninguna función de Ventas, ContaGlass o el candado borra o actualiza sin WHERE (en Supabase, safeupdate lo rechaza
// en las peticiones del panel y PGlite no la tiene: por eso se mira el texto de las funciones).
// Las contraseñas de este fichero son inventadas para la prueba.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const PREVIAS = await Promise.all([
  "supabase/migrations/20261121100000_facturas.sql",
  "supabase/migrations/20261123100000_web_y_presupuestos.sql",
  "supabase/migrations/20261124100000_presupuestos_iva_incluido.sql",
  "supabase/migrations/20261124110000_trafico_web.sql",
  "supabase/migrations/20261124120000_logs_web.sql",
  "supabase/migrations/20261124173700_newsletter.sql",
  "supabase/migrations/20261125100000_rrss.sql",
  "supabase/migrations/20261130100000_web_asistente.sql",
  "supabase/migrations/20261130110000_trafico_rrss_solo_super_admin.sql",
  "supabase/migrations/20261130120000_web_asistente_mensaje.sql",
  "supabase/migrations/20261130140000_visitas_tecnicas.sql",
  "supabase/migrations/20261201100000_proyectos.sql",
  "supabase/migrations/20261209210000_facturas_solo_super_admin.sql",
  "supabase/migrations/20261210100000_ventas.sql",
  "supabase/migrations/20261210200000_contaglass.sql",
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261210300000_candado_ventas.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261210300000_candado_ventas_ROLLBACK.sql");
const LIBRE = await leer("supabase/migrations/20261211100000_candado_clave_libre.sql");
const ROLLBACK_LIBRE = await leer("supabase/rollbacks/20261211100000_candado_clave_libre_ROLLBACK.sql");
const sinAuditoria = (sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent, pgcrypto } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const cuenta = async (sql, params) => (await uno(sql, params)).n;

const SA = "11111111-1111-4111-8111-111111111111";
const VER = "22222222-2222-4222-8222-222222222222";
const EDITA = "33333333-3333-4333-8333-333333333333";
const STAFF = "44444444-4444-4444-8444-444444444444";
const sesion = (id) => id.replace(/^./, "a");
const otraSesion = (id) => id.replace(/^./, "b");
const CLAVE = "prueba-Candado-2026";
const CLAVE2 = "otra-Prueba-de-candado";

const comoUsuario = async (id, ses = sesion(id)) => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, role: "authenticated", session_id: ses })]);
  await q("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-forwarded-for": "203.0.113.7, 10.0.0.1", "user-agent": "Navegador de prueba" })]);
  await db.exec("set role authenticated");
};
const comoWeb = async () => {
  await db.exec("reset role");
  await q(`select set_config('request.jwt.claims', '{"role":"anon"}', false)`);
  await q("select set_config('request.headers', '{}', false)");
  await db.exec("set role anon");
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
const estado = async () => (await uno("select public.candado_estado() e")).e;
const desbloquear = async (clave) => (await uno("select public.candado_desbloquear($1) r", [clave])).r;
const lee = async (seccion) => (await uno("select public.can_read_section($1) p", [seccion])).p;
const edita = async (seccion) => (await uno("select public.can_edit_section($1) p", [seccion])).p;
const eventos = async (donde = "true") => {
  await comoServidor();
  return (await q(`select evento from private.candado_accesos where ${donde} order by id`)).rows.map((r) => r.evento);
};

// ─── 1. Se aplica (y dos veces) ─────────────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of PREVIAS) await aplicar(m);
await aplicar(MIGRACION);
await aplicar(MIGRACION);
await aplicar(LIBRE);
await aplicar(LIBRE);

// En Supabase las peticiones del panel llevan safeupdate: un DELETE o un UPDATE sin WHERE dentro de una función falla
// («DELETE requires a WHERE clause», lo que le salió al dueño al poner la contraseña el 11/12/2026).
const sinWhere = (await q(`select n.nspname || '.' || p.proname f, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname in ('public', 'private') and p.proname ~ '^(candado|ventas|conta)_'`)).rows.flatMap(({ f, prosrc }) =>
  [...prosrc.replace(/--[^\n]*/g, "").matchAll(/\b(?:delete\s+from|update)\s+(?:only\s+)?[a-z_]+\.[a-z_]+\b([^;]*);/gi)]
    .filter((m) => (/^delete/i.test(m[0]) || /^\s+(?:\w+\s+)?set\b/i.test(m[1])) && !/\bwhere\b/i.test(m[1]))
    .map((m) => `${f}: ${m[0].replace(/\s+/g, " ").slice(0, 80)}`));
igual(sinWhere, [], "ninguna función de Ventas, ContaGlass o el candado borra o actualiza sin WHERE");

const TABLAS = ["candado_ventas", "candado_desbloqueos", "candado_accesos"];
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private' and relname = any($1) and relrowsecurity", [TABLAS]),
  3, "las tres tablas, en el esquema privado y con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where schemaname = 'private' and tablename = any($1)", [TABLAS]), 0, "sin políticas: nadie las toca desde el panel");
igual(await cuenta("select count(*)::int n from information_schema.role_table_grants where table_schema = 'private' and table_name = any($1) and grantee in ('anon', 'authenticated', 'PUBLIC')", [TABLAS]),
  0, "ni permisos para la web o el panel");
igual(await cuenta("select count(*)::int n from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private' and c.relname = any($1) and not t.tgisinternal", [TABLAS]),
  0, "ni disparadores de la auditoría general");
igual(await uno("select hash, minutos_inactividad m from private.candado_ventas"), { hash: null, m: 15 }, "de partida, sin contraseña y con 15 minutos");

const usuarios = [[SA, "sa@example.com"], [VER, "ver@example.com"], [EDITA, "edita@example.com"], [STAFF, "staff@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}'), ('${otraSesion(id)}', '${id}')`).join(", ")};
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ${usuarios.slice(1).map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'contabilidad', true, false), ('${VER}', 'ventas', true, false),
    ('${EDITA}', 'contabilidad', true, true), ('${EDITA}', 'ventas', true, true), ('${EDITA}', 'proyectos', true, true),
    ('${STAFF}', 'dashboard', true, true), ('${STAFF}', 'proyectos', true, false);
`);

// ─── 2. Sin contraseña, todo como antes ─────────────────────────────────────
await comoUsuario(EDITA);
igual(await estado(), { hay_clave: false, abierto: true, minutos: 15, caduca: null, puede_configurar: false }, "sin contraseña: abierto");
ok(await lee("ventas") && await edita("contabilidad"), "quien tiene permiso entra como siempre");
igual(await cuenta("select count(*)::int n from public.ventas_config"), 1, "y lee FactuGlass");
ok((await uno("select public.conta_resumen() r")).r, "y ContaGlass");
igual(await desbloquear("lo que sea"), { ok: true }, "desbloquear sin contraseña puesta no hace nada");
igual((await uno("select public.candado_latido() l")).l, true, "y el latido dice que sigue abierto");
igual(await eventos(), [], "sin apuntar nada");
await comoWeb();
await falla(q("select public.candado_estado()"), /permission denied/, "la web (anon) no puede ni preguntar");
await falla(q("select public.candado_desbloquear('x')"), /permission denied/, "ni probar contraseñas");

// ─── 3. Ponerla: solo el super admin ────────────────────────────────────────
await comoUsuario(EDITA);
await falla(q("select public.candado_poner_clave($1)", [CLAVE]), /candado_solo_super_admin/, "quien no es super admin no la pone");
await falla(q("select * from private.candado_ventas"), /permission denied/, "ni lee la tabla");
await falla(q("select * from private.candado_accesos"), /permission denied/, "ni el registro");
await falla(q("select private.candado_abierto()"), /permission denied/, "ni llama a las piezas internas");
await comoUsuario(SA);
igual((await estado()).puede_configurar, true, "el super admin puede configurarlo");
await falla(q("select public.candado_poner_clave($1)", ["x".repeat(1001)]), /candado_clave_larga/, "solo hay un tope técnico de 1000 caracteres");
// Cualquier carácter y cualquier largo (dueño, 11/12/2026). Cada una se pone, abre en otra sesión y se quita.
const LARGA = "frase larga de prueba, con eñes y acentos: cañón, pingüino… ".repeat(4);
for (const [clave, que] of [["a", "de un solo carácter"], ["1234", "de cuatro cifras"], ["  con espacios  ", "con espacios delante y detrás"],
  ["ñÑ áé'\"\\ %_;-- €😀", "con eñes, acentos, comillas, símbolos y emojis"], [LARGA, "de más de 72 bytes"]]) {
  await comoUsuario(SA);
  igual((await uno("select public.candado_poner_clave($1) r", [clave])).r, { ok: true }, `vale una contraseña ${que}`);
  await comoUsuario(SA, otraSesion(SA));
  igual((await desbloquear(clave + "x")).ok, false, "otra parecida no abre");
  if (clave === LARGA) {
    igual((await desbloquear(clave.slice(0, -1))).ok, false, "la larga cuenta entera: sin su último carácter no abre");
    igual((await desbloquear(clave.slice(0, 40))).ok, false, "ni con solo el principio");
  } else if (clave.trim() !== clave) igual((await desbloquear(clave.trim())).ok, false, "los espacios cuentan");
  igual(await desbloquear(clave), { ok: true }, "y ella misma abre");
  await comoUsuario(SA);
  igual((await uno("select public.candado_poner_clave('', $1) r", [clave])).r, { ok: true }, "y se quita escribiéndola");
}
await comoServidor();
await db.exec("delete from private.candado_accesos; delete from private.candado_desbloqueos;");
await comoUsuario(SA);
igual((await uno("select public.candado_poner_clave($1) r", [CLAVE])).r, { ok: true }, "el super admin la pone");
await comoServidor();
const guardada = await uno("select hash, actualizado_por from private.candado_ventas");
ok(guardada.hash.startsWith("$2") && !guardada.hash.includes(CLAVE) && guardada.actualizado_por === SA, "se guarda su huella bcrypt, no la contraseña");
igual(await eventos(), ["clave_puesta"], "y queda apuntado");
await comoUsuario(SA);
const eSA = await estado();
ok(eSA.hay_clave && eSA.abierto && eSA.caduca, "quien la pone se queda con «Ventas» abierto");
ok(await lee("ventas") && await edita("contabilidad"), "y sigue entrando");

// ─── 4. Cerrado para todos los demás (y para otra sesión del mismo) ─────────
await comoUsuario(SA, otraSesion(SA));
igual(await estado(), { hay_clave: true, abierto: false, minutos: 15, caduca: null, puede_configurar: true }, "otra sesión del super admin: cerrado");
ok(!(await lee("ventas")) && !(await lee("contabilidad")) && !(await edita("ventas")), "ni el super admin entra sin escribirla");
ok(await lee("proyectos") && await lee("facturas"), "sus demás secciones no cambian");
await comoUsuario(EDITA);
ok(!(await lee("ventas")) && !(await edita("ventas")) && !(await lee("contabilidad")) && !(await edita("contabilidad")), "quien tiene permiso, tampoco");
ok(await lee("proyectos") && await edita("proyectos"), "Proyectos sigue abierto");
igual(await cuenta("select count(*)::int n from public.ventas_config"), 0, "la RLS no enseña FactuGlass");
igual(await cuenta("select count(*)::int n from public.conta_cuentas"), 0, "ni ContaGlass");
await falla(q("select public.conta_resumen()"), /conta_sin_permiso/, "las funciones de ContaGlass se niegan");
await falla(q("select public.ventas_guardar_documento(null, '{}'::jsonb)"), /ventas_sin_permiso/, "y las de FactuGlass");
igual((await uno("select public.ventas_resumen() r")).r, {}, "y el resumen de FactuGlass sale vacío");
ok((await q("select * from public.clientes")).rows.length >= 0, "los clientes (compartidos con Proyectos) se siguen leyendo");
igual((await uno("select public.candado_latido() l")).l, false, "el latido no abre nada");
await falla(q("select public.candado_anotar_exportacion('Diario 2026 (CSV)')"), /candado_cerrado/, "cerrado no se apuntan exportaciones");
await comoServidor();
igual((await uno("select public.has_section_permission($1, 'ventas', 'view') p", [EDITA])).p, false, "un proceso del servidor tampoco pasa por el permiso");
igual((await uno("select public.has_section_permission($1, 'proyectos', 'view') p", [EDITA])).p, true, "pero las demás secciones siguen igual");

// ─── 5. Abrir con la contraseña ─────────────────────────────────────────────
await comoUsuario(STAFF);
await falla(q("select public.candado_desbloquear($1)", [CLAVE]), /candado_sin_permiso/, "quien no tiene permiso en ninguno de los dos, ni sabiéndola");
await comoUsuario(EDITA, "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
await falla(q("select public.candado_desbloquear($1)", [CLAVE]), /candado_sin_sesion/, "una sesión que no existe no abre");
await comoUsuario(EDITA);
igual(await desbloquear("no-es-esta"), { ok: false, motivo: "clave", quedan: 4 }, "una contraseña mala no abre y dice cuántos intentos quedan");
ok(!(await lee("ventas")), "sigue cerrado");
igual(await desbloquear(CLAVE), { ok: true }, "la buena abre");
ok(await lee("ventas") && await edita("ventas") && await lee("contabilidad") && await edita("contabilidad"), "y vuelven sus permisos");
igual(await cuenta("select count(*)::int n from public.ventas_config"), 1, "FactuGlass se lee");
ok((await uno("select public.conta_resumen() r")).r, "ContaGlass responde");
const eEdita = await estado();
ok(eEdita.abierto && new Date(eEdita.caduca) > new Date(Date.now() + 14 * 60e3) && new Date(eEdita.caduca) < new Date(Date.now() + 16 * 60e3), "caduca a los 15 minutos");
await comoUsuario(EDITA, otraSesion(EDITA));
ok(!(await lee("ventas")), "en otra sesión suya (otro dispositivo) sigue cerrado");
await comoUsuario(VER);
ok(!(await lee("ventas")), "y para los demás usuarios");
igual(await desbloquear(CLAVE), { ok: true }, "cada uno la escribe en su sesión");
ok(await lee("ventas") && !(await edita("ventas")), "y recupera SU permiso, no más («Ver» no edita)");
await comoServidor();
const fila = await uno("select email, ip, user_agent, sesion_id from private.candado_accesos where evento = 'desbloqueo' and user_id = $1", [EDITA]);
igual(fila, { email: "edita@example.com", ip: "203.0.113.7", user_agent: "Navegador de prueba", sesion_id: sesion(EDITA) }, "el registro guarda quién, desde dónde y con qué sesión");
igual(await eventos(`user_id = '${EDITA}'`), ["intento_fallido", "desbloqueo"], "con el fallo y la apertura");

// ─── 6. Cierre por inactividad, latido y tope ───────────────────────────────
const retrasar = async (id, campo, intervalo) => {
  await comoServidor();
  await q(`update private.candado_desbloqueos set ${campo} = clock_timestamp() - $2::interval where sesion_id = $1`, [sesion(id), intervalo]);
};
await retrasar(EDITA, "ultima_actividad", "10 minutes");
await comoUsuario(EDITA);
ok(await lee("ventas"), "a los 10 minutos sin tocar nada sigue abierto");
igual((await uno("select public.candado_latido() l")).l, true, "el latido lo mantiene");
await comoServidor();
ok((await uno("select ultima_actividad > clock_timestamp() - interval '1 minute' reciente from private.candado_desbloqueos where sesion_id = $1", [sesion(EDITA)])).reciente, "y renueva la actividad");
await retrasar(EDITA, "ultima_actividad", "16 minutes");
await comoUsuario(EDITA);
ok(!(await lee("ventas")) && !(await edita("contabilidad")), "a los 16 minutos sin actividad se cierra solo");
igual((await estado()).abierto, false, "y el estado lo dice");
igual((await uno("select public.candado_latido() l")).l, false, "un latido tardío no lo reabre");
await q("select public.candado_bloquear('inactividad')");
igual((await eventos(`user_id = '${EDITA}'`)).at(-1), "cierre_automatico", "el panel lo apunta como cierre automático");
await comoUsuario(EDITA);
await q("select public.candado_bloquear('inactividad')");
igual((await eventos(`user_id = '${EDITA}' and evento = 'cierre_automatico'`)).length, 1, "una sola vez");
await comoUsuario(EDITA);
igual(await desbloquear(CLAVE), { ok: true }, "se vuelve a abrir con la contraseña");
await comoServidor();
await q("update private.candado_desbloqueos set tope = clock_timestamp() - interval '1 minute' where sesion_id = $1", [sesion(EDITA)]);
await comoUsuario(EDITA);
ok(!(await lee("ventas")), "pasado el tope de 12 horas se cierra aunque haya actividad");
igual(await desbloquear(CLAVE), { ok: true }, "y se abre otra vez");
await q("select public.candado_anotar_exportacion('  Factura A-12 (PDF)  ')");
await q("select public.candado_bloquear()");
ok(!(await lee("ventas")), "«Cerrar Ventas» lo cierra al momento");
igual((await eventos(`user_id = '${EDITA}'`)).slice(-3), ["desbloqueo", "exportacion", "bloqueo"], "y quedan la exportación y el cierre a mano");
await comoServidor();
igual((await uno("select detalle from private.candado_accesos where evento = 'exportacion'")).detalle, { que: "Factura A-12 (PDF)" }, "con lo que se exportó");

// ─── 7. Cinco fallos seguidos: a esperar ────────────────────────────────────
await comoUsuario(EDITA);
for (let i = 4; i >= 0; i--) igual(await desbloquear(`mala-${i}`), { ok: false, motivo: "clave", quedan: i }, `fallo, quedan ${i}`);
const espera = await desbloquear(CLAVE);
ok(espera.ok === false && espera.motivo === "espera" && espera.minutos >= 1 && espera.minutos <= 15, "al sexto intento hay que esperar, aunque sea la buena");
await desbloquear(CLAVE);
igual((await eventos(`user_id = '${EDITA}' and evento = 'bloqueo_por_intentos'`)).length, 1, "y se apunta una vez");
await comoUsuario(VER);
ok(await lee("ventas"), "los fallos de uno no cierran a los demás");
await comoServidor();
await q("update private.candado_accesos set en = en - interval '16 minutes' where user_id = $1 and evento = 'intento_fallido'", [EDITA]);
await comoUsuario(EDITA);
igual(await desbloquear(CLAVE), { ok: true }, "pasado el cuarto de hora, la buena abre");
igual(await desbloquear("otra-mala"), { ok: false, motivo: "clave", quedan: 4 }, "y tras un acierto la cuenta de fallos empieza de cero");

// ─── 8. Minutos de inactividad y registro ───────────────────────────────────
await comoUsuario(EDITA);
await falla(q("select public.candado_ajustar(5)"), /candado_solo_super_admin/, "los minutos solo los cambia el super admin");
await falla(q("select * from public.candado_accesos()"), /candado_solo_super_admin/, "y el registro solo lo ve él");
await comoUsuario(SA, otraSesion(SA));
await falla(q("select public.candado_ajustar(5)"), /candado_solo_super_admin/, "y con «Ventas» abierto en esa sesión");
await falla(q("select * from public.candado_accesos()"), /candado_solo_super_admin/, "lo mismo el registro");
await comoUsuario(SA);
await falla(q("select public.candado_ajustar(1)"), /candado_minutos/, "menos de 2 minutos no");
await falla(q("select public.candado_ajustar(500)"), /candado_minutos/, "ni más de 240");
await q("select public.candado_ajustar(5)");
igual((await estado()).minutos, 5, "el super admin los cambia");
await retrasar(VER, "ultima_actividad", "6 minutes");
await comoUsuario(VER);
ok(!(await lee("ventas")), "y el cierre automático usa los minutos nuevos");
await comoUsuario(SA);
const registro = (await q("select * from public.candado_accesos(500)")).rows;
ok(registro.length >= 15 && registro[0].id > registro.at(-1).id, "el super admin lee el registro, lo último primero");
igual(registro[0].evento, "ajuste", "con el cambio de minutos");
igual(registro[0].detalle, { minutos: 5 }, "y su detalle");
ok(registro.every((r) => r.email && r.en), "cada apunte con su usuario y su hora");
igual((await q("select * from public.candado_accesos(2)")).rows.length, 2, "se puede pedir por trozos");
igual((await q("select * from public.candado_accesos(50, $1)", [registro.at(-2).id])).rows.map((r) => r.id), [registro.at(-1).id], "y seguir desde un apunte");

// ─── 9. Cambiar y quitar la contraseña ──────────────────────────────────────
await comoUsuario(EDITA);
igual(await desbloquear(CLAVE), { ok: true }, "(EDITA abre)");
await comoUsuario(SA);
igual((await uno("select public.candado_poner_clave($1) r", [CLAVE2])).r, { ok: false, motivo: "clave", quedan: 4 }, "para cambiarla hay que escribir la actual");
igual((await uno("select public.candado_poner_clave($1, $2) r", [CLAVE2, "no-es"])).r, { ok: false, motivo: "clave", quedan: 3 }, "y bien");
igual((await uno("select public.candado_poner_clave($1, $2) r", [CLAVE2, CLAVE])).r, { ok: true }, "con la actual, se cambia");
ok((await estado()).abierto, "quien la cambia sigue dentro");
await comoUsuario(EDITA);
ok(!(await lee("ventas")), "los demás vuelven a quedar fuera");
igual((await desbloquear(CLAVE)).ok, false, "la antigua ya no vale");
igual(await desbloquear(CLAVE2), { ok: true }, "la nueva sí");
igual((await eventos("evento like 'clave_%'")), ["clave_puesta", "clave_cambiada"], "apuntado");
await comoServidor();
igual(await cuenta("select count(*)::int n from private.candado_accesos where detalle ->> 'donde' = 'cambio_de_clave'"), 2, "con los fallos al cambiarla");
await comoUsuario(SA);
igual((await uno("select public.candado_poner_clave('', $1) r", [CLAVE2])).r, { ok: true }, "el super admin la quita (con la actual)");
igual(await estado(), { hay_clave: false, abierto: true, minutos: 5, caduca: null, puede_configurar: true }, "sin contraseña: abierto");
await comoUsuario(VER);
ok(await lee("ventas") && await lee("contabilidad"), "y todos vuelven a entrar con su permiso");
igual((await eventos()).at(-1), "clave_quitada", "apuntado");
await comoUsuario(SA);
igual((await uno("select public.candado_poner_clave($1) r", [CLAVE])).r, { ok: true }, "y se puede volver a poner");

// ─── 10. La auditoría general no se entera de las contraseñas ───────────────
await comoServidor();
igual(await cuenta("select count(*)::int n from public.audit_log where tabla like 'candado%' or detalles::text like '%' || $1 || '%' or detalles::text like '%' || $2 || '%'", [CLAVE, CLAVE2]), 0,
  "ni la contraseña ni el candado pasan por la auditoría general");

// ─── 11. Vuelta atrás y reaplicación ────────────────────────────────────────
await db.exec(adaptar(ROLLBACK_LIBRE));
await comoUsuario(SA);
await falla(q("select public.candado_poner_clave('corta', $1)", [CLAVE]), /candado_clave_corta/, "la vuelta atrás de la contraseña libre devuelve el mínimo de 8 caracteres");
igual((await uno("select public.candado_poner_clave($1, $2) r", [CLAVE2, CLAVE])).r, { ok: true }, "y sigue pudiéndose cambiar (el borrado conserva su WHERE)");
await comoServidor();
igual(await cuenta("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and proname = 'candado_entrada'"), 0, "sin la pieza de las contraseñas largas");
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private' and relname = any($1)", [TABLAS]), 0, "la vuelta atrás quita las tablas");
igual(await cuenta("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and proname like 'candado\\_%'"), 0, "y las funciones");
await comoUsuario(EDITA, otraSesion(EDITA));
ok(await lee("ventas") && await edita("contabilidad"), "y los dos módulos vuelven a abrirse solo con el permiso");
await comoUsuario(STAFF);
ok(!(await lee("ventas")) && !(await lee("facturas")), "quien no lo tenía sigue sin él, y Facturas sigue siendo del super admin");
await aplicar(MIGRACION);
await aplicar(LIBRE);
await comoUsuario(EDITA);
igual(await estado(), { hay_clave: false, abierto: true, minutos: 15, caduca: null, puede_configurar: false }, "se vuelve a aplicar, sin contraseña");

console.log(`test-candado-ventas: ${comprobaciones} comprobaciones OK`);
