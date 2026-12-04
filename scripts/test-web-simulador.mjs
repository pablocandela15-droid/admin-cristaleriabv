// Simulador «Así quedará tu baño» (supabase/migrations/20261204235000_web_simulador.sql) y su vuelta atrás, encima del
// núcleo, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS y barrera de sesión; la web (anon) no lee nada; el panel ve los ajustes y
// las cifras con «Ver» en Contenido y los cambia con «Editar»; los CHECK; la reserva de la Edge Function (apagado,
// prueba, límites por visitante y día —también de fotos rechazadas—, por día y por gasto) y marcar; la función en
// Costes y la tarifa de los modelos de imagen; y la vuelta atrás y su reaplicación.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const MIGRACION = await leer("supabase/migrations/20261204235000_web_simulador.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261204235000_web_simulador_ROLLBACK.sql");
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
  await q("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-audit-source": "web-simulador" })]);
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
const OTRA = "b".repeat(64);
const reservar = async (ip = IP, prueba = false) => {
  await comoFuncion();
  return (await uno("select public.web_simulador_reservar($1, $2) r", [ip, prueba])).r;
};

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
await aplicar(MIGRACION);
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from public.web_simulador"), 1, "una sola fila de ajustes");
igual(await uno("select activo, modelo, calidad from public.web_simulador"), { activo: false, modelo: "gpt-image-2.6-sunburst", calidad: "high" },
  "arranca apagado, con el modelo de edición precisa y calidad alta");
for (const t of ["web_simulador", "web_simulador_peticiones"]) {
  ok((await uno("select relrowsecurity r from pg_class where oid = $1::regclass", [`public.${t}`])).r, `${t} con RLS`);
}
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename = 'web_simulador'"), 1,
  "y la barrera de sesión");
igual(await cuenta("select count(*)::int n from public.ia_funciones where funcion = 'web-simulador' and activo"), 1, "la función sale en Costes");
igual((await uno("select usd_por_m_input::float i, usd_por_m_output::float o from public.ia_precios where modelo = 'gpt-image-2.6-sunburst'")), { i: 8, o: 30 },
  "con la tarifa del modelo de imagen");

// ─── 2. Permisos ────────────────────────────────────────────────────────────
await db.exec(`
  insert into auth.users (id, email) values ('${VER}', 'ver@example.com'), ('${EDITA}', 'edita@example.com'), ('${STAFF}', 'staff@example.com');
  insert into auth.sessions (id, user_id) values ('${sesion(VER)}', '${VER}'), ('${sesion(EDITA)}', '${EDITA}'), ('${sesion(STAFF)}', '${STAFF}');
  insert into public.user_roles (user_id, role) values ('${VER}', 'staff'), ('${EDITA}', 'staff'), ('${STAFF}', 'staff');
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'web_contenido', true, false), ('${EDITA}', 'web_contenido', true, true), ('${STAFF}', 'web_fotos', true, true);
`);
await comoWeb();
await falla(q("select * from public.web_simulador"), /permission denied/, "la web (anon) no lee los ajustes");
await falla(q("select public.web_simulador_reservar($1, false)", [IP]), /permission denied/, "ni reserva");
await falla(q("select public.web_simulador_estado()"), /permission denied/, "ni ve el estado (lo da la función)");
await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.web_simulador"), 0, "sin permiso en Contenido no ve los ajustes");
await falla(q("select public.web_simulador_resumen()"), /permiso/, "ni las cifras");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.web_simulador"), 1, "con «Ver» sí");
ok((await uno("select public.web_simulador_resumen() r")).r.gasto_mes_usd !== undefined, "y las cifras");
await q("update public.web_simulador set activo = true");
await comoServidor();
igual((await uno("select activo from public.web_simulador")).activo, false, "con solo «Ver» no lo enciende");
await comoUsuario(EDITA);
await q("update public.web_simulador set activo = true, calidad = 'xhigh', catalogos = array['profiltek--catalogo-seleccion-2026-27']");
await comoServidor();
igual(await uno("select activo, calidad, catalogos, actualizado_por from public.web_simulador"),
  { activo: true, calidad: "xhigh", catalogos: ["profiltek--catalogo-seleccion-2026-27"], actualizado_por: EDITA }, "con «Editar» sí, y queda quién");
