// Claude en el gestor de gasto y en el centro de modelos (supabase/migrations/20261210300000_ia_claude.sql) y su
// vuelta atrás, encima del núcleo y del asistente de la web, contra un Postgres en memoria (PGlite). Nunca toca
// Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; las tarifas de Claude y el coste que calcula ia_registrar_uso con ellas
// (entrada, caché leída y escrita, salida); los claude-… son «de interés» y se pueden elegir en el centro de
// modelos; el cuadre con la factura de OpenAI da lo de Claude aparte; la lista diaria conserva y retira modelos
// de los dos proveedores con el aviso de cada uno; los textos
// informativos de cada función; el asistente de la web pasa a Claude solo si seguía con el modelo de serie; y la
// vuelta atrás (que respeta lo elegido a mano y el gasto registrado) y su reaplicación.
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
const MIGRACION = await leer("supabase/migrations/20261210300000_ia_claude.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261210300000_ia_claude_ROLLBACK.sql");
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
const sesion = (id) => id.replace(/^./, "a");
const comoUsuario = async (id) => {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, role: "authenticated", session_id: sesion(id), email: "sa@cristaleria.test" })]);
  await q("select set_config('request.headers', '{}', false)");
  await db.exec("set role authenticated");
};
const comoFuncion = async () => {
  await db.exec("reset role");
  await q(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`);
  await q("select set_config('request.headers', $1, false)", [JSON.stringify({ "x-audit-source": "ia-modelos-openai" })]);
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
const CLAUDE = ["claude-fable-5-2", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"];
const registrar = async (ids) => {
  await comoFuncion();
  return (await uno("select public.ia_modelos_registrar($1::jsonb) r", [JSON.stringify(ids.map((id) => ({ id })))])).r;
};
const codigo = async (f) => (await uno("select modelo_codigo c from public.ia_modelo_funcion where funcion = $1", [f]))?.c ?? null;

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
await aplicar(WEB);
await aplicar(ASISTENTE);
await comoServidor();
await db.exec(`
  insert into auth.users (id, email) values ('${SA}', 'sa@cristaleria.test');
  insert into auth.sessions (id, user_id) values ('${sesion(SA)}', '${SA}');
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@cristaleria.test');
`);
const codigoAntes = await codigo("analizar-peticion");
ok(codigoAntes && !codigoAntes.startsWith("claude-"), `antes, analizar-peticion dice su modelo de OpenAI: ${codigoAntes}`);
igual((await uno("select modelo from public.web_asistente where id = 1")).modelo, "gpt-5.4-mini", "el asistente arranca con el modelo de serie");

await aplicar(MIGRACION);
await aplicar(MIGRACION);

// ─── 2. Tarifas y coste de una llamada a Claude ─────────────────────────────
igual((await q("select modelo, usd_por_m_input::float i, usd_por_m_cached::float c, usd_por_m_cache_write::float w, usd_por_m_output::float o from public.ia_precios where modelo like 'claude-%' order by 1")).rows, [
  { modelo: "claude-fable-5-2", i: 8, c: 0.2, w: 10, o: 40 },
  { modelo: "claude-haiku-5-5", i: 0.1, c: 0.01, w: 0.125, o: 0.5 },
  { modelo: "claude-opus-5-5", i: 4, c: 0.2, w: 5, o: 20 },
  { modelo: "claude-sonnet-5-5", i: 2, c: 0.1, w: 2.5, o: 10 },
], "tarifas oficiales de Claude (entrada, caché leída, caché escrita, salida)");
await comoFuncion();
// 1.000.000 de entrada (200.000 leídos de caché y 100.000 escritos en caché) y 100.000 de salida con Haiku:
// 700.000×0,10 + 200.000×0,01 + 100.000×0,125 + 100.000×0,50 = 0,1345 $.
const uso = await uno("select coste_usd::float c, tarifado t from public.ia_registrar_uso('analizar-peticion', 'claude-haiku-5-5', 1000000, 100000, 0, 200000, 100000)");
igual(uso, { c: 0.1345, t: true }, "ia_registrar_uso valora la llamada con la tarifa de Claude, caché incluida");
const usoSonnet = await uno("select coste_usd::float c from public.ia_registrar_uso('analizar-peticion', 'claude-sonnet-5-5', 3500, 400)");
igual(usoSonnet.c, 0.011, "una respuesta de Sonnet: 3.500×2 + 400×10 por millón");

// El cuadre con la factura de OpenAI no mezcla lo de Claude: lo da aparte.
await q("select public.ia_registrar_uso('analizar-peticion', 'gpt-4.1-mini', 1000000, 0)");
await comoServidor();
await q("insert into public.openai_costes_diarios (fecha, project_id, line_item, usd) values ((now() at time zone 'utc')::date, 'proj_1', 'gpt-4.1-mini', 0.40)");
await comoUsuario(SA);
const cuadre = (await uno("select public.ia_cuadre_openai((now() at time zone 'utc')::date, (now() at time zone 'utc')::date) c")).c;
igual({ real: Number(cuadre.real_usd), registrado: Number(cuadre.registrado_usd), claude: Number(cuadre.registrado_claude_usd) },
  { real: 0.4, registrado: 0.4, claude: 0.1455 }, "lo registrado con OpenAI cuadra con su factura; lo de Claude (0,1345 + 0,011) va aparte");

// ─── 3. Los modelos de Claude en el centro de modelos ───────────────────────
await comoServidor();
igual((await q("select id from public.ia_modelos_disponibles where id like 'claude-%' and de_interes and retirado_en is null and primera_carga order by 1")).rows.map((r) => r.id),
  CLAUDE, "los cuatro modelos actuales, de interés y sin contar como «nuevos»");
igual(await cuenta("select count(*)::int n from public.notificaciones_dashboard where tipo like 'ia\\_modelo%'"), 0, "darlos de alta no avisa de nada");

// La lista diaria: los dos proveedores a la vez.
let r = await registrar(["gpt-4.1-mini", "gpt-5.4-mini", ...CLAUDE]);
igual(r.retirados, [], "con las dos listas no se retira nada");
// Sin clave de Claude la función conserva los suyos (combinarListas); si un día Claude deja de listar uno EN USO, avisa.
r = await registrar(["gpt-4.1-mini", "gpt-5.4-mini", ...CLAUDE, "claude-nuevo-6"]);
igual(r.nuevos, ["claude-nuevo-6"], "un modelo de Claude nuevo se detecta");
await comoServidor();
igual((await uno("select titulo from public.notificaciones_dashboard where tipo = 'ia_modelo_nuevo' order by created_at desc limit 1")).titulo,
  "Hay 1 modelo de IA nuevo", "y avisa sin decir que es de OpenAI");
r = await registrar(["gpt-4.1-mini", "gpt-5.4-mini", ...CLAUDE.filter((m) => m !== "claude-haiku-5-5")]);
ok(r.retirados.includes("claude-haiku-5-5") && r.en_uso_no_disponibles.includes("claude-haiku-5-5"), "un modelo de Claude en uso que deja de listarse se marca");
await comoServidor();
ok((await uno("select mensaje from public.notificaciones_dashboard where tipo = 'ia_modelo_retirado' and titulo like '%claude-haiku-5-5'")).mensaje.startsWith("Claude ya no lista claude-haiku-5-5"),
  "el aviso dice que es Claude quien ya no lo lista");
r = await registrar(["gpt-4.1-mini", "gpt-5.4-mini", ...CLAUDE]);
igual(r.vuelven, ["claude-haiku-5-5"], "y vuelve cuando se lista otra vez");

// El super admin elige un modelo de Claude para una función.
await comoUsuario(SA);
await q("update public.ia_modelo_funcion set modelo = 'claude-opus-5-5', modelo_respaldo = 'gpt-5.4-mini' where funcion = 'analizar-peticion'");
igual(await uno("select modelo, modelo_respaldo from public.ia_modelo_funcion where funcion = 'analizar-peticion'"),
  { modelo: "claude-opus-5-5", modelo_respaldo: "gpt-5.4-mini" }, "se puede elegir un modelo de Claude con respaldo de OpenAI");
await falla(q("update public.ia_modelo_funcion set modelo = 'claude-inventado' where funcion = 'analizar-peticion'"), /OpenAI o Claude/,
  "uno que no está en la lista se rechaza con un mensaje que nombra a los dos proveedores");
const centro = (await uno("select public.ia_modelos_centro(30) c")).c;
const sonnet = centro.disponibles.find((d) => d.id === "claude-sonnet-5-5");
igual({ interes: sonnet.de_interes, nuevo: sonnet.nuevo, entrada: Number(sonnet.usd_por_m_input), salida: Number(sonnet.usd_por_m_output) },
  { interes: true, nuevo: false, entrada: 2, salida: 10 }, "el centro de modelos enseña Claude con su precio");

// ─── 4. Texto informativo de cada función ───────────────────────────────────
await comoServidor();
ok((await codigo("analizar-peticion")).startsWith("claude-sonnet-5-5 "), "analizar-peticion: Sonnet");
igual(await uno("select centralizado, usa_herramientas, modelo from public.ia_modelo_funcion where funcion = 'chat-facturas'"),
  { centralizado: true, usa_herramientas: true, modelo: null }, "el chat de Facturas y Proyectos ya tiene fila (con herramientas) y ningún modelo elegido");
ok((await codigo("chat-facturas")).startsWith("claude-sonnet-5-5 "), "chat: Sonnet");
igual(await cuenta("select count(*)::int n from public.ia_modelo_funcion f where not exists (select 1 from public.ia_funciones x where x.funcion = f.funcion)"), 0,
  "ninguna fila sin su función en el catálogo");
igual(await cuenta("select count(*)::int n from public.ia_modelo_funcion where length(modelo_codigo) > 200"), 0, "los textos caben");

// ─── 5. Asistente de la web ─────────────────────────────────────────────────
igual((await uno("select modelo from public.web_asistente where id = 1")).modelo, "claude-sonnet-5-5", "el asistente de la web pasa a Sonnet");
igual((await uno("select column_default d from information_schema.columns where table_name = 'web_asistente' and column_name = 'modelo'")).d,
  "'claude-sonnet-5-5'::text", "y es el modelo de serie");
await q("update public.web_asistente set modelo = 'gpt-4.1-mini' where id = 1");
await aplicar(MIGRACION);
igual((await uno("select modelo from public.web_asistente where id = 1")).modelo, "gpt-4.1-mini", "un modelo elegido a mano no se pisa al reaplicar");
igual((await uno("select modelo from public.ia_modelo_funcion where funcion = 'analizar-peticion'")).modelo, "claude-opus-5-5", "ni el modelo elegido en el centro");

// ─── 6. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await q("update public.web_asistente set modelo = 'claude-sonnet-5-5' where id = 1");
await db.exec(adaptar(ROLLBACK));
await db.exec(adaptar(ROLLBACK));
igual((await uno("select modelo from public.web_asistente where id = 1")).modelo, "gpt-5.4-mini", "el asistente vuelve a su modelo de antes");
igual(await cuenta("select count(*)::int n from public.ia_modelo_funcion where funcion in ('chat-facturas', 'visitas-ia', 'web-simulador')"), 0, "se van las filas añadidas");
igual((await q("select modelo from public.ia_precios where modelo like 'claude-%' order by 1")).rows.map((x) => x.modelo), ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"],
  "se quedan las tarifas con gasto registrado o modelo elegido; la que nadie usó se va");
igual((await q("select id from public.ia_modelos_disponibles where id like 'claude-%' order by 1")).rows.map((x) => x.id), ["claude-opus-5-5"],
  "de la lista solo queda el modelo de Claude que sigue elegido");
igual((await uno("select de_interes d from public.ia_modelos_disponibles where id = 'claude-opus-5-5'")).d, false, "y Claude deja de ser «de interés»");
igual(await cuenta("select count(*)::int n from public.ia_uso where modelo like 'claude-%' and coste_usd is not null"), 2, "el gasto registrado se conserva con su coste");
await comoUsuario(SA);
const cuadreAntes = (await uno("select public.ia_cuadre_openai((now() at time zone 'utc')::date, (now() at time zone 'utc')::date) c")).c;
ok(!("registrado_claude_usd" in cuadreAntes) && Number(cuadreAntes.registrado_usd) === 0.5455, "el cuadre vuelve a sumarlo todo, como antes");
await comoServidor();
// analizar-peticion tiene un modelo elegido a mano: su texto vuelve, el modelo no se toca.
igual(await codigo("analizar-peticion"), codigoAntes, "el texto informativo vuelve al de antes");
igual((await uno("select modelo from public.ia_modelo_funcion where funcion = 'analizar-peticion'")).modelo, "claude-opus-5-5", "lo elegido a mano se respeta");

await aplicar(MIGRACION);
igual((await q("select id from public.ia_modelos_disponibles where id like 'claude-%' and de_interes order by 1")).rows.map((x) => x.id), CLAUDE, "se vuelve a aplicar");
igual((await uno("select modelo from public.web_asistente where id = 1")).modelo, "claude-sonnet-5-5", "con el asistente en Claude otra vez");

console.log(`test-ia-claude: ${comprobaciones} comprobaciones correctas.`);
