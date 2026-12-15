// ContaGlass, fase 1 (supabase/migrations/20261210200000_contaglass.sql) y su vuelta atrás, encima de las anteriores,
// contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS y barrera de sesión; la web (anon) no lee nada; con «Ver» se consulta y no
// se cambia; el plan de cuentas de partida y las cuentas auxiliares; los asientos (cuadre, cuentas, numeración por
// ejercicio, registro de IVA, cambio y borrado); el ejercicio cerrado; el mayor y el balance de sumas y saldos; el
// enlace con FactuGlass (asiento y registro de IVA de cada factura emitida, recargo, retención, rectificativas, desglose
// por familia, cobros y devoluciones contra caja o banco, cuentas de cliente creadas solas, no pasar dos veces, lo
// importado de Factusol fuera salvo que se pida); la importación de ContaSOL (repetible y sin llenar la auditoría);
// y la vuelta atrás y su reaplicación.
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
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261210200000_contaglass.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261210200000_contaglass_ROLLBACK.sql");
// La importación por tandas (más margen de tiempo y un índice para encontrar el asiento ya importado): va encima.
const TANDAS = await leer("supabase/migrations/20261211200100_importar_contasol_tandas.sql");
const ROLLBACK_TANDAS = await leer("supabase/rollbacks/20261211200100_importar_contasol_tandas_ROLLBACK.sql");
// Las facturas emitidas se editan en FactuGlass: su asiento se rehace al guardarlas.
const VENTAS_EDITABLES = [
  "supabase/migrations/20261214100000_ventas_albaranes_factusol_editables.sql",
  "supabase/migrations/20261215100000_ventas_facturas_editables.sql",
];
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
const VENTAS = "55555555-5555-4555-8555-555555555555";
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

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await db.exec(BASE);
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");
await db.exec(adaptar(NUCLEO));
for (const m of PREVIAS) await aplicar(m);
await aplicar(MIGRACION);
await aplicar(MIGRACION);
await aplicar(TANDAS);
await aplicar(TANDAS);
const margenImportar = async () => (await uno("select array_to_string(proconfig, ',') c from pg_proc where oid = 'public.conta_importar_contasol(jsonb)'::regprocedure")).c;
ok(/statement_timeout=45s/.test(await margenImportar()) && /search_path=public/.test(await margenImportar()), "importar de ContaSOL tiene 45 segundos (y conserva su search_path)");
igual((await uno("select indexdef d from pg_indexes where indexname = 'conta_asientos_contasol_idx'")).d.replace(/^.*USING /, ""), "btree (fecha, numero, diario) WHERE (origen = 'contasol'::text)",
  "y un índice para encontrar el asiento que ya llegó de ContaSOL");

const TABLAS = ["conta_config", "conta_ejercicios", "conta_cuentas", "conta_numeracion", "conta_asientos", "conta_apuntes", "conta_iva"];
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1) and relrowsecurity", [TABLAS]),
  TABLAS.length, "todas con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where tablename = 'conta_numeracion'"), 0, "el contador, sin políticas");
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename = any($1)", [TABLAS]), 6,
  "las del panel, con la barrera de sesión bloqueada");
igual((await q("select tablename t, cmd from pg_policies where tablename in ('conta_asientos', 'conta_apuntes', 'conta_iva', 'conta_ejercicios') and permissive = 'PERMISSIVE' order by 1")).rows.map((r) => r.cmd),
  ["SELECT", "SELECT", "SELECT", "SELECT"], "el diario, el IVA y los ejercicios solo se leen: se escriben con las funciones");
const auditadas = (await q(`select c.relname t, pg_get_triggerdef(t.oid) ~ 'conta_importando' cond from pg_trigger t join pg_class c on c.oid = t.tgrelid
                             where t.tgname = 'trg_auditoria' and c.relname like 'conta_%' order by 1`)).rows;
igual(auditadas.map((r) => r.t), ["conta_asientos", "conta_config", "conta_cuentas", "conta_iva"], "se auditan asientos, IVA, cuentas y ajustes; no los apuntes ni los contadores");
ok(auditadas.every((r) => r.cond), "y la auditoría se salta mientras se importa");
const cfg = await uno("select digitos, enlace_iva, enlace_desglose, raiz_clientes, cuenta_ventas, cuenta_iva_repercutido, cuenta_caja, cuenta_banco from public.conta_config");
igual(cfg, { digitos: 8, enlace_iva: true, enlace_desglose: "ninguno", raiz_clientes: "430", cuenta_ventas: "700", cuenta_iva_repercutido: "477", cuenta_caja: "570", cuenta_banco: "572" },
  "ajustes por defecto: 8 dígitos y las cuentas del Plan General");
const plan = await uno("select count(*)::int n, count(*) filter (where auxiliar)::int aux, count(*) filter (where origen = 'plan')::int plan from public.conta_cuentas");
ok(plan.n > 150 && plan.aux === 0 && plan.plan === plan.n, "el plan de partida tiene grupos y cuentas de tres dígitos, ninguna auxiliar");
igual((await uno("select descripcion from public.conta_cuentas where codigo = '477'")).descripcion, "Hacienda Pública, IVA repercutido", "con sus nombres");

