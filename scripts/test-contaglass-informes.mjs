// Informes de ContaGlass (supabase/migrations/20261216200000_contaglass_informes.sql) y su vuelta atrás, encima de
// ContaGlass, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica dos veces; permisos (la web no, sin la sección no, con «Ver» sí); el tipo deducido de los asientos
// importados (regularización, cierre y apertura); sumas y saldos por niveles, rangos de cuentas, saldo anterior y sin
// regularización ni cierre; saldos mensuales; diario por páginas con sus sumas; extracto con contrapartida; asientos
// descuadrados; y la vuelta atrás.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const MIGRACIONES = await Promise.all([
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
  "supabase/migrations/20261210100000_ventas.sql",
  "supabase/migrations/20261210200000_contaglass.sql",
  "supabase/migrations/20261211200100_importar_contasol_tandas.sql",
].map(leer));
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const MIGRACION = await leer("supabase/migrations/20261216200000_contaglass_informes.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261216200000_contaglass_informes_ROLLBACK.sql");
const sinAuditoria = (sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const filas = async (sql, params) => (await q(sql, params)).rows;

const VER = "22222222-2222-4222-8222-222222222222";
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

await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of MIGRACIONES) await aplicar(m);
await aplicar(MIGRACION);
await aplicar(MIGRACION);