await comoUsuario(EDITA);
await falla(q("update public.web_simulador set calidad = 'low'"), /check/i, "calidad mínima: medium");
await falla(q("update public.web_simulador set max_imagenes_ip_dia = 0"), /check/i, "al menos 1 por visitante");
await falla(q("update public.web_simulador set modelo = 'x y'"), /check/i, "nombre de modelo válido");
await falla(q("insert into public.web_simulador_peticiones (ip_hash, resultado) values ($1, 'ok')", [IP]), /permission denied/, "el panel no apunta peticiones");

// ─── 3. Estado y reserva ────────────────────────────────────────────────────
await comoFuncion();
igual((await uno("select public.web_simulador_estado() r")).r, { activo: true, catalogos: ["profiltek--catalogo-seleccion-2026-27"] }, "estado para la web");
await comoServidor();
await q("update public.web_simulador set activo = false, max_imagenes_ip_dia = 2, max_imagenes_dia = 3");
igual(await reservar(), { ok: false, motivo: "apagado" }, "apagado no reserva");
igual(await cuenta("select count(*)::int n from public.web_simulador_peticiones"), 0, "ni apunta nada");
let r = await reservar(IP, true);
igual([r.ok, r.calidad, typeof r.id], [true, "xhigh", "number"], "la prueba del panel, aunque esté apagado");
await comoServidor();
await q("update public.web_simulador set activo = true");
r = await reservar();
igual([r.ok, r.modelo], [true, "gpt-image-2.6-sunburst"], "encendido: reserva con modelo y calidad");
await comoFuncion();
await q("select public.web_simulador_marcar($1, 'error')", [r.id]);
igual((await uno("select resultado from public.web_simulador_peticiones where id = $1", [r.id])).resultado, "error", "marcar como error");
await q("select public.web_simulador_marcar($1, 'ok')", [r.id]);
igual((await uno("select resultado from public.web_simulador_peticiones where id = $1", [r.id])).resultado, "error", "marcar solo admite error o rechazada");
ok((await reservar()).ok, "la segunda del visitante");
igual(await reservar(), { ok: false, motivo: "limite_ip" }, "la tercera, no (2 por visitante y día)");
ok((await reservar(OTRA)).ok, "otro visitante sí");
igual(await reservar("c".repeat(64)), { ok: false, motivo: "limite_dia" }, "pero hay tope al día para todos (3)");
// Fotos rechazadas: no gastan imagen y no cuentan como imagen, pero tienen su tope.
await comoServidor();
await q("delete from public.web_simulador_peticiones");
await q("update public.web_simulador set max_imagenes_ip_dia = 3, max_imagenes_dia = 100");
for (let i = 0; i < 6; i++) {
  const x = await reservar("d".repeat(64));
  ok(x.ok, `rechazada ${i + 1}: puede volver a intentar`);
  await comoFuncion();
  await q("select public.web_simulador_marcar($1, 'rechazada')", [x.id]);
}
igual(await reservar("d".repeat(64)), { ok: false, motivo: "limite_ip" }, "con muchas fotos rechazadas se para");
// Gasto del mes.
await comoServidor();
await q("delete from public.web_simulador_peticiones");
await q("update public.web_simulador set gasto_max_mes_usd = 1");
await q("insert into public.ia_uso (funcion, operacion, modelo, prompt_tokens, completion_tokens, llamadas, coste_usd) values ('web-simulador', 'otro', 'gpt-image-2.6-sunburst', 1, 1, 1, 1.2)");
igual(await reservar(), { ok: false, motivo: "limite_gasto" }, "al pasar el gasto del mes, para");
await comoUsuario(VER);
const res = (await uno("select public.web_simulador_resumen() r")).r;
igual([Number(res.gasto_mes_usd), res.hoy_limitadas], [1.2, 1], "las cifras cuentan gasto y limitadas");

// ─── 4. Vuelta atrás y reaplicación ─────────────────────────────────────────
await aplicar(ROLLBACK);
igual(await cuenta("select count(*)::int n from pg_class where relname in ('web_simulador', 'web_simulador_peticiones')"), 0, "la vuelta atrás quita las tablas");
igual(await cuenta("select count(*)::int n from pg_proc where proname like 'web_simulador%'"), 0, "y las funciones");
igual(await cuenta("select count(*)::int n from public.ia_uso where funcion = 'web-simulador'"), 1, "el gasto ya hecho se conserva");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from public.web_simulador"), 1, "se puede volver a aplicar");

console.log(`test-web-simulador: ${comprobaciones} comprobaciones OK`);
