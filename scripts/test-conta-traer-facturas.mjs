// ContaGlass › «Traer facturas» (supabase/migrations/20261216201000_conta_traer_facturas.sql) y su vuelta atrás,
// encima de ContaGlass, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica dos veces; permisos (sin «Editar» no se lista ni se contabiliza; las funciones internas no se llaman
// desde fuera; la tabla de propuestas no se lee); la lista de facturas de proveedor pendientes con su propuesta
// (ajustes, historial, IA y aprendida), la marca «ya contabilizada» de lo que vino de ContaSOL; el asiento y el
// registro de IVA soportado de una factura recibida (gasto, IVA, proveedor nuevo con su NIF, retención, varios tipos de
// IVA, abono, factura que no cuadra), que no se contabiliza dos veces y que se aprende la cuenta del proveedor; las
// emitidas de FactuGlass con otra cuenta de ventas; y la vuelta atrás y su reaplicación.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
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
  "supabase/migrations/20261210100000_ventas.sql",
  "supabase/migrations/20261210200000_contaglass.sql",
  "supabase/migrations/20261211200100_importar_contasol_tandas.sql",
  "supabase/migrations/20261214100000_ventas_albaranes_factusol_editables.sql",
  "supabase/migrations/20261215100000_ventas_facturas_editables.sql",
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261216201000_conta_traer_facturas.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261216201000_conta_traer_facturas_ROLLBACK.sql");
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

// ─── 1. Se aplica (y dos veces) ─────────────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of PREVIAS) await aplicar(m);
await aplicar(MIGRACION);
await aplicar(MIGRACION);
igual(await uno("select raiz_proveedores, raiz_acreedores, cuenta_compras, cuenta_iva_soportado, cuenta_retenciones_practicadas, texto_factura_recibida from public.conta_config"),
  { raiz_proveedores: "400", raiz_acreedores: "410", cuenta_compras: "600", cuenta_iva_soportado: "472", cuenta_retenciones_practicadas: "4751", texto_factura_recibida: "S/ Fra." },
  "ajustes de las compras por defecto: 400, 410, 600, 472 y 4751");
igual((await uno("select instrumentada, activo from public.ia_funciones where funcion = 'conta-cuentas-ia'")), { instrumentada: true, activo: true }, "la función de IA sale en Costes");