const usuarios = [[VER, "ver@example.com"], [STAFF, "staff@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.user_roles (user_id, role) values ${usuarios.map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values ('${VER}', 'contabilidad', true, false), ('${STAFF}', 'dashboard', true, true);
`);

// ─── Datos: un ejercicio como los que llegan de ContaSOL (todo «normal») ─────
await comoServidor();
await db.exec(`
  select set_config('conta.importando', '1', false);
  insert into public.conta_ejercicios (ejercicio, inicio, fin) values (2025, '2025-01-01', '2025-12-31');
  insert into public.conta_cuentas (codigo, descripcion) values
    ('57200001', 'Banco Uno'), ('43000001', 'Cliente Uno'), ('43000002', 'Cliente Dos'), ('70000000', 'Ventas'),
    ('47700000', 'IVA repercutido'), ('62900000', 'Otros servicios'), ('10000000', 'Capital social'), ('12900000', 'Resultado del ejercicio');
`);
let n = 0;
async function asiento(fecha, concepto, apuntes) {
  n++;
  const { id } = await uno("insert into public.conta_asientos (ejercicio, numero, fecha, concepto, origen) values (2025, $1, $2, $3, 'contasol') returning id", [n, fecha, concepto]);
  let orden = 0;
  for (const [cuenta, debe, haber] of apuntes) {
    await q("insert into public.conta_apuntes (asiento_id, orden, ejercicio, fecha, cuenta, concepto, debe, haber) values ($1, $2, 2025, $3, $4, $5, $6, $7)",
      [id, ++orden, fecha, cuenta, concepto, debe, haber]);
  }
  return id;
}
const ap = await asiento("2025-01-01", "Asiento de apertura", [["57200001", 1000, 0], ["10000000", 0, 1000]]);
const f1 = await asiento("2025-01-15", "N/ Fra. 1", [["43000001", 121, 0], ["70000000", 0, 100], ["47700000", 0, 21]]);
const c1 = await asiento("2025-02-10", "Cobro N/ Fra. 1", [["57200001", 121, 0], ["43000001", 0, 121]]);
await asiento("2025-03-05", "Gestoría", [["62900000", 50, 0], ["57200001", 0, 50]]);
const mal = await asiento("2025-03-20", "N/ Fra. 2 (descuadrada)", [["43000002", 60, 0], ["70000000", 0, 50]]);
const reg = await asiento("2025-12-31", "Regularización", [["70000000", 150, 0], ["62900000", 0, 50], ["12900000", 0, 100]]);
await asiento("2025-12-31", "Asiento de cierre", [["10000000", 1000, 0], ["12900000", 100, 0], ["57200001", 0, 1061], ["43000002", 0, 60], ["47700000", 21, 0]]);
await q("select set_config('conta.importando', '', false)");

igual((await filas("select tipo from public.conta_tipos_asientos(2025) order by tipo")).map((r) => r.tipo),
  ["apertura", "cierre", "normal", "normal", "normal", "normal", "regularizacion"], "se reconocen apertura, regularización y cierre de lo importado");
igual(await filas("select public.conta_en_rango('43000001', '430', '430') a, public.conta_en_rango('57200001', '430', '470') b, public.conta_en_rango('6290', '6', '7') c, public.conta_en_rango('1', '', null) d"),
  [{ a: true, b: false, c: true, d: true }], "un rango de cuentas va por prefijos");

// ─── Permisos ───────────────────────────────────────────────────────────────
const LLAMADAS = [
  "select * from public.conta_saldos_cuentas(2025)", "select * from public.conta_saldos_mensuales(2025)", "select public.conta_diario(2025)",
  "select public.conta_extracto(2025, '430', '430')", "select * from public.conta_asientos_descuadrados(2025)",
];
await comoWeb();
for (const l of LLAMADAS) await falla(q(l), /permission denied/, `la web no: ${l}`);
await comoUsuario(STAFF);
for (const l of LLAMADAS) await falla(q(l), /conta_sin_permiso/, `sin la sección no: ${l}`);
await falla(q("select * from public.conta_tipos_asientos(2025)"), /permission denied/, "la de los tipos solo se usa por dentro");
await comoUsuario(VER);

// ─── Sumas y saldos ─────────────────────────────────────────────────────────
const saldos = async (args) => (await filas(`select nivel, cuenta, descripcion, anterior::float, debe::float, haber::float from public.conta_saldos_cuentas(${args})`));
let s = await saldos("2025, null, null, '430', '430', array[0, 3]");
igual(s, [
  { nivel: 3, cuenta: "430", descripcion: "Clientes", anterior: 0, debe: 181, haber: 181 },
  { nivel: 0, cuenta: "43000001", descripcion: "Cliente Uno", anterior: 0, debe: 121, haber: 121 },
  { nivel: 0, cuenta: "43000002", descripcion: "Cliente Dos", anterior: 0, debe: 60, haber: 60 },
], "de la 430 a la 430, la cuenta de grupo y sus auxiliares, en orden");
s = await saldos("2025, '2025-02-01', null, '572', '572', array[0], array['cierre']");
igual(s, [{ nivel: 0, cuenta: "57200001", descripcion: "Banco Uno", anterior: 1000, debe: 121, haber: 50 }], "con fecha de inicio, saldo anterior; sin el cierre");
s = await saldos("2025, null, null, '6', '7', array[1], array['regularizacion', 'cierre']");
igual(s.map((r) => [r.cuenta, r.debe - r.haber]), [["6", 50], ["7", -150]], "grupos 6 y 7 sin regularizar: el resultado se ve");
s = await saldos("2025, null, null, '6', '7', array[1]");
igual(s.map((r) => [r.cuenta, r.debe - r.haber]), [["6", 0], ["7", 0]], "con la regularización quedan a cero");
const todo = await saldos("2025, null, null, null, null, array[0], array['cierre']");
igual(Math.round(todo.reduce((t, r) => t + r.debe - r.haber, 0) * 100) / 100, 10, "el descuadre (10) se ve en el total");

// ─── Saldos mensuales ───────────────────────────────────────────────────────
const meses = await filas("select cuenta, mes, debe::float, haber::float from public.conta_saldos_mensuales(2025, '572', '572', 3, array['cierre'])");
igual(meses, [
  { cuenta: "572", mes: 0, debe: 1000, haber: 0 }, { cuenta: "572", mes: 2, debe: 121, haber: 0 }, { cuenta: "572", mes: 3, debe: 0, haber: 50 },
], "por meses, la apertura aparte (mes 0) y agrupado a 3 dígitos");

// ─── Diario ─────────────────────────────────────────────────────────────────
let d = (await uno("select public.conta_diario(2025, null, null, null, null, 2, 1) d")).d;
igual([d.total, d.debe, d.haber, d.asientos.map((a) => a.numero)], [7, 2623, 2613, [2, 3]], "el diario por páginas, con las sumas de todo");
igual(d.asientos[0].apuntes.map((a) => [a.cuenta, a.descripcion, Number(a.debe), Number(a.haber)]),
  [["43000001", "Cliente Uno", 121, 0], ["70000000", "Ventas", 0, 100], ["47700000", "IVA repercutido", 0, 21]], "cada asiento con sus apuntes en orden");
d = (await uno("select public.conta_diario(2025, '2025-02-01', '2025-03-31', 3, 4) d")).d;
igual(d.asientos.map((a) => a.id), [c1, (await uno("select id from public.conta_asientos where numero = 4")).id], "entre fechas y números");

// ─── Extracto ───────────────────────────────────────────────────────────────
const e = (await uno("select public.conta_extracto(2025, '430', '430', '2025-02-01') e")).e;
igual(e.cuentas.map((c) => [c.cuenta, c.descripcion, Number(c.anterior)]), [["43000001", "Cliente Uno", 121], ["43000002", "Cliente Dos", 0]], "cuentas del rango con su saldo anterior");
igual(e.apuntes.map((a) => [a.cuenta, a.numero, a.contrapartida]), [["43000001", 3, "57200001"], ["43000002", 5, "70000000"], ["43000002", 7, null]],
  "los apuntes desde esa fecha, cada uno con su contrapartida (ninguna si hay varias)");
const ef = (await uno("select public.conta_extracto(2025, '43000001', '43000001') e")).e;
igual(ef.apuntes.map((a) => a.contrapartida), [null, "57200001"], "la factura tiene dos cuentas enfrente: sin contrapartida");
await falla(q("select public.conta_extracto(2025, '', null)"), /conta_sin_cuenta/, "sin cuentas no hay extracto");

// ─── Descuadrados ───────────────────────────────────────────────────────────
igual((await filas("select id, numero, debe::float, haber::float, apuntes from public.conta_asientos_descuadrados(2025)")),
  [{ id: mal, numero: 5, debe: 60, haber: 50, apuntes: 2 }], "solo sale el asiento que no cuadra");
ok(ap && f1 && reg, "asientos de prueba");

// ─── Vuelta atrás ───────────────────────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK));
igual((await uno("select count(*)::int n from pg_proc where proname in ('conta_saldos_cuentas', 'conta_saldos_mensuales', 'conta_diario', 'conta_extracto', 'conta_asientos_descuadrados', 'conta_tipos_asientos', 'conta_en_rango')")).n,
  0, "la vuelta atrás quita las funciones");
igual((await uno("select count(*)::int n from public.conta_apuntes")).n, 19, "y no toca los datos");
await aplicar(MIGRACION);
ok((await uno("select count(*)::int n from pg_proc where proname = 'conta_extracto'")).n === 1, "y se vuelve a aplicar");

console.log(`test-contaglass-informes: ${comprobaciones} comprobaciones OK`);