// ─── 2. Usuarios ────────────────────────────────────────────────────────────
const usuarios = [[SA, "sa@example.com"], [VER, "ver@example.com"], [EDITA, "edita@example.com"], [STAFF, "staff@example.com"], [VENTAS, "ventas@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ${usuarios.slice(1).map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'contabilidad', true, false), ('${EDITA}', 'contabilidad', true, true), ('${EDITA}', 'ventas', true, true),
    ('${STAFF}', 'dashboard', true, true), ('${VENTAS}', 'ventas', true, true);
`);

// ─── 3. Permisos ────────────────────────────────────────────────────────────
const asientoDe = (fecha, concepto, apuntes, extra = {}) => JSON.stringify({ fecha, concepto, apuntes, ...extra });
const guardar = async (id, p) => (await uno("select public.conta_guardar_asiento($1, $2::jsonb) id", [id, p])).id;
const APERTURA = asientoDe("2026-01-01", "Aportación inicial", [{ cuenta: "572", debe: 3000 }, { cuenta: "102", haber: 3000 }]);

await comoWeb();
await falla(q("select * from public.conta_asientos"), /permission denied/, "la web (anon) no lee el diario");
await falla(q("select * from public.conta_cuentas"), /permission denied/, "ni el plan de cuentas");
await falla(q("select public.conta_resumen()"), /permission denied/, "ni el resumen");
await falla(q("select public.conta_importar_contasol('{}'::jsonb)"), /permission denied/, "ni importa");

await comoUsuario(STAFF);
igual((await q("select * from public.conta_cuentas")).rows, [], "sin la sección no se ve nada");
igual((await q("select * from public.conta_config")).rows, [], "ni los ajustes");
await falla(q("select public.conta_resumen()"), /conta_sin_permiso/, "ni el resumen");
await falla(q("insert into public.conta_cuentas (codigo, descripcion) values ('57000001', 'Caja 2')"), /row-level security/, "ni se crean cuentas");
await falla(guardar(null, APERTURA), /conta_sin_permiso/, "ni asientos");
await falla(q("select public.conta_traspasar_ventas('2026-01-01', '2026-12-31')"), /conta_sin_permiso/, "ni se traspasa");
await falla(q("select public.conta_escribir_asiento(null, $1::jsonb, 'manual', null, null)", [APERTURA]), /permission denied/, "y las funciones internas no se llaman desde fuera");

await comoUsuario(VER);
ok((await q("select * from public.conta_cuentas")).rows.length > 150, "con «Ver» se lee el plan");
igual((await uno("select public.conta_resumen() r")).r.asientos, 0, "y el resumen");
await falla(q("insert into public.conta_cuentas (codigo, descripcion) values ('57000001', 'Caja 2')"), /row-level security/, "pero no se crean cuentas");
igual((await q("update public.conta_config set cuenta_ventas = '705' returning id")).rows, [], "ni se cambian los ajustes");
await falla(guardar(null, APERTURA), /conta_sin_permiso/, "ni se guardan asientos");
await falla(q("insert into public.conta_asientos (ejercicio, numero, fecha) values (2026, 1, '2026-01-01')"), /permission denied/, "ni a mano");

// ─── 4. Plan de cuentas ─────────────────────────────────────────────────────
await comoUsuario(EDITA);
await falla(q("insert into public.conta_asientos (ejercicio, numero, fecha) values (2026, 1, '2026-01-01')"), /permission denied/, "ni con «Editar» se escribe el diario a mano");
await falla(q("insert into public.conta_cuentas (codigo, descripcion) values ('570000001', 'Larga')"), /conta_cuenta_larga/, "una cuenta no pasa de los dígitos del plan");
await falla(q("insert into public.conta_cuentas (codigo, descripcion) values ('57A', 'Mal')"), /check constraint/, "ni lleva letras");
const caja2 = await uno("insert into public.conta_cuentas (codigo, descripcion) values ('57000001', 'Caja de la tienda') returning auxiliar, origen");
igual(caja2, { auxiliar: true, origen: "panel" }, "con 8 dígitos es auxiliar, y del panel");
igual((await uno("insert into public.conta_cuentas (codigo, descripcion) values ('5720', 'Bancos en euros') returning auxiliar")).auxiliar, false, "con menos, de grupo");
igual((await uno("select public.conta_cuenta_completa('700') a, public.conta_cuenta_completa('430.12') b, public.conta_cuenta_completa('57000001') c")),
  { a: "70000000", b: "43000012", c: "57000001" }, "«700» es 70000000 y «430.12», 43000012");

// ─── 5. Asientos ────────────────────────────────────────────────────────────
// «572» y «102» no existían como auxiliares: hay que crearlas (a mano solo se apunta en cuentas que existen).
await falla(guardar(null, APERTURA), /conta_cuenta_no_existe/, "a mano, la cuenta auxiliar tiene que existir");
await q("insert into public.conta_cuentas (codigo, descripcion) values ('57200000', 'Banco'), ('10200000', 'Capital'), ('62900000', 'Otros servicios'), ('47200000', 'IVA soportado'), ('41000001', 'Gestoría Ejemplo SL')");
await falla(guardar(null, asientoDe("2026-01-01", "x", [{ cuenta: "572", debe: 100 }, { cuenta: "102", haber: 90 }])), /conta_asiento_descuadrado/, "un asiento descuadrado no entra");
await falla(guardar(null, asientoDe("2026-01-01", "x", [{ cuenta: "572", debe: 100 }])), /conta_asiento_incompleto/, "ni con un solo apunte");
await falla(guardar(null, asientoDe("2026-01-01", "x", [{ cuenta: "572", debe: 100, haber: 100 }, { cuenta: "102", haber: 0 }])), /conta_apunte_doble/, "ni un apunte en los dos lados");
await falla(guardar(null, asientoDe("2026-01-01", "x", [{ cuenta: "572", debe: 100 }, { cuenta: "99999999", haber: 100 }])), /conta_cuenta_no_existe/, "ni contra una cuenta que no existe");
await falla(guardar(null, asientoDe(null, "x", [])), /conta_asiento_sin_fecha/, "ni sin fecha");
igual(await cuenta("select count(*)::int n from public.conta_asientos"), 0, "y no queda nada a medias");
const a1 = await guardar(null, APERTURA);
let a = await uno("select ejercicio, numero, diario, fecha::text, concepto, origen, importe::float from public.conta_asientos where id = $1", [a1]);
igual(a, { ejercicio: 2026, numero: 1, diario: 1, fecha: "2026-01-01", concepto: "Aportación inicial", origen: "manual", importe: 3000 }, "el asiento 1 de 2026");
igual((await q("select orden, cuenta, debe::float, haber::float from public.conta_apuntes where asiento_id = $1 order by orden", [a1])).rows,
  [{ orden: 1, cuenta: "57200000", debe: 3000, haber: 0 }, { orden: 2, cuenta: "10200000", debe: 0, haber: 3000 }], "con sus dos apuntes, en cuentas completas");
igual((await uno("select inicio::text, fin::text, cerrado from public.conta_ejercicios where ejercicio = 2026")), { inicio: "2026-01-01", fin: "2026-12-31", cerrado: false },
  "y el ejercicio 2026 se crea solo, de enero a diciembre");

// Una factura recibida con su registro de IVA soportado.
const a2 = await guardar(null, asientoDe("2026-02-10", "Fra. gestoría", [
  { cuenta: "629", debe: 100, documento: "G-12" }, { cuenta: "472", debe: 21, documento: "G-12" }, { cuenta: "41000001", haber: 121, documento: "G-12" },
], { iva: { libro: "soportado", cuenta: "41000001", nombre: "Gestoría Ejemplo SL", nif: "B00000000", factura: "G-12", lineas: [{ base: 100, iva_pct: 21 }] } }));
igual((await uno("select numero from public.conta_asientos where id = $1", [a2])).numero, 2, "el asiento 2");
let iva = await uno("select libro, numero, fecha::text, cuenta, nombre, factura, base::float, cuota::float, total::float, lineas, origen from public.conta_iva where asiento_id = $1", [a2]);
igual(iva, { libro: "soportado", numero: 1, fecha: "2026-02-10", cuenta: "41000001", nombre: "Gestoría Ejemplo SL", factura: "G-12", base: 100, cuota: 21, total: 121,
  lineas: [{ base: 100, iva_pct: 21, cuota: 21, recargo_pct: 0, recargo: 0 }], origen: "manual" }, "con su registro 1 del libro de IVA soportado (la cuota se calcula sola)");

// Cambiarlo: mismos número y registro de IVA, apuntes nuevos.
await guardar(a2, asientoDe("2026-02-11", "Fra. gestoría enero", [
  { cuenta: "629", debe: 200 }, { cuenta: "472", debe: 42 }, { cuenta: "41000001", haber: 242 },
], { iva: { libro: "soportado", cuenta: "41000001", nombre: "Gestoría Ejemplo SL", factura: "G-12", lineas: [{ base: 200, iva_pct: 21 }] } }));
a = await uno("select numero, fecha::text, concepto, importe::float from public.conta_asientos where id = $1", [a2]);
igual(a, { numero: 2, fecha: "2026-02-11", concepto: "Fra. gestoría enero", importe: 242 }, "al cambiarlo conserva el número");
igual((await q("select numero, total::float, fecha::text from public.conta_iva where asiento_id = $1", [a2])).rows, [{ numero: 1, total: 242, fecha: "2026-02-11" }], "y su registro de IVA se actualiza, sin duplicarse");
// Sin «iva» en lo que se manda, el registro se queda; con «iva: null», se quita.
await guardar(a2, asientoDe("2026-02-12", "Fra. gestoría enero", [{ cuenta: "629", debe: 200 }, { cuenta: "472", debe: 42 }, { cuenta: "41000001", haber: 242 }]));
igual((await q("select fecha::text from public.conta_iva where asiento_id = $1", [a2])).rows, [{ fecha: "2026-02-12" }], "si no se manda el IVA, se queda (con la fecha nueva)");
await guardar(a2, asientoDe("2026-02-12", "Fra. gestoría enero", [{ cuenta: "629", debe: 200 }, { cuenta: "472", debe: 42 }, { cuenta: "41000001", haber: 242 }], { iva: null }));
igual(await cuenta("select count(*)::int n from public.conta_iva"), 0, "y con «iva: null» se quita");

// Otro ejercicio lleva su propia numeración.
const a3 = await guardar(null, asientoDe("2027-01-05", "Pago gestoría", [{ cuenta: "41000001", debe: 242 }, { cuenta: "572", haber: 242 }]));
igual((await uno("select ejercicio, numero from public.conta_asientos where id = $1", [a3])), { ejercicio: 2027, numero: 1 }, "2027 empieza en el 1");

// Punteo.
const apBanco = await uno("select id from public.conta_apuntes where asiento_id = $1 and cuenta = '57200000'", [a1]);
igual((await uno("select public.conta_puntear($1::uuid[], true) n", [[apBanco.id]])).n, 1, "se puntea un apunte");
ok((await uno("select punteado from public.conta_apuntes where id = $1", [apBanco.id])).punteado, "y queda punteado");
await comoUsuario(VER);
await falla(q("select public.conta_puntear($1::uuid[], false)", [[apBanco.id]]), /conta_sin_permiso/, "con «Ver» no se puntea");
await falla(q("select public.conta_borrar_asiento($1)", [a3]), /conta_sin_permiso/, "ni se borra");

// ─── 6. Mayor y sumas y saldos ──────────────────────────────────────────────
let ss = (await q("select cuenta, descripcion, debe::float, haber::float, saldo::float from public.conta_sumas_y_saldos(2026)")).rows;
igual(ss, [
  { cuenta: "10200000", descripcion: "Capital", debe: 0, haber: 3000, saldo: -3000 },
  { cuenta: "41000001", descripcion: "Gestoría Ejemplo SL", debe: 0, haber: 242, saldo: -242 },
  { cuenta: "47200000", descripcion: "IVA soportado", debe: 42, haber: 0, saldo: 42 },
  { cuenta: "57200000", descripcion: "Banco", debe: 3000, haber: 0, saldo: 3000 },
  { cuenta: "62900000", descripcion: "Otros servicios", debe: 200, haber: 0, saldo: 200 },
], "sumas y saldos de 2026, por cuenta");
ss = (await q("select cuenta, descripcion, saldo::float from public.conta_sumas_y_saldos(2026, null, null, 1)")).rows;
igual(ss, [{ cuenta: "1", descripcion: "Financiación básica", saldo: -3000 }, { cuenta: "4", descripcion: "Acreedores y deudores por operaciones comerciales", saldo: -200 },
  { cuenta: "5", descripcion: "Cuentas financieras", saldo: 3000 }, { cuenta: "6", descripcion: "Compras y gastos", saldo: 200 }], "y a un dígito, por grupos");
igual((await q("select cuenta from public.conta_sumas_y_saldos(2026, '2026-02-01', '2026-02-28')")).rows.map((r) => r.cuenta), ["41000001", "47200000", "62900000"], "o entre fechas");
let mayor = (await uno("select public.conta_mayor('41000001', 2026) m")).m;
igual([mayor.saldo_anterior, mayor.apuntes.length, mayor.apuntes[0].haber, mayor.apuntes[0].numero], [0, 1, 242, 2], "el mayor de la gestoría en 2026");
mayor = (await uno("select public.conta_mayor('572', 2026, '2026-02-01') m")).m;
igual([mayor.saldo_anterior, mayor.apuntes.length], [3000, 0], "el del banco desde febrero arrastra el saldo anterior");
await comoUsuario(STAFF);
await falla(q("select * from public.conta_sumas_y_saldos(2026)"), /conta_sin_permiso/, "sin la sección no hay balance");
await falla(q("select public.conta_mayor('572', 2026)"), /conta_sin_permiso/, "ni mayor");

// ─── 7. Ejercicio cerrado ───────────────────────────────────────────────────
await comoUsuario(EDITA);
await falla(q("select public.conta_guardar_ejercicio(2027, '2026-06-01', '2027-12-31', false)"), /conta_ejercicio_solapado/, "dos ejercicios no se pisan");
await falla(q("select public.conta_guardar_ejercicio(2027, '2027-02-01', '2027-12-31', false)"), /conta_ejercicio_con_asientos/, "ni dejan asientos fuera");
await q("select public.conta_guardar_ejercicio(2027, '2027-01-01', '2027-12-31', true)");
await falla(guardar(null, asientoDe("2027-03-01", "x", [{ cuenta: "572", debe: 1 }, { cuenta: "102", haber: 1 }])), /conta_ejercicio_cerrado/, "en un ejercicio cerrado no se añade");
await falla(guardar(a3, asientoDe("2027-01-06", "x", [{ cuenta: "41000001", debe: 242 }, { cuenta: "572", haber: 242 }])), /conta_ejercicio_cerrado/, "ni se cambia");
await falla(q("select public.conta_borrar_asiento($1)", [a3]), /conta_ejercicio_cerrado/, "ni se borra");
await falla(guardar(a2, asientoDe("2027-01-06", "x", [{ cuenta: "629", debe: 242 }, { cuenta: "41000001", haber: 242 }])), /conta_ejercicio_cerrado/, "ni se trae un asiento de otro año");
await q("select public.conta_guardar_ejercicio(2027, '2027-01-01', '2027-12-31', false)");
await q("select public.conta_borrar_asiento($1)", [a3]);
igual(await cuenta("select count(*)::int n from public.conta_apuntes where ejercicio = 2027"), 0, "reabierto, se borra con sus apuntes");
await falla(q("update public.conta_config set digitos = 10"), /conta_digitos_con_apuntes/, "los dígitos no se cambian con apuntes");
await falla(q("delete from public.conta_cuentas where codigo = '57200000'"), /foreign key/, "ni se borra una cuenta con apuntes");

// ─── 8. Enlace con FactuGlass ───────────────────────────────────────────────
const fpContado = await uno("insert into public.ventas_formas_pago (codigo, descripcion, efectivo) values ('CON', 'Contado', true) returning id");
const fpTransf = await uno("insert into public.ventas_formas_pago (codigo, descripcion) values ('TRA', 'Transferencia') returning id");
const famVid = await uno("insert into public.ventas_familias (codigo, descripcion, cuenta_ventas) values ('VID', 'Vidrio', '70000001') returning id");
const famMano = await uno("insert into public.ventas_familias (codigo, descripcion) values ('MO', 'Mano de obra') returning id");
const artVid = await uno("insert into public.ventas_articulos (codigo, descripcion, familia_id, precio) values ('V4', 'Vidrio 4 mm', $1, 20) returning id", [famVid.id]);
const artMo = await uno("insert into public.ventas_articulos (codigo, descripcion, familia_id, precio, cuenta_ventas) values ('MO', 'Colocación', $1, 30, '705') returning id", [famMano.id]);
const cli = await uno("insert into public.clientes (nombre, nif, codigo, poblacion) values ('Carpintería Sol SL', 'B03000000', 12, 'Crevillent') returning id");
const cliRe = await uno("insert into public.clientes (nombre, nif, recargo_equivalencia) values ('Tienda Luna', '00000000T', true) returning id");
const guardarDoc = async (id, doc) => (await uno("select public.ventas_guardar_documento($1, $2::jsonb) id", [id, JSON.stringify(doc)])).id;
const factura = async (fecha, datos, lineas) => {
  const id = await guardarDoc(null, { tipo: "factura", fecha, ...datos, lineas });
  await q("select public.ventas_emitir_factura($1, $2)", [id, fecha]);
  return id;
};
const apuntesDe = async (asiento) => (await q("select cuenta, debe::float, haber::float from public.conta_apuntes where asiento_id = $1 order by orden", [asiento])).rows;
const asientoDeDoc = async (doc) => uno("select id, ejercicio, numero, fecha::text, concepto, origen, importe::float from public.conta_asientos where ventas_documento_id = $1", [doc]);

// F1: 2 vidrios a 20 y 1 colocación a 30, IVA 21 %: base 70, IVA 14,70, total 84,70.
const f1 = await factura("2026-03-02", { cliente_id: cli.id, cliente_nombre: "Carpintería Sol SL", cliente_nif: "B03000000", forma_pago_id: fpTransf.id }, [
  { articulo_id: artVid.id, descripcion: "Vidrio 4 mm", cantidad: 2, precio: 20, iva_pct: 21 },
  { articulo_id: artMo.id, descripcion: "Colocación", cantidad: 1, precio: 30, iva_pct: 21 },
]);
// F2: con recargo de equivalencia y retención, a un cliente sin código.
const f2 = await factura("2026-03-05", { cliente_id: cliRe.id, cliente_nombre: "Tienda Luna", cliente_nif: "00000000T", recargo_equivalencia: true, retencion_pct: 15, forma_pago_id: fpContado.id }, [
  { descripcion: "Espejo a medida", cantidad: 1, precio: 100, iva_pct: 21 },
]);
// Un borrador y un presupuesto: no se traspasan.
const borrador = await guardarDoc(null, { tipo: "factura", fecha: "2026-03-06", cliente_nombre: "Mostrador", lineas: [{ descripcion: "x", cantidad: 1, precio: 10, iva_pct: 21 }] });
await guardarDoc(null, { tipo: "presupuesto", fecha: "2026-03-06", cliente_nombre: "Mostrador", lineas: [{ descripcion: "x", cantidad: 1, precio: 10, iva_pct: 21 }] });
// Cobros: F1 por transferencia (banco) y F2 al contado (caja).
const cobro1 = await uno("insert into public.ventas_cobros (documento_id, fecha, importe, forma_pago_id) values ($1, '2026-03-20', 84.7, $2) returning id", [f1, fpTransf.id]);
const totalF2 = (await uno("select total::float from public.ventas_documentos where id = $1", [f2])).total;
igual(totalF2, 111.2, "F2: 100 + 21 de IVA + 5,20 de recargo − 15 de retención = 111,20");
await q("insert into public.ventas_cobros (documento_id, fecha, importe) values ($1, '2026-03-05', $2)", [f2, totalF2]);

igual((await uno("select public.conta_resumen() r")).r.facturas_sin_traspasar, 2, "el resumen avisa de 2 facturas sin traspasar");
ok((await uno("select public.conta_resumen() r")).r.ejercicios.every((e) => Number(e.descuadre) === 0), "y dice que ningún ejercicio está descuadrado");
await comoUsuario(VENTAS);
await falla(q("select public.conta_traspasar_ventas('2026-03-01', '2026-03-31')"), /conta_sin_permiso/, "quien solo tiene FactuGlass no traspasa");
await falla(q("select public.conta_traspasar_factura($1)", [f1]), /conta_sin_permiso/, "ni una factura suelta");
igual((await q("select * from public.conta_traspasados($1::uuid[])", [[f1, f2]])).rows, [], "pero puede preguntar qué está traspasado (aún nada)");

await comoUsuario(EDITA);
await falla(q("select public.conta_traspasar_ventas('2026-03-31', '2026-03-01')"), /conta_traspaso_fechas/, "el rango de fechas tiene que estar bien");
await falla(q("select public.conta_traspasar_factura($1)", [borrador]), /conta_factura_no_emitida/, "un borrador no se traspasa");
let t = (await uno("select public.conta_traspasar_ventas('2026-03-01', '2026-03-31') r")).r;
igual(t, { facturas: 2, cobros: 2, omitidos: [] }, "traspaso de marzo: 2 facturas y 2 cobros");

let af1 = await asientoDeDoc(f1);
igual([af1.ejercicio, af1.numero, af1.fecha, af1.origen, af1.importe], [2026, 3, "2026-03-02", "factuglass", 84.7], "la factura 1 es el asiento 3, con su fecha");
igual(af1.concepto, "N/ Fra. A-2026-0001 Carpintería Sol SL", "con el concepto «N/ Fra.» + número + cliente");
igual(await apuntesDe(af1.id), [
  { cuenta: "43000012", debe: 84.7, haber: 0 }, { cuenta: "70000000", debe: 0, haber: 70 }, { cuenta: "47700000", debe: 0, haber: 14.7 },
], "cliente al debe; ventas e IVA repercutido al haber");
igual((await uno("select descripcion, nif, cliente_id, auxiliar, origen from public.conta_cuentas where codigo = '43000012'")),
  { descripcion: "Carpintería Sol SL", nif: "B03000000", cliente_id: cli.id, auxiliar: true, origen: "factuglass" }, "la cuenta del cliente se crea sola: 430 + su código");
igual((await uno("select cuenta_contable from public.clientes where id = $1", [cli.id])).cuenta_contable, "43000012", "y se apunta en su ficha");
iva = await uno("select libro, numero, fecha::text, cuenta, nombre, nif, factura, tipo_operacion, base::float, cuota::float, recargo::float, retencion::float, total::float, origen from public.conta_iva where asiento_id = $1", [af1.id]);
igual(iva, { libro: "repercutido", numero: 1, fecha: "2026-03-02", cuenta: "43000012", nombre: "Carpintería Sol SL", nif: "B03000000", factura: "A-2026-0001", tipo_operacion: "interior",
  base: 70, cuota: 14.7, recargo: 0, retencion: 0, total: 84.7, origen: "factuglass" }, "y su registro en el libro de IVA repercutido");

const af2 = await asientoDeDoc(f2);
const cuentaLuna = (await uno("select cuenta_contable c from public.clientes where id = $1", [cliRe.id])).c;
ok(/^430\d{5}$/.test(cuentaLuna) && cuentaLuna !== "43000012" && cuentaLuna !== "43000000", "un cliente sin código recibe la siguiente cuenta libre");
igual(await apuntesDe(af2.id), [
  { cuenta: cuentaLuna, debe: 111.2, haber: 0 }, { cuenta: "47300000", debe: 15, haber: 0 }, { cuenta: "70000000", debe: 0, haber: 100 },
  { cuenta: "47700000", debe: 0, haber: 21 }, { cuenta: "47700000", debe: 0, haber: 5.2 },
], "con recargo y retención: la retención al debe (473) y el recargo al haber");
igual((await uno("select base::float, cuota::float, recargo::float, retencion::float, total::float from public.conta_iva where asiento_id = $1", [af2.id])),
  { base: 100, cuota: 21, recargo: 5.2, retencion: 15, total: 111.2 }, "y en el libro de IVA, con su recargo y su retención");

const ac1 = await uno("select id, concepto, fecha::text from public.conta_asientos where ventas_cobro_id = $1", [cobro1.id]);
igual([ac1.concepto, ac1.fecha], ["Cobro N/ Fra. A-2026-0001 Carpintería Sol SL", "2026-03-20"], "el cobro, con su concepto y su fecha");
igual(await apuntesDe(ac1.id), [{ cuenta: "57200000", debe: 84.7, haber: 0 }, { cuenta: "43000012", debe: 0, haber: 84.7 }], "por transferencia: banco al debe, cliente al haber");
const ac2 = await uno("select a.id from public.conta_asientos a join public.ventas_cobros c on c.id = a.ventas_cobro_id where c.documento_id = $1", [f2]);
igual(await apuntesDe(ac2.id), [{ cuenta: "57000000", debe: 111.2, haber: 0 }, { cuenta: cuentaLuna, debe: 0, haber: 111.2 }], "al contado: caja al debe");
igual((await uno("select public.conta_mayor($1, 2026) m", ["43000012"])).m.apuntes.map((x) => x.debe - x.haber), [84.7, -84.7], "y el mayor del cliente queda saldado");

// No se pasa dos veces.
t = (await uno("select public.conta_traspasar_ventas('2026-01-01', '2026-12-31') r")).r;
igual(t, { facturas: 0, cobros: 0, omitidos: [] }, "al repetir el traspaso no se pasa nada dos veces");
await comoUsuario(VENTAS);
const tras = (await q("select documento_id, ejercicio, numero from public.conta_traspasados($1::uuid[]) order by numero", [[f1, f2, borrador]])).rows;
igual(tras, [{ documento_id: f1, ejercicio: 2026, numero: 3 }, { documento_id: f2, ejercicio: 2026, numero: 4 }], "FactuGlass sabe qué facturas están traspasadas y a qué asiento");
igual((await q("select cobros_pendientes from public.conta_traspasados($1::uuid[])", [[f1, f2]])).rows.map((r) => r.cobros_pendientes), [0, 0], "y que no les quedan cobros por pasar");
await comoUsuario(STAFF);
igual((await q("select * from public.conta_traspasados($1::uuid[])", [[f1]])).rows, [], "sin ninguna de las dos secciones, no");

// Borrar el asiento deja la factura lista para pasarla otra vez; y con desglose por familia o por artículo.
await comoUsuario(EDITA);
await q("select public.conta_borrar_asiento($1)", [af1.id]);
igual(await cuenta("select count(*)::int n from public.conta_iva where factura = 'A-2026-0001'"), 0, "al borrar el asiento se va su registro de IVA");
await q("update public.conta_config set enlace_desglose = 'familia'");
const nuevo = (await uno("select public.conta_traspasar_factura($1) id", [f1])).id;
igual(await apuntesDe(nuevo), [
  { cuenta: "43000012", debe: 84.7, haber: 0 }, { cuenta: "70000000", debe: 0, haber: 30 }, { cuenta: "70000001", debe: 0, haber: 40 }, { cuenta: "47700000", debe: 0, haber: 14.7 },
], "por familia: el vidrio a su cuenta y la mano de obra (sin cuenta) a la general");
igual((await uno("select public.conta_traspasar_factura($1) id", [f1])).id, nuevo, "pedirlo otra vez devuelve el mismo asiento");
await q("select public.conta_borrar_asiento($1)", [nuevo]);
await q("update public.conta_config set enlace_desglose = 'articulo'");
const porArticulo = (await uno("select public.conta_traspasar_factura($1) id", [f1])).id;
igual((await apuntesDe(porArticulo)).slice(1, 3), [{ cuenta: "70500000", debe: 0, haber: 30 }, { cuenta: "70000001", debe: 0, haber: 40 }],
  "por artículo: la colocación a la 705 del artículo y el vidrio a la de su familia");
await q("update public.conta_config set enlace_desglose = 'ninguno', cuenta_devoluciones = '708'");

// Rectificativa (en negativo) y devolución de un cobro: los apuntes van al otro lado.
const r1 = (await uno("select public.ventas_rectificar($1, 'Error en el precio') id", [f1])).id;
await q("select public.ventas_emitir_factura($1, '2026-04-01')", [r1]);
const totalR = (await uno("select total::float, base_imponible::float base from public.ventas_documentos where id = $1", [r1]));
igual([totalR.total, totalR.base], [-84.7, -70], "la rectificativa es la factura en negativo");
const dev = await uno("insert into public.ventas_cobros (documento_id, fecha, importe, forma_pago_id) values ($1, '2026-04-02', -84.7, $2) returning id", [r1, fpContado.id]);
t = (await uno("select public.conta_traspasar_ventas('2026-04-01', '2026-04-30') r")).r;
igual(t, { facturas: 1, cobros: 1, omitidos: [] }, "traspaso de abril: la rectificativa y su devolución");
const ar = await asientoDeDoc(r1);
igual(await apuntesDe(ar.id), [
  { cuenta: "43000012", debe: 0, haber: 84.7 }, { cuenta: "70800000", debe: 70, haber: 0 }, { cuenta: "47700000", debe: 14.7, haber: 0 },
], "la rectificativa: cliente al haber, devoluciones de ventas e IVA al debe");
igual((await uno("select base::float, cuota::float, total::float from public.conta_iva where asiento_id = $1", [ar.id])), { base: -70, cuota: -14.7, total: -84.7 }, "y en el libro de IVA, en negativo");
const ad = await uno("select id from public.conta_asientos where ventas_cobro_id = $1", [dev.id]);
igual(await apuntesDe(ad.id), [{ cuenta: "57000000", debe: 0, haber: 84.7 }, { cuenta: "43000012", debe: 84.7, haber: 0 }], "la devolución: caja al haber y cliente al debe");
igual((await uno("select coalesce(sum(debe - haber), 0)::float d from public.conta_apuntes")).d, 0, "y todo el diario sigue cuadrado");

// Solo facturas, sin cobros; y lo importado de Factusol, solo si se pide.
const f3 = await factura("2026-05-04", { cliente_id: cli.id, cliente_nombre: "Carpintería Sol SL", cliente_nif: "B03000000" }, [{ descripcion: "Cristal", cantidad: 1, precio: 50, iva_pct: 21 }]);
await q("insert into public.ventas_cobros (documento_id, fecha, importe) values ($1, '2026-05-05', 60.5)", [f3]);
t = (await uno("select public.conta_traspasar_ventas('2026-05-01', '2026-05-31', true, false) r")).r;
igual(t, { facturas: 1, cobros: 0, omitidos: [] }, "se puede traspasar solo las facturas");
igual((await q("select cobros_pendientes from public.conta_traspasados($1::uuid[])", [[f3]])).rows.map((r) => r.cobros_pendientes), [1], "FactuGlass ve que a esa factura le falta un cobro por pasar");
igual((await uno("select public.conta_resumen() r")).r.cobros_sin_traspasar, 1, "y el resumen avisa del cobro que falta");
igual((await uno("select public.conta_traspasar_factura($1) id", [f3])).id, (await asientoDeDoc(f3)).id, "«Pasar a ContaGlass» en la factura pasa también sus cobros");
igual(await cuenta("select count(*)::int n from public.conta_asientos a join public.ventas_cobros c on c.id = a.ventas_cobro_id where c.documento_id = $1", [f3]), 1, "(su cobro ya tiene asiento)");

// Editar una factura emitida que ya está en ContaGlass rehace su asiento (mismo número) y su registro de IVA.
for (const m of VENTAS_EDITABLES) await aplicar(await leer(m));
await comoUsuario(EDITA);
const af3 = await asientoDeDoc(f3);
await guardarDoc(f3, { cliente_id: cli.id, cliente_nombre: "Carpintería Sol SL", cliente_nif: "B03000000", lineas: [{ descripcion: "Cristal", cantidad: 2, precio: 50, iva_pct: 21 }] });
const af3b = await asientoDeDoc(f3);
igual([af3b.id, af3b.numero, af3b.fecha, af3b.importe], [af3.id, af3.numero, af3.fecha, 121], "al editar una factura emitida ya traspasada, su asiento se rehace con el total nuevo");
igual(await apuntesDe(af3b.id), [{ cuenta: "43000012", debe: 121, haber: 0 }, { cuenta: "70000000", debe: 0, haber: 100 }, { cuenta: "47700000", debe: 0, haber: 21 }],
  "con los apuntes nuevos");
igual((await uno("select base::float, cuota::float, total::float from public.conta_iva where asiento_id = $1", [af3b.id])), { base: 100, cuota: 21, total: 121 }, "y su IVA");
igual((await uno("select estado_cobro ec from public.ventas_documentos where id = $1", [f3])).ec, "parcial", "lo cobrado (60,50) ya no llega al total nuevo: queda parcial");
igual((await uno("select coalesce(sum(debe - haber), 0)::float d from public.conta_apuntes")).d, 0, "y el diario sigue cuadrado");

await comoServidor();
await q("select set_config('ventas.importando', '1', false)");
const imp = await uno(`insert into public.ventas_documentos (tipo, serie, ejercicio, numero, fecha, estado, cliente_nombre, base_imponible, cuota_iva, total, desglose, origen)
                       values ('factura', 'A', 2025, 77, '2025-06-01', 'emitida', 'Cliente de Factusol', 100, 21, 121, '[{"iva_pct":21,"base":100,"cuota":21,"recargo_pct":0,"recargo":0}]', 'factusol') returning id`);
await q("select set_config('ventas.importando', '', false)");
await comoUsuario(EDITA);
t = (await uno("select public.conta_traspasar_ventas('2025-01-01', '2025-12-31') r")).r;
igual(t, { facturas: 0, cobros: 0, omitidos: [] }, "lo importado de Factusol no se traspasa (ya está en la contabilidad de entonces)");
t = (await uno("select public.conta_traspasar_ventas('2025-01-01', '2025-12-31', true, true, true) r")).r;
igual(t.facturas, 1, "salvo que se pida");
const ai = await asientoDeDoc(imp.id);
igual([ai.ejercicio, ai.concepto], [2025, "N/ Fra. A-000077 Cliente de Factusol"], "con el número como en Factusol, y en su ejercicio");
igual((await apuntesDe(ai.id))[0], { cuenta: "43000000", debe: 121, haber: 0 }, "y sin cliente enlazado va a «Clientes varios»");

// Si la factura se borra en FactuGlass (no pasa con las emitidas, pero sí al deshacer una importación), el asiento se queda suelto.
await comoServidor();
await q("select set_config('ventas.importando', '1', false)");
await q("delete from public.ventas_documentos where id = $1", [imp.id]).catch(() => {});
await q("select set_config('ventas.importando', '', false)");

// ─── 9. Importación de ContaSOL ─────────────────────────────────────────────
await comoUsuario(EDITA);
const auditoriaAntes = await (async () => { await comoServidor(); const n = await cuenta("select count(*)::int n from public.audit_log where tabla like 'conta_%'"); await comoUsuario(EDITA); return n; })();
const LOTE = {
  digitos: 8,
  ejercicios: [{ ejercicio: 2021, inicio: "2021-01-01", fin: "2021-12-31" }],
  cuentas: [
    { codigo: "430", descripcion: "CLIENTES (DE CONTASOL)" },
    { codigo: "43000012", descripcion: "Otro nombre en ContaSOL", nif: "B03000000" },
    { codigo: "43000500", descripcion: "Cliente Antiguo SL", nif: "B99999999", poblacion: "Elche", telefono: "600000000" },
    { codigo: "70000000", descripcion: "Ventas de mercaderías" },
    { codigo: "47700000", descripcion: "H.P. IVA repercutido" },
    { codigo: "MAL", descripcion: "No es una cuenta" },
  ],
  asientos: [
    { diario: 1, numero: 1, fecha: "2021-01-15", concepto: "N/ Fra. 1", apuntes: [
      { cuenta: "43000500", debe: 121, concepto: "N/ Fra. 1", documento: "1", contrapartida: "70000000" },
      { cuenta: "70000000", haber: 100, concepto: "N/ Fra. 1" }, { cuenta: "47700000", haber: 21, concepto: "N/ Fra. 1" } ] },
    { diario: 1, numero: 2, fecha: "2021-01-20", concepto: "Cobro", apuntes: [
      { cuenta: "57000000", debe: 121, punteado: true }, { cuenta: "43000500", haber: 121 } ] },
    // Descuadrado y con una cuenta que no venía en el plan: ContaSOL lo permite, así que entra tal cual.
    { diario: 2, numero: 1, fecha: "2021-12-31", concepto: "Regularización", tipo: "regularizacion", apuntes: [{ cuenta: "12900000", haber: 100 }, { cuenta: "70000000", debe: 99 }] },
    { diario: 1, numero: 9, fecha: "no es fecha", concepto: "Roto", apuntes: [] },
  ],
  iva: [
    { libro: "repercutido", numero: 1, fecha: "2021-01-15", cuenta: "43000500", nombre: "Cliente Antiguo SL", nif: "B99999999", factura: "1",
      lineas: [{ base: 100, iva_pct: 21, cuota: 21 }], total: 121, asiento: { diario: 1, fecha: "2021-01-15", numero: 1 } },
    { libro: "soportado", numero: 1, fecha: "2021-02-01", cuenta: "40000007", nombre: "Proveedor Antiguo", factura: "P-1", lineas: [{ base: 50, iva_pct: 21, cuota: 10.5 }], total: 60.5 },
  ],
};
let r = (await uno("select public.conta_importar_contasol($1::jsonb) r", [JSON.stringify(LOTE)])).r;
igual([r.cuentas, r.asientos, r.apuntes, r.iva], [5, 3, 7, 2], "se importan 5 cuentas, 3 asientos con 7 apuntes y 2 registros de IVA");
igual(r.omitidos.map((o) => o.tipo), ["cuenta", "asiento"], "y avisa de la cuenta y del asiento que no valen");
igual((await uno("select descripcion, origen from public.conta_cuentas where codigo = '430'")), { descripcion: "CLIENTES (DE CONTASOL)", origen: "contasol" }, "las cuentas del plan toman el nombre de ContaSOL");
igual((await uno("select descripcion, origen from public.conta_cuentas where codigo = '43000012'")), { descripcion: "Carpintería Sol SL", origen: "factuglass" }, "las creadas en el panel no se pisan");
igual((await uno("select descripcion, nif, poblacion, telefono, auxiliar, origen from public.conta_cuentas where codigo = '43000500'")),
  { descripcion: "Cliente Antiguo SL", nif: "B99999999", poblacion: "Elche", telefono: "600000000", auxiliar: true, origen: "contasol" }, "los clientes llegan con sus datos");
ok((await uno("select origen from public.conta_cuentas where codigo = '12900000'")).origen === "contasol", "y las cuentas que faltaban se crean");
igual((await q("select diario, numero, fecha::text, tipo, origen, importe::float from public.conta_asientos where ejercicio = 2021 order by fecha, numero")).rows, [
  { diario: 1, numero: 1, fecha: "2021-01-15", tipo: "normal", origen: "contasol", importe: 121 },
  { diario: 1, numero: 2, fecha: "2021-01-20", tipo: "normal", origen: "contasol", importe: 121 },
  { diario: 2, numero: 1, fecha: "2021-12-31", tipo: "regularizacion", origen: "contasol", importe: 99 },
], "los asientos conservan su diario y su número");
igual((await uno("select contrapartida, documento from public.conta_apuntes where ejercicio = 2021 and cuenta = '43000500' and debe > 0")), { contrapartida: "70000000", documento: "1" },
  "los apuntes, su contrapartida y su documento");
ok((await uno("select punteado from public.conta_apuntes where ejercicio = 2021 and cuenta = '57000000'")).punteado, "y su punteo");
igual((await uno("select (i.asiento_id = a.id) enlazado, i.total::float from public.conta_iva i, public.conta_asientos a where i.ejercicio = 2021 and i.libro = 'repercutido' and a.ejercicio = 2021 and a.diario = 1 and a.numero = 1")),
  { enlazado: true, total: 121 }, "el registro de IVA queda enlazado con su asiento");
igual((await uno("select cuenta, asiento_id from public.conta_iva where ejercicio = 2021 and libro = 'soportado'")), { cuenta: "40000007", asiento_id: null }, "y uno sin asiento también entra, con su cuenta creada");
// Repetir no duplica, y actualiza lo que cambió.
LOTE.asientos[1].concepto = "Cobro N/ Fra. 1";
r = (await uno("select public.conta_importar_contasol($1::jsonb) r", [JSON.stringify(LOTE)])).r;
igual([await cuenta("select count(*)::int n from public.conta_asientos where ejercicio = 2021"), await cuenta("select count(*)::int n from public.conta_apuntes where ejercicio = 2021"),
  await cuenta("select count(*)::int n from public.conta_iva where ejercicio = 2021")], [3, 7, 2], "importar otra vez no duplica nada");
igual((await uno("select concepto from public.conta_asientos where ejercicio = 2021 and diario = 1 and numero = 2")).concepto, "Cobro N/ Fra. 1", "y actualiza lo que cambió");
// Un asiento nuevo hecho a mano en ese ejercicio sigue la numeración.
const a2021 = await guardar(null, asientoDe("2021-03-01", "A mano", [{ cuenta: "57000000", debe: 5 }, { cuenta: "70000000", haber: 5 }]));
igual((await uno("select numero from public.conta_asientos where id = $1", [a2021])).numero, 3, "y un asiento a mano en ese ejercicio recibe el número siguiente");
await comoUsuario(VER);
await falla(q("select public.conta_importar_contasol('{}'::jsonb)"), /conta_sin_permiso/, "con «Ver» no se importa");

// ─── 10. Auditoría ──────────────────────────────────────────────────────────
await comoServidor();
igual(await cuenta("select count(*)::int n from public.audit_log where tabla like 'conta_%'") - auditoriaAntes, 1, "la importación no llena la auditoría (solo el asiento hecho a mano después)");
ok(await cuenta("select count(*)::int n from public.audit_log where tabla = 'conta_asientos' and accion = 'crear'") >= 8, "los asientos hechos en el panel sí se auditan");
igual(await cuenta("select count(*)::int n from public.audit_log where tabla in ('conta_apuntes', 'conta_numeracion', 'conta_ejercicios')"), 0, "los apuntes y los contadores no");

// ─── 11. Vuelta atrás y reaplicación ────────────────────────────────────────
await db.exec(adaptar(ROLLBACK_TANDAS));
ok(!/statement_timeout/.test(await margenImportar()), "la vuelta atrás de las tandas quita el margen de 45 segundos");
igual(await cuenta("select count(*)::int n from pg_indexes where indexname = 'conta_asientos_contasol_idx'"), 0, "y el índice");
await aplicar(TANDAS);
ok(/statement_timeout=45s/.test(await margenImportar()), "y se vuelve a aplicar");
await db.exec(adaptar(ROLLBACK_TANDAS));
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1)", [TABLAS]), 0,
  "la vuelta atrás quita todas las tablas");
igual(await cuenta("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'conta\\_%'"), 0, "y sus funciones");
igual(await cuenta(`select count(*)::int n from information_schema.columns where table_schema = 'public'
                     and (table_name, column_name) in (('clientes', 'cuenta_contable'), ('ventas_familias', 'cuenta_ventas'), ('ventas_articulos', 'cuenta_ventas'), ('ventas_formas_pago', 'cuenta_cobro'))`), 0,
  "y las cuentas añadidas a FactuGlass");
ok(await cuenta("select count(*)::int n from public.ventas_documentos where tipo = 'factura' and estado = 'emitida'") >= 4, "las facturas de FactuGlass no se tocan");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from public.conta_config"), 1, "y se vuelve a aplicar");
ok(await cuenta("select count(*)::int n from public.conta_cuentas") > 150, "con su plan de cuentas");

console.log(`test-contaglass: ${comprobaciones} comprobaciones OK`);