const usuarios = [[VER, "ver@example.com"], [EDITA, "edita@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.user_roles (user_id, role) values ${usuarios.map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'contabilidad', true, false), ('${EDITA}', 'contabilidad', true, true), ('${EDITA}', 'ventas', true, true);
`);

// ─── 2. Datos: proveedores y facturas de proveedor ──────────────────────────
await comoServidor();
const prov = async (nombre, cif) => (await uno("insert into public.proveedores (nombre, cif) values ($1, $2) returning id", [nombre, cif])).id;
const pVid = await prov("Vidrios del Sur SL", "B11111111");
const pLuz = await prov("Eléctrica Levante SA", "A22222222");
const pGest = await prov("Gestoría Ejemplo SL", "B33333333");
const pMix = await prov("Ferretería Mixta SL", "B44444444");
const fac = async (proveedor_id, proveedor, cif, numero, fecha, subtotal, iva, total, extra = {}) =>
  (await uno(`insert into public.facturas (proveedor_id, proveedor, cif, numero_documento, fecha, subtotal, iva, total, retencion_irpf, retencion_irpf_pct, verificada, verificacion_origen)
              values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, 'manual') returning id`,
    [proveedor_id, proveedor, cif, numero, fecha, subtotal, iva, total, extra.ret ?? null, extra.retPct ?? null])).id;
const fVid = await fac(pVid, "Vidrios del Sur SL", "B11111111", "V-100", "2026-03-01", 1000, 210, 1210);
await q("insert into public.productos_factura (factura_id, nombre, cantidad, total, iva_pct) values ($1, 'Vidrio laminar 3+3', 10, 1000, 21)", [fVid]);
const fLuz = await fac(pLuz, "Eléctrica Levante SA", "A22222222", "L-7", "2026-03-02", 200, 42, 242);
const fGest = await fac(pGest, "Gestoría Ejemplo SL", "B33333333", "G-12", "2026-03-03", 100, 21, 106, { ret: 15, retPct: 15 });
const fMix = await fac(pMix, "Ferretería Mixta SL", "B44444444", "M-1", "2026-03-04", 300, 41, 341);
await q("insert into public.productos_factura (factura_id, nombre, cantidad, total, iva_pct) values ($1, 'Tornillería', 1, 200, 21), ($1, 'Libros técnicos', 1, 100, -0 + 4)", [fMix]);
const fMal = await fac(pVid, "Vidrios del Sur SL", "B11111111", "V-101", "2026-03-05", 500, 105, 700);
const fAbono = await fac(pVid, "Vidrios del Sur SL", "B11111111", "V-102", "2026-03-06", -100, -21, -121);
const fFuera = await fac(pVid, "Vidrios del Sur SL", "B11111111", "V-099", "2025-12-30", 10, 2.1, 12.1);
// Una factura de la luz que ya llegó a la contabilidad con ContaSOL (mismo número y NIF en el libro de IVA soportado).
const fLuzVieja = await fac(pLuz, "Eléctrica Levante SA", "A22222222", "L-6", "2026-02-02", 100, 21, 121);
await q("select set_config('conta.importando', '1', false)");
await q(`select public.conta_escribir_asiento(null, $1::jsonb, 'contasol', null, null)`, [JSON.stringify({
  fecha: "2026-02-02", concepto: "Fra. luz febrero", numero: 900,
  apuntes: [{ cuenta: "62800001", debe: 100 }, { cuenta: "47200000", debe: 21 }, { cuenta: "41000077", haber: 121 }],
  iva: { libro: "soportado", cuenta: "41000077", nombre: "Eléctrica Levante SA", nif: "A-22222222", factura: "L 6", lineas: [{ base: 100, iva_pct: 21 }] },
})]);
await q("update public.conta_cuentas set nif = 'A22222222', descripcion = 'Eléctrica Levante SA' where codigo = '41000077'");
await q("update public.conta_cuentas set descripcion = 'Electricidad' where codigo = '62800001'");
await q("select set_config('conta.importando', '', false)");

// ─── 3. Permisos ────────────────────────────────────────────────────────────
await comoUsuario(VER);
await falla(q("select public.conta_facturas_pendientes('2026-01-01', '2026-12-31')"), /conta_sin_permiso/, "con «Ver» no se lista");
await falla(q("select public.conta_contabilizar_facturas('[]'::jsonb)"), /conta_sin_permiso/, "ni se contabiliza");
await falla(q("select * from public.conta_propuestas_cuentas"), /permission denied/, "ni se leen las propuestas de la IA");
await comoUsuario(EDITA);
await falla(q("select public.conta_asiento_de_factura_recibida($1, null, null)", [fVid]), /permission denied/, "las funciones internas no se llaman desde fuera");
await falla(q("insert into public.conta_propuestas_cuentas (tipo, documento, cuenta) values ('recibida', '1', '600')"), /permission denied/, "ni se escriben propuestas");
await falla(q("select public.conta_facturas_pendientes('2026-12-31', '2026-01-01')"), /conta_traspaso_fechas/, "las fechas, en orden");
await falla(q("select public.conta_facturas_pendientes('2026-01-01', '2026-12-31', 'otras')"), /conta_tipo_factura/, "y un tipo que existe");

// ─── 4. La lista ────────────────────────────────────────────────────────────
const lista = async (tipo = "recibidas", desde = "2026-01-01", hasta = "2026-12-31") =>
  (await uno("select public.conta_facturas_pendientes($1, $2, $3) l", [desde, hasta, tipo])).l;
const porNumero = (l) => Object.fromEntries(l.map((x) => [x.numero, x]));
let l = porNumero(await lista());
igual(Object.keys(l), ["L-6", "V-100", "L-7", "G-12", "M-1", "V-101", "V-102"], "las de proveedor del periodo, sin asiento, de la más antigua a la más reciente");
ok(!l["V-099"], "la de otro periodo no sale");
igual(l["L-6"].ya_contabilizada, true, "la que ya llegó de ContaSOL sale marcada (mismo número y NIF, aunque se escriban distinto)");
igual(l["L-7"].ya_contabilizada, false, "las demás no");
igual([l["V-100"].cuenta_gasto, l["V-100"].origen_propuesta, l["V-100"].tercero_nuevo, l["V-100"].raiz_tercero], ["600", "ajustes", true, "400"],
  "sin nada más, compras (600) y proveedor nuevo en la 400");
igual([l["L-7"].cuenta_tercero, l["L-7"].cuenta_tercero_nombre, l["L-7"].tercero_nuevo], ["41000077", "Eléctrica Levante SA", false], "la luz ya tiene cuenta por su NIF (de ContaSOL)");
igual([l["L-7"].cuenta_gasto, l["L-7"].cuenta_gasto_nombre, l["L-7"].origen_propuesta], ["62800001", "Electricidad", "historial"], "y su gasto sale del historial");
igual([l["G-12"].base, l["G-12"].iva, l["G-12"].retencion, l["G-12"].total], [100, 21, 15, 106], "importes con la retención");
ok(/Vidrio laminar/.test(l["V-100"].resumen), "con un resumen de las líneas para saber qué es");

// La IA propone (lo escribe la Edge Function con service role).
await comoServidor();
await q("insert into public.conta_propuestas_cuentas (tipo, documento, cuenta, raiz_tercero, motivo, modelo) values ('recibida', $1, '623', '410', 'Servicios de gestoría', 'claude-sonnet-5-5')", [String(fGest)]);
await q("insert into public.conta_propuestas_cuentas (tipo, documento, cuenta, motivo) values ('recibida', $1, '629', 'No debería mandar: hay historial')", [String(fLuz)]);
await comoUsuario(EDITA);
l = porNumero(await lista());
igual([l["G-12"].cuenta_gasto, l["G-12"].origen_propuesta, l["G-12"].motivo, l["G-12"].raiz_tercero], ["623", "ia", "Servicios de gestoría", "410"],
  "la propuesta de la IA sale con su motivo y la raíz de acreedor");
igual(l["L-7"].origen_propuesta, "historial", "pero lo hecho antes con el proveedor manda sobre la IA");

// ─── 5. Contabilizar ────────────────────────────────────────────────────────
const contabilizar = async (items) => (await uno("select public.conta_contabilizar_facturas($1::jsonb) r", [JSON.stringify(items)])).r;
const apuntesDe = async (fid) => (await q(`select p.cuenta, p.debe::float, p.haber::float from public.conta_apuntes p join public.conta_asientos a on a.id = p.asiento_id
                                          where a.factura_id = $1 order by p.orden`, [fid])).rows;
let r = await contabilizar([
  { tipo: "recibida", id: String(fVid), cuenta_tercero: "400", cuenta_gasto: "600" },
  { tipo: "recibida", id: String(fGest), cuenta_tercero: "410", cuenta_gasto: "623" },
  { tipo: "recibida", id: String(fLuz), cuenta_tercero: "41000077", cuenta_gasto: "62800001" },
  { tipo: "recibida", id: String(fMix), cuenta_tercero: "400", cuenta_gasto: "602" },
  { tipo: "recibida", id: String(fMal), cuenta_tercero: "400", cuenta_gasto: "600" },
  { tipo: "recibida", id: String(fAbono), cuenta_tercero: "400", cuenta_gasto: "600" },
]);
igual(r.facturas, 5, "cinco contabilizadas");
igual(r.omitidos.map((o) => o.documento), ["V-101"], "y la que no cuadra, fuera con su motivo");
ok(/no da el total/.test(r.omitidos[0].motivo), "(la base más el IVA no da el total)");

const aVid = await uno("select ejercicio, concepto, origen, importe::float from public.conta_asientos where factura_id = $1", [fVid]);
igual(aVid, { ejercicio: 2026, concepto: "S/ Fra. V-100 Vidrios del Sur SL", origen: "facturas", importe: 1210 }, "el asiento de la factura de vidrio, de origen «facturas»");
igual(await apuntesDe(fVid), [{ cuenta: "60000000", debe: 1000, haber: 0 }, { cuenta: "47200000", debe: 210, haber: 0 }, { cuenta: "40000001", debe: 0, haber: 1210 }],
  "compras e IVA soportado al debe, el proveedor nuevo (400…01) al haber");
igual(await uno("select descripcion, nif, origen from public.conta_cuentas where codigo = '40000001'"), { descripcion: "Vidrios del Sur SL", nif: "B11111111", origen: "facturas" },
  "la cuenta del proveedor se crea con su nombre y su NIF");
let iva = await uno("select libro, cuenta, nombre, nif, factura, base::float, cuota::float, total::float, lineas, i.origen from public.conta_iva i join public.conta_asientos a on a.id = i.asiento_id where a.factura_id = $1", [fVid]);
igual(iva, { libro: "soportado", cuenta: "40000001", nombre: "Vidrios del Sur SL", nif: "B11111111", factura: "V-100", base: 1000, cuota: 210, total: 1210,
  lineas: [{ base: 1000, iva_pct: 21, cuota: 210, recargo_pct: 0, recargo: 0 }], origen: "facturas" }, "y su registro en el libro de IVA soportado");

igual(await apuntesDe(fGest), [{ cuenta: "62300000", debe: 100, haber: 0 }, { cuenta: "47200000", debe: 21, haber: 0 }, { cuenta: "41000078", debe: 0, haber: 106 },
  { cuenta: "47510000", debe: 0, haber: 15 }], "la gestoría: acreedor nuevo en la 410 (el siguiente libre) y la retención a la 4751");
igual((await uno("select retencion_pct::float, retencion::float, total::float from public.conta_iva i join public.conta_asientos a on a.id = i.asiento_id where a.factura_id = $1", [fGest])),
  { retencion_pct: 15, retencion: 15, total: 106 }, "con la retención en el libro");
igual((await apuntesDe(fLuz))[2], { cuenta: "41000077", debe: 0, haber: 242 }, "la luz, a la cuenta que ya tenía");
igual((await uno("select lineas from public.conta_iva i join public.conta_asientos a on a.id = i.asiento_id where a.factura_id = $1", [fMix])).lineas,
  [{ base: 100, iva_pct: 4, cuota: 4, recargo_pct: 0, recargo: 0 }, { base: 200, iva_pct: 21, cuota: 37, recargo_pct: 0, recargo: 0 }],
  "con líneas a dos tipos de IVA, una base por tipo (la última se lleva el redondeo)");
igual(await apuntesDe(fAbono), [{ cuenta: "60000000", debe: 0, haber: 100 }, { cuenta: "47200000", debe: 0, haber: 21 }, { cuenta: "40000001", debe: 121, haber: 0 }],
  "un abono, al revés y al mismo proveedor");

// Lo aprendido (proveedores es de Facturas, solo del super admin: se mira como servidor).
await comoServidor();
igual(await uno("select cuenta_contable, cuenta_gasto from public.proveedores where id = $1", [pGest]), { cuenta_contable: "41000078", cuenta_gasto: "62300000" },
  "el proveedor recuerda su cuenta y la de gasto");
igual(await cuenta("select count(*)::int n from public.conta_propuestas_cuentas where documento = $1", [String(fGest)]), 0, "y la propuesta de la IA se borra al usarla");
const fGest2 = await fac(pGest, "Gestoría Ejemplo SL", "B33333333", "G-13", "2026-04-03", 100, 21, 121);
await comoUsuario(EDITA);
l = porNumero(await lista());
igual([l["G-13"].cuenta_gasto, l["G-13"].origen_propuesta, l["G-13"].cuenta_tercero, l["G-13"].tercero_nuevo], ["62300000", "aprendida", "41000078", false],
  "la siguiente factura del mismo proveedor ya sale con sus cuentas");
ok(!l["V-100"] && !l["G-12"], "las contabilizadas ya no salen");
ok(l["V-101"], "la que no cuadró, sí");

r = await contabilizar([{ tipo: "recibida", id: String(fVid), cuenta_tercero: "400", cuenta_gasto: "600" }]);
igual([r.facturas, /ya estaba contabilizada/.test(r.omitidos[0].motivo)], [0, true], "no se contabiliza dos veces");
r = await contabilizar([{ tipo: "recibida", id: String(fGest2), cuenta_tercero: "570", cuenta_gasto: "623" }, { tipo: "recibida", id: String(fGest2), cuenta_tercero: "410", cuenta_gasto: "477" }]);
igual(r.facturas, 0, "ni con cuentas que no tocan");
ok(/grupo 4/.test(r.omitidos[0].motivo) && /grupo 6/.test(r.omitidos[1].motivo), "(el proveedor, del grupo 4; el gasto, del 6 o del 2)");
await comoServidor();
igual(await cuenta("select count(*)::int n from public.conta_asientos where factura_id = $1", [fGest2]), 0, "y sin dejar nada a medias");
await q("delete from public.facturas where id = $1", [fFuera]);

// ─── 6. Emitidas de FactuGlass ──────────────────────────────────────────────
await comoUsuario(EDITA);
const cli = await uno("insert into public.clientes (nombre, nif, codigo) values ('Carpintería Sol SL', 'B03000000', 12) returning id");
const doc = (await uno("select public.ventas_guardar_documento(null, $1::jsonb) id", [JSON.stringify({ tipo: "factura", fecha: "2026-05-02", cliente_id: cli.id,
  cliente_nombre: "Carpintería Sol SL", cliente_nif: "B03000000", lineas: [{ descripcion: "Colocación de mampara", cantidad: 1, precio: 100, iva_pct: 21 }] })])).id;
await q("select public.ventas_emitir_factura($1, '2026-05-02')", [doc]);
l = await lista("emitidas");
igual(l.length, 1, "las emitidas sin asiento");
igual([l[0].tercero, l[0].base, l[0].total, l[0].cuenta_ventas, l[0].origen_propuesta, l[0].tercero_nuevo], ["Carpintería Sol SL", 100, 121, null, "ajustes", true],
  "sin propuesta, las cuentas de Ajustes");
ok(/Colocación/.test(l[0].resumen), "con el resumen de sus líneas");
r = await contabilizar([{ tipo: "emitida", id: doc, cuenta_ventas: "705" }]);
igual(r, { facturas: 1, omitidos: [] }, "se contabiliza con la cuenta de ventas elegida");
igual((await q("select p.cuenta, p.debe::float, p.haber::float from public.conta_apuntes p join public.conta_asientos a on a.id = p.asiento_id where a.ventas_documento_id = $1 order by p.orden", [doc])).rows,
  [{ cuenta: "43000012", debe: 121, haber: 0 }, { cuenta: "70500000", debe: 0, haber: 100 }, { cuenta: "47700000", debe: 0, haber: 21 }],
  "cliente, prestación de servicios (705) e IVA repercutido");
igual((await lista("emitidas")).length, 0, "y ya no sale");
r = await contabilizar([{ tipo: "emitida", id: doc, cuenta_ventas: "705" }]);
igual(r.facturas, 0, "ni se pasa dos veces");

// ─── 7. Vuelta atrás ────────────────────────────────────────────────────────
await aplicar(ROLLBACK);
await aplicar(ROLLBACK);
igual(await cuenta("select count(*)::int n from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('conta_asientos', 'factura_id'), ('proveedores', 'cuenta_gasto'), ('conta_config', 'raiz_proveedores'))"), 0,
  "la vuelta atrás quita las columnas");
igual(await cuenta("select count(*)::int n from pg_proc where proname in ('conta_facturas_pendientes', 'conta_contabilizar_facturas')"), 0, "y las funciones");
igual(await cuenta("select count(*)::int n from public.conta_asientos where origen = 'manual' and concepto like 'S/ Fra.%'"), 5, "los asientos hechos se quedan, como manuales");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from pg_proc where proname = 'conta_facturas_pendientes'"), 1, "y se vuelve a aplicar");

console.log(`test-conta-traer-facturas: ${comprobaciones} comprobaciones en verde`);
