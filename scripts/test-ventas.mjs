// Ventas, fase 1 (supabase/migrations/20261210100000_ventas.sql) y su vuelta atrás, encima de las anteriores, contra
// un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS y barrera de sesión; la web (anon) no lee nada; con «Ver» se lee y no se
// cambia; con «Editar» se crean artículos, clientes y documentos; la numeración por tipo, año y serie; los totales
// (IVA por tipos, descuentos, pronto pago, recargo de equivalencia, retención, regímenes sin IVA); las facturas en
// borrador, su emisión (número, fechas correlativas, vencimientos) y que después no se tocan; rectificativas; pasar
// presupuestos y albaranes a factura; cobros; la importación de Factusol (repetible, sin pisar lo del panel y sin
// llenar la auditoría); que Proyectos no se llena de clientes importados; los códigos automáticos de cliente y artículo; y la vuelta atrás y su reaplicación.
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
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261210100000_ventas.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261210100000_ventas_ROLLBACK.sql");
// La importación por tandas (más margen de tiempo para la función): va encima.
const TANDAS = await leer("supabase/migrations/20261211200000_importar_factusol_tandas.sql");
const ROLLBACK_TANDAS = await leer("supabase/rollbacks/20261211200000_importar_factusol_tandas_ROLLBACK.sql");
// Quitar del panel series importadas de Factusol (y que la importación no las vuelva a traer).
const SERIES = await leer("supabase/migrations/20261211300000_ventas_series_factusol.sql");
const ROLLBACK_SERIES = await leer("supabase/rollbacks/20261211300000_ventas_series_factusol_ROLLBACK.sql");
// Los albaranes que llegaron de Factusol se pueden editar (y la importación no pisa lo retocado).
const EDITABLES = await leer("supabase/migrations/20261214100000_ventas_albaranes_factusol_editables.sql");
const ROLLBACK_EDITABLES = await leer("supabase/rollbacks/20261214100000_ventas_albaranes_factusol_editables_ROLLBACK.sql");
// Las facturas emitidas (del panel y de Factusol) también se editan.
const FACTURAS_EDITABLES = await leer("supabase/migrations/20261215100000_ventas_facturas_editables.sql");
const ROLLBACK_FACTURAS_EDITABLES = await leer("supabase/rollbacks/20261215100000_ventas_facturas_editables_ROLLBACK.sql");
// Siguiente código libre de cliente y de artículo para darlos de alta.
const CODIGOS = await leer("supabase/migrations/20261215160000_ventas_codigos_automaticos.sql");
const ROLLBACK_CODIGOS = await leer("supabase/rollbacks/20261215160000_ventas_codigos_automaticos_ROLLBACK.sql");
// El código automático de cliente es de la serie 9XXXX.
const CODIGOS_9 = await leer("supabase/migrations/20261215180000_ventas_codigo_cliente_9xxxx.sql");
const ROLLBACK_CODIGOS_9 = await leer("supabase/rollbacks/20261215180000_ventas_codigo_cliente_9xxxx_ROLLBACK.sql");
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
const PROY = "55555555-5555-4555-8555-555555555555";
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
await aplicar(SERIES);
await aplicar(SERIES);
const margen = async () => (await uno("select array_to_string(proconfig, ',') c from pg_proc where oid = 'public.ventas_importar_factusol(jsonb)'::regprocedure")).c;
ok(/statement_timeout=45s/.test(await margen()) && /search_path=public/.test(await margen()), "importar de Factusol tiene 45 segundos (y conserva su search_path)");
igual((await uno(`select has_function_privilege('authenticated', 'public.ventas_importar_factusol(jsonb)', 'execute') a,
                         has_function_privilege('anon', 'public.ventas_importar_factusol(jsonb)', 'execute') w`)), { a: true, w: false }, "y los mismos permisos: el panel sí, la web no");

const TABLAS = ["ventas_config", "ventas_formas_pago", "ventas_familias", "ventas_articulos", "ventas_documentos", "ventas_lineas",
  "ventas_relaciones", "ventas_cobros", "ventas_numeracion"];
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1) and relrowsecurity", [TABLAS]),
  TABLAS.length, "todas con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where tablename = 'ventas_numeracion'"), 0, "el contador, sin políticas");
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename = any($1)", [TABLAS]), 8,
  "las del panel, con la barrera de sesión bloqueada");
const auditadas = (await q(`select c.relname t, pg_get_triggerdef(t.oid) ~ 'ventas_importando' cond from pg_trigger t join pg_class c on c.oid = t.tgrelid
                             where t.tgname = 'trg_auditoria' and (c.relname like 'ventas_%' or c.relname = 'clientes') order by 1`)).rows;
igual(auditadas.map((r) => r.t), ["clientes", "ventas_articulos", "ventas_cobros", "ventas_config", "ventas_documentos", "ventas_familias", "ventas_formas_pago"],
  "se auditan documentos, cobros, artículos, ajustes y clientes; no las líneas, el rastro ni el contador");
ok(auditadas.every((r) => r.cond), "y la auditoría se salta mientras se importa");
const cfg = await uno(`select iva_general::float g, iva_reducido::float r, iva_superreducido::float s, recargo_general::float rg, serie_factura sf,
                              serie_rectificativa sr, validez_presupuesto_dias v from public.ventas_config`);
igual(cfg, { g: 21, r: 10, s: 4, rg: 5.2, sf: "A", sr: "R", v: 30 }, "ajustes por defecto: IVA 21/10/4, recargo 5,2, series A y R, 30 días");
await falla(q("update public.ventas_config set serie_rectificativa = 'A'"), /ventas_config_series_distintas/, "la serie de rectificativas no puede ser la de facturas");

// ─── 2. Usuarios ────────────────────────────────────────────────────────────
const usuarios = [[SA, "sa@example.com"], [VER, "ver@example.com"], [EDITA, "edita@example.com"], [STAFF, "staff@example.com"], [PROY, "proy@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ${usuarios.slice(1).map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'ventas', true, false), ('${EDITA}', 'ventas', true, true), ('${STAFF}', 'dashboard', true, true),
    ('${PROY}', 'proyectos', true, true);
`);

// ─── 3. Permisos ────────────────────────────────────────────────────────────
await comoWeb();
await falla(q("select * from public.ventas_documentos"), /permission denied/, "la web (anon) no lee documentos");
await falla(q("select * from public.ventas_articulos"), /permission denied/, "ni artículos");
await falla(q("select public.ventas_resumen()"), /permission denied/, "ni el resumen");
await falla(q("select public.ventas_importar_factusol('{}'::jsonb)"), /permission denied/, "ni importa");

await comoUsuario(STAFF);
igual((await q("select * from public.ventas_documentos")).rows, [], "sin la sección no se ve nada");
igual((await q("select * from public.ventas_config")).rows, [], "ni los ajustes");
igual((await uno("select public.ventas_resumen() r")).r, {}, "ni el resumen");
await falla(q("insert into public.ventas_articulos (codigo, descripcion) values ('X', 'x')"), /row-level security/, "ni se crea");
await falla(q(`select public.ventas_guardar_documento(null, '{"tipo":"presupuesto","cliente_nombre":"x"}')`), /ventas_sin_permiso/, "ni por la función de guardar");
await falla(q(`select public.ventas_importar_factusol('{}'::jsonb)`), /ventas_sin_permiso/, "ni importa");

await comoUsuario(EDITA);
const fpContado = await uno("insert into public.ventas_formas_pago (codigo, descripcion, efectivo) values ('CON', 'Contado', true) returning id");
const fp3060 = await uno("insert into public.ventas_formas_pago (codigo, descripcion, dias) values ('3060', 'Giro 30 y 60 días', '{30,60}') returning id");
const fam = await uno("insert into public.ventas_familias (codigo, descripcion) values ('VID', 'Vidrio') returning id");
const art = await uno(`insert into public.ventas_articulos (codigo, descripcion, familia_id, coste, precio) values ('V4', 'Vidrio 4 mm', $1, 8.1234, 19.5) returning id, iva_tipo, origen`, [fam.id]);
igual([art.iva_tipo, art.origen], ["general", "panel"], "artículo nuevo: IVA general y del panel");
await falla(q("insert into public.ventas_articulos (codigo, descripcion) values ('V4', 'Repetido')"), /duplicate key/, "el código de artículo no se repite");
const cli = await uno(`insert into public.clientes (nombre, nif, direccion, cp, poblacion, provincia, forma_pago_id, recargo_equivalencia)
                       values ('Carpintería Sol SL', 'B03000000', 'Calle Mayor 1', '03330', 'Crevillent', 'Alicante', $1, false) returning id, en_proyectos`, [fp3060.id]);
ok(cli.en_proyectos, "un cliente creado en el panel sale también en Proyectos");

await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.ventas_articulos"), 1, "con «Ver» se lee");
igual(await cuenta("select count(*)::int n from public.clientes"), 1, "también los clientes");
await falla(q("insert into public.ventas_articulos (codigo, descripcion) values ('Y', 'y')"), /row-level security/, "pero no se crea");
igual((await q("update public.ventas_articulos set precio = 1 returning id")).rows, [], "ni se cambia");
await falla(q(`select public.ventas_guardar_documento(null, '{"tipo":"presupuesto","cliente_nombre":"x"}')`), /ventas_sin_permiso/, "ni se guarda un documento");
igual((await q("update public.ventas_config set iva_general = 20 returning id")).rows, [], "ni se tocan los ajustes");

// ─── 4. Presupuesto: número, líneas y totales ───────────────────────────────
await comoUsuario(EDITA);
const guardar = async (id, doc) => (await uno("select public.ventas_guardar_documento($1, $2::jsonb) id", [id, JSON.stringify(doc)])).id;
const doc = async (id) => uno(`select tipo, serie, ejercicio, numero, estado, neto::float, base_imponible::float base, cuota_iva::float iva,
                                      cuota_recargo::float recargo, retencion_importe::float retencion, total::float, desglose, cobrado::float,
                                      estado_cobro, origen, vencimientos, fecha::text, validez_dias, rectifica_id from public.ventas_documentos where id = $1`, [id]);
const datosCliente = { cliente_id: cli.id, cliente_nombre: "Carpintería Sol SL", cliente_nif: "B03000000", cliente_poblacion: "Crevillent" };

const p1 = await guardar(null, { tipo: "presupuesto", fecha: "2026-12-10", ...datosCliente, lineas: [
  { articulo_id: art.id, codigo: "V4", descripcion: "Vidrio 4 mm", cantidad: 3, precio: 19.5, iva_pct: 21 },
  { descripcion: "Colocación", cantidad: 2, precio: 30, dto1: 10, iva_pct: 21 },
  { descripcion: "Obra en vivienda (IVA reducido)", cantidad: 1, precio: 100, iva_pct: 10 },
  { descripcion: "Texto sin importe", cantidad: 0, precio: 0, iva_pct: 21 },
] });
let d = await doc(p1);
igual([d.serie, d.ejercicio, d.numero, d.estado, d.validez_dias], ["A", 2026, 1, "pendiente", 30], "presupuesto A-2026-1, pendiente, válido 30 días");
igual([d.neto, d.base, d.iva, d.total], [212.5, 212.5, 33.63, 246.13], "58,50 + 54 al 21 % y 100 al 10 %: 212,50 + 33,63 = 246,13");
igual(d.desglose.map((g) => [g.iva_pct, g.base, g.cuota]), [[21, 112.5, 23.63], [10, 100, 10]], "desglose por tipo de IVA");
igual((await q("select importe::float i from public.ventas_lineas where documento_id = $1 order by posicion", [p1])).rows.map((r) => r.i), [58.5, 54, 100, 0],
  "el importe de cada línea lo calcula la base");

// Descuento, pronto pago, recargo de equivalencia y retención.
await guardar(p1, { tipo: "presupuesto", fecha: "2026-12-10", ...datosCliente, descuento_pct: 10, pronto_pago_pct: 2, recargo_equivalencia: true, retencion_pct: 15,
  lineas: [{ descripcion: "Vidrio", cantidad: 1, precio: 100, iva_pct: 21 }, { descripcion: "Obra", cantidad: 1, precio: 50, iva_pct: 10 }] });
d = await doc(p1);
// 21 %: 100 − 10 = 90 − 1,80 = 88,20 → IVA 18,52, recargo 4,59. 10 %: 50 − 5 = 45 − 0,90 = 44,10 → IVA 4,41, recargo 0,62.
igual([d.numero, d.neto, d.base, d.iva, d.recargo, d.retencion, d.total], [1, 150, 132.3, 22.93, 5.21, 19.85, 140.59],
  "con dto 10 %, pronto pago 2 %, recargo y retención 15 %: 132,30 + 22,93 + 5,21 − 19,85 = 140,59 (y el número no cambia)");
igual(d.desglose.map((g) => [g.recargo_pct, g.recargo]), [[5.2, 4.59], [1.4, 0.62]], "recargo 5,2 y 1,4 %");

// Régimen sin IVA.
await guardar(p1, { tipo: "presupuesto", fecha: "2026-12-10", ...datosCliente, regimen_iva: "intracomunitario", recargo_equivalencia: true,
  lineas: [{ descripcion: "Vidrio", cantidad: 1, precio: 100, iva_pct: 21 }, { descripcion: "Obra", cantidad: 1, precio: 50, iva_pct: 10 }] });
d = await doc(p1);
igual([d.base, d.iva, d.recargo, d.total, d.desglose.length], [150, 0, 0, 150, 1], "intracomunitario: sin IVA ni recargo, en un solo bloque");

// Cambios directos en las líneas también recalculan.
await guardar(p1, { tipo: "presupuesto", fecha: "2026-12-10", ...datosCliente, lineas: [{ descripcion: "Vidrio", cantidad: 1, precio: 100, iva_pct: 21 }] });
await q("insert into public.ventas_lineas (documento_id, posicion, descripcion, cantidad, precio, iva_pct) values ($1, 2, 'Extra', 2, 10, 21)", [p1]);
igual((await doc(p1)).total, 145.2, "una línea añadida a mano recalcula el total (120 + 21 %)");
await q("delete from public.ventas_lineas where documento_id = $1 and posicion = 2", [p1]);
igual((await doc(p1)).total, 121, "y al quitarla también");
await q("update public.ventas_documentos set estado = 'enviado', numero = 99, total = 5, serie = 'Z' where id = $1", [p1]);
d = await doc(p1);
igual([d.estado, d.numero, d.total, d.serie], ["enviado", 1, 121, "A"], "el estado se cambia; el número, la serie y el total no se dejan tocar");
await falla(q("update public.ventas_documentos set estado = 'facturado' where id = $1", [p1]), /ventas_documentos_estado/, "un presupuesto no puede estar «facturado»");

const p2 = await guardar(null, { tipo: "presupuesto", fecha: "2026-12-11", cliente_nombre: "Cliente de paso", lineas: [{ descripcion: "Espejo", cantidad: 1, precio: 40, iva_pct: 21 }] });
igual((await doc(p2)).numero, 2, "el siguiente presupuesto es el 2");
await q("delete from public.ventas_documentos where id = $1", [p2]);
const p3 = await guardar(null, { tipo: "presupuesto", fecha: "2026-12-11", cliente_nombre: "Cliente de paso", lineas: [] });
igual((await doc(p3)).numero, 3, "un número borrado no se reutiliza");
const p2027 = await guardar(null, { tipo: "presupuesto", fecha: "2027-01-02", cliente_nombre: "Cliente de paso", lineas: [] });
igual([(await doc(p2027)).ejercicio, (await doc(p2027)).numero], [2027, 1], "cada año empieza en el 1");

// ─── 5. Albaranes y paso a factura ──────────────────────────────────────────
const a1 = await uno("select public.ventas_convertir($1::uuid[], 'albaran') id", [[p1]]).then((r) => r.id);
d = await doc(a1);
igual([d.tipo, d.numero, d.estado, d.total], ["albaran", 1, "pendiente", 121], "del presupuesto sale el albarán A-1 con sus líneas");
igual((await doc(p1)).estado, "aceptado", "y el presupuesto queda aceptado");
await falla(q("delete from public.ventas_documentos where id = $1", [p1]), /ventas_documento_con_destino/, "un presupuesto del que salió un albarán no se borra");
const a2 = await guardar(null, { tipo: "albaran", fecha: "2026-12-12", ...datosCliente, forma_pago_id: fp3060.id, lineas: [{ descripcion: "Mampara", cantidad: 1, precio: 300, iva_pct: 21 }] });
igual((await doc(a2)).numero, 2, "albarán 2");
await q("update public.ventas_documentos set estado = 'facturado' where id = $1", [a2]);
igual((await doc(a2)).estado, "pendiente", "«facturado» no se pone a mano");
const aOtro = await guardar(null, { tipo: "albaran", fecha: "2026-12-12", cliente_nombre: "Otro cliente", lineas: [{ descripcion: "x", cantidad: 1, precio: 1, iva_pct: 21 }] });
await falla(q("select public.ventas_convertir($1::uuid[], 'factura')", [[a1, aOtro]]), /mismo cliente/, "no se juntan albaranes de clientes distintos");
await falla(q("select public.ventas_convertir($1::uuid[], 'albaran')", [[a1]]), /ventas_conversion_no_valida/, "de albarán no se pasa a albarán");

const f1 = await uno("select public.ventas_convertir($1::uuid[], 'factura') id", [[a1, a2]]).then((r) => r.id);
d = await doc(f1);
igual([d.tipo, d.estado, d.numero, d.serie, d.total], ["factura", "borrador", null, "A", 484], "la factura nace en borrador, sin número, con las líneas de los dos albaranes (100 + 300 + 21 %)");
igual(await cuenta("select count(*)::int n from public.ventas_lineas where documento_id = $1", [f1]), 4, "con una línea de texto por albarán");
igual([(await doc(a1)).estado, (await doc(a2)).estado], ["facturado", "facturado"], "y los albaranes quedan facturados");
await falla(q("select public.ventas_convertir($1::uuid[], 'factura')", [[a1]]), /ventas_ya_facturado/, "un albarán facturado no se factura dos veces");

// Si se borra el borrador, los albaranes vuelven a estar pendientes.
await q("delete from public.ventas_documentos where id = $1", [f1]);
igual([(await doc(a1)).estado, (await doc(a2)).estado], ["pendiente", "pendiente"], "al borrar el borrador, los albaranes vuelven a pendiente");
const f2 = await uno("select public.ventas_convertir($1::uuid[], 'factura') id", [[a1, a2]]).then((r) => r.id);

// ─── 6. Emitir: número, bloqueo, fechas y vencimientos ──────────────────────
await falla(q("insert into public.ventas_cobros (documento_id, importe) values ($1, 10)", [f2]), /ventas_cobro_no_admitido/, "un borrador no se cobra");
await q("update public.ventas_documentos set forma_pago_id = $2 where id = $1", [f2, fp3060.id]);
await comoUsuario(VER);
await falla(q("select public.ventas_emitir_factura($1, '2026-12-15')", [f2]), /ventas_sin_permiso/, "con «Ver» no se emite");
await comoUsuario(EDITA);
const emitida = await uno("select (public.ventas_emitir_factura($1, '2026-12-15')).numero", [f2]);
igual(emitida.numero, 1, "al emitirla recibe el número 1");
d = await doc(f2);
igual([d.estado, d.serie, d.ejercicio, d.fecha, d.total], ["emitida", "A", 2026, "2026-12-15", 484], "emitida con su fecha");
igual(d.vencimientos, [{ fecha: "2027-01-14", importe: 242 }, { fecha: "2027-02-13", importe: 242 }], "vencimientos a 30 y 60 días");
await falla(q("select public.ventas_emitir_factura($1)", [f2]), /ventas_ya_emitida/, "no se emite dos veces");
await falla(q("update public.ventas_documentos set observaciones = 'x' where id = $1", [f2]), /ventas_documento_cerrado/, "una factura emitida no se cambia");
await falla(q("update public.ventas_documentos set total = 1 where id = $1", [f2]), /ventas_documento_cerrado/, "ni su total");
await falla(q("update public.ventas_lineas set precio = 1 where documento_id = $1", [f2]), /ventas_documento_cerrado/, "ni sus líneas");
await falla(q("insert into public.ventas_lineas (documento_id, descripcion) values ($1, 'x')", [f2]), /ventas_documento_cerrado/, "ni se le añaden");
await falla(q("delete from public.ventas_lineas where documento_id = $1", [f2]), /ventas_documento_cerrado/, "ni se le quitan");
await falla(q("delete from public.ventas_documentos where id = $1", [f2]), /ventas_documento_cerrado/, "ni se borra");
await falla(q(`select public.ventas_guardar_documento($1, '{"tipo":"factura","cliente_nombre":"x","lineas":[]}')`, [f2]), /ventas_documento_cerrado/, "ni por la función de guardar");
await q("update public.ventas_documentos set notas_privadas = 'Llamar antes de cobrar' where id = $1", [f2]);
igual((await uno("select notas_privadas n from public.ventas_documentos where id = $1", [f2])).n, "Llamar antes de cobrar", "las notas privadas sí");

const f3 = await guardar(null, { tipo: "factura", fecha: "2026-12-14", cliente_nombre: "Cliente de paso", lineas: [{ descripcion: "Espejo", cantidad: 1, precio: 50, iva_pct: 21 }] });
igual([(await doc(f3)).estado, (await doc(f3)).numero], ["borrador", null], "una factura nueva es un borrador sin número");
await falla(q("select public.ventas_emitir_factura($1)", [f3]), /ventas_fecha_anterior/, "no se emite con fecha anterior a la última de la serie");
const vacia = await guardar(null, { tipo: "factura", fecha: "2026-12-16", cliente_nombre: "Cliente de paso", lineas: [] });
await falla(q("select public.ventas_emitir_factura($1)", [vacia]), /ventas_sin_lineas/, "ni sin líneas");
await q("delete from public.ventas_documentos where id = $1", [vacia]);
igual((await uno("select (public.ventas_emitir_factura($1, '2026-12-16')).numero", [f3])).numero, 2, "con fecha posterior, la 2 (el borrador borrado no gastó número)");
igual((await doc(f3)).vencimientos, [], "sin forma de pago con plazos, sin vencimientos");

// ─── 7. Cobros ──────────────────────────────────────────────────────────────
await q("insert into public.ventas_cobros (documento_id, fecha, importe, concepto, forma_pago_id) values ($1, '2026-12-20', 200, 'A cuenta', $2)", [f2, fpContado.id]);
d = await doc(f2);
igual([d.cobrado, d.estado_cobro], [200, "parcial"], "un cobro a cuenta: parcial");
const cobro2 = await uno("insert into public.ventas_cobros (documento_id, fecha, importe) values ($1, '2027-01-14', 284) returning id", [f2]);
igual([(await doc(f2)).cobrado, (await doc(f2)).estado_cobro], [484, "cobrada"], "con el resto: cobrada");
await q("insert into public.ventas_cobros (documento_id, fecha, importe, concepto) values ($1, '2027-01-20', -284, 'Devolución del giro')", [f2]);
igual([(await doc(f2)).cobrado, (await doc(f2)).estado_cobro], [200, "parcial"], "una devolución la deja otra vez parcial");
await q("delete from public.ventas_cobros where documento_id = $1 and importe < 0", [f2]);
await q("delete from public.ventas_cobros where id = $1", [cobro2.id]);
igual([(await doc(f2)).cobrado, (await doc(f2)).estado_cobro], [200, "parcial"], "al borrar cobros se recalcula");
await falla(q("insert into public.ventas_cobros (documento_id, importe) values ($1, 10)", [p1]), /ventas_cobro_no_admitido/, "un presupuesto no se cobra");
await q("insert into public.ventas_cobros (documento_id, importe) values ($1, 1.21)", [aOtro]);
igual((await doc(aOtro)).estado_cobro, "cobrada", "un albarán sí (venta de mostrador)");
await q("update public.ventas_documentos set cobrado = 0, estado_cobro = 'pendiente' where id = $1", [f2]);
igual([(await doc(f2)).cobrado, (await doc(f2)).estado_cobro], [200, "parcial"], "lo cobrado no se cambia a mano");

// ─── 8. Rectificativa ───────────────────────────────────────────────────────
await falla(q("select public.ventas_rectificar($1, 'x')", [p1]), /ventas_no_rectificable/, "solo se rectifican facturas emitidas");
const r1 = await uno("select public.ventas_rectificar($1, 'Error en el precio') id", [f3]).then((r) => r.id);
d = await doc(r1);
igual([d.estado, d.serie, d.total, d.rectifica_id], ["borrador", "R", -60.5, f3], "la rectificativa: borrador en la serie R, en negativo y enlazada");
igual((await uno("select (public.ventas_emitir_factura($1, '2026-12-17')).numero", [r1])).numero, 1, "la serie R lleva su propia numeración");
await q("insert into public.ventas_cobros (documento_id, importe) values ($1, -60.5)", [r1]);
igual((await doc(r1)).estado_cobro, "cobrada", "una rectificativa devuelta entera queda saldada");

// ─── 9. Resumen ─────────────────────────────────────────────────────────────
const resumen = (await uno("select public.ventas_resumen() r")).r;
igual([resumen.facturas_borrador, resumen.facturas_pendientes_cobro, resumen.pendiente_cobro, resumen.ejercicios], [0, 2, 344.5, [2027, 2026]],
  "resumen: 2 facturas por cobrar (284 + 60,50) y los años con documentos");

// ─── 10. Importar de Factusol ───────────────────────────────────────────────
await comoServidor();
const auditAntes = await cuenta("select count(*)::int n from public.audit_log");
await comoUsuario(EDITA);
const lote = {
  formas_pago: [{ codigo: "CON", descripcion: "CONTADO FACTUSOL", dias: [] }, { codigo: "T30", descripcion: "Transferencia 30 días", dias: [30] }],
  familias: [{ codigo: "ESP", descripcion: "Espejos" }],
  articulos: [
    { codigo: "E5", descripcion: "Espejo 5 mm", familia: "ESP", iva_tipo: "general", coste: 12.5, precio: 30 },
    { codigo: "V4", descripcion: "VIDRIO 4 DE FACTUSOL", iva_tipo: "general", coste: 1, precio: 2 },
  ],
  clientes: [
    { codigo: 7, nombre: "CARPINTERIA SOL S.L.", nif: "B-03000000", cp: "03330", provincia: "ALICANTE", forma_pago: "T30", recargo_equivalencia: true },
    { codigo: 8, nombre: "Ana Pérez", nif: "12345678Z", telefono: "600000000", poblacion: "Elche" },
  ],
  documentos: [
    { tipo: "factura", serie: "1", ejercicio: 2025, numero: 120, fecha: "2025-03-10", estado: "emitida", cliente_codigo: 8, cliente_nombre: "Ana Pérez",
      neto: 100, base_imponible: 100, cuota_iva: 21, total: 121, estado_cobro: "cobrada", forma_pago: "T30",
      desglose: [{ iva_pct: 21, neto: 100, descuento: 0, pronto_pago: 0, base: 100, cuota: 21, recargo_pct: 0, recargo: 0 }],
      lineas: [{ posicion: 1, codigo: "E5", descripcion: "Espejo 5 mm", cantidad: 2, precio: 50, iva_pct: 21, importe: 100, alto: 1.2, ancho: 0.8 }],
      cobros: [{ fecha: "2025-04-09", importe: 121, concepto: "Transferencia", forma_pago: "T30" }] },
    { tipo: "albaran", serie: "1", ejercicio: 2025, numero: 40, fecha: "2025-03-01", estado: "facturado", cliente_codigo: 8, cliente_nombre: "Ana Pérez",
      neto: 100, base_imponible: 100, cuota_iva: 21, total: 121, lineas: [{ codigo: "E5", descripcion: "Espejo 5 mm", cantidad: 2, precio: 50, iva_pct: 21, importe: 100 }] },
    { tipo: "presupuesto", serie: "A", ejercicio: 2026, numero: 1, fecha: "2026-01-05", estado: "pendiente", cliente_nombre: "Choca con el del panel", total: 1, lineas: [] },
    { tipo: "presupuesto", serie: "1", ejercicio: 2026, numero: 9, fecha: "2026-01-05", estado: "pendiente", cliente_codigo: 7, cliente_nombre: "CARPINTERIA SOL S.L.",
      neto: 10, base_imponible: 10, cuota_iva: 2.1, total: 12.1, lineas: [{ descripcion: "Cristal", cantidad: 1, precio: 10, iva_pct: 21, importe: 10 }] },
  ],
  relaciones: [{ origen: { tipo: "albaran", ejercicio: 2025, serie: "1", numero: 40 }, destino: { tipo: "factura", ejercicio: 2025, serie: "1", numero: 120 } }],
};
const importar = async (l) => (await uno("select public.ventas_importar_factusol($1::jsonb) r", [JSON.stringify(l)])).r;
let res = await importar(lote);
igual([res.formas_pago, res.familias, res.articulos, res.clientes, res.documentos, res.lineas, res.cobros, res.relaciones, res.omitidos], [2, 1, 2, 2, 3, 3, 1, 1, 1],
  "importa formas de pago, familias, artículos, clientes y documentos; el que choca con uno del panel se omite");
igual(res.detalle_omitidos, [{ tipo: "presupuesto", ejercicio: 2026, serie: "A", numero: 1 }], "y dice cuál");
igual((await uno("select descripcion d, origen o from public.ventas_formas_pago where codigo = 'CON'")), { d: "Contado", o: "panel" }, "una forma de pago del panel no se pisa");
igual((await uno("select descripcion d, precio::float p from public.ventas_articulos where codigo = 'V4'")), { d: "Vidrio 4 mm", p: 19.5 }, "ni un artículo del panel");
igual((await uno("select a.origen o, f.codigo f from public.ventas_articulos a join public.ventas_familias f on f.id = a.familia_id where a.codigo = 'E5'")), { o: "factusol", f: "ESP" },
  "los nuevos entran como de Factusol, con su familia");
const cliSol = await uno("select id, codigo, nombre, cp, recargo_equivalencia re, en_proyectos ep, importado_de i from public.clientes where codigo = 7");
igual([cliSol.id, cliSol.nombre, cliSol.cp, cliSol.re, cliSol.ep, cliSol.i], [cli.id, "Carpintería Sol SL", "03330", true, true, null],
  "un cliente que ya estaba (mismo NIF) recibe su código y sus datos fiscales, sin duplicarse ni cambiar de nombre");
const cliAna = await uno("select id, en_proyectos ep, importado_de i, tipo from public.clientes where codigo = 8");
igual([cliAna.ep, cliAna.i, cliAna.tipo], [false, "factusol", "particular"], "uno nuevo entra fuera de las listas de Proyectos");
const fFs = await uno(`select d.id, d.estado, d.total::float t, d.cobrado::float c, d.estado_cobro ec, d.origen o, d.cliente_id cl, fp.codigo fp
                         from public.ventas_documentos d left join public.ventas_formas_pago fp on fp.id = d.forma_pago_id
                        where d.tipo = 'factura' and d.serie = '1' and d.numero = 120`);
igual([fFs.estado, fFs.t, fFs.c, fFs.ec, fFs.o, fFs.cl, fFs.fp], ["emitida", 121, 121, "cobrada", "factusol", cliAna.id, "T30"], "la factura llega emitida, cobrada y con sus totales");
igual((await uno("select l.importe::float i, l.alto::float al, (l.articulo_id is not null) art from public.ventas_lineas l where l.documento_id = $1", [fFs.id])),
  { i: 100, al: 1.2, art: true }, "con sus líneas tal cual (importe, medidas y artículo)");
igual(await cuenta("select count(*)::int n from public.ventas_relaciones r join public.ventas_documentos o on o.id = r.origen_id where r.destino_id = $1 and o.numero = 40", [fFs.id]), 1,
  "y el rastro albarán → factura");
await falla(q("select * from public.ventas_numeracion"), /permission denied/, "el contador no se lee desde el panel");
await comoServidor();
igual((await uno("select ultimo u from public.ventas_numeracion where tipo = 'factura' and ejercicio = 2025 and serie = '1'")).u, 120, "el contador de esa serie queda al día");
igual(await cuenta("select count(*)::int n from public.audit_log"), auditAntes, "importar no escribe en la auditoría");
await comoUsuario(EDITA);

// Repetir la importación no duplica; lo de Factusol se pone al día.
lote.documentos[0].total = 121; lote.clientes[1].telefono = "611111111"; lote.articulos[0].precio = 33;
res = await importar(lote);
igual(await cuenta("select count(*)::int n from public.ventas_documentos where origen = 'factusol'"), 3, "al repetirla no se duplican documentos");
igual(await cuenta("select count(*)::int n from public.clientes"), 2, "ni clientes");
igual(await cuenta("select count(*)::int n from public.ventas_cobros where documento_id = $1", [fFs.id]), 1, "ni cobros");
igual((await uno("select precio::float p from public.ventas_articulos where codigo = 'E5'")).p, 33, "y los artículos de Factusol se actualizan");
igual((await uno("select telefono t from public.clientes where codigo = 8")).t, "611111111", "y sus clientes");

// Lo importado no se edita; sí admite cobros, notas y rectificativa.
await falla(q("update public.ventas_documentos set observaciones = 'x' where id = $1", [fFs.id]), /ventas_documento_cerrado/, "una factura de Factusol no se cambia");
await falla(q("delete from public.ventas_documentos where id = $1", [fFs.id]), /ventas_documento_cerrado/, "ni se borra");
const pFs = await uno("select id from public.ventas_documentos where tipo = 'presupuesto' and origen = 'factusol'");
await falla(q("update public.ventas_lineas set precio = 1 where documento_id = $1", [pFs.id]), /ventas_documento_cerrado/, "ni las líneas de un presupuesto de Factusol");
await q("update public.ventas_documentos set estado = 'aceptado' where id = $1", [pFs.id]);
igual((await doc(pFs.id)).estado, "aceptado", "pero su estado sí se cambia");
igual((await doc(pFs.id)).total, 12.1, "y conserva el total de Factusol");
const fDePFs = await uno("select public.ventas_convertir($1::uuid[], 'factura') id", [[pFs.id]]).then((r) => r.id);
igual([(await doc(fDePFs)).origen, (await doc(fDePFs)).total], ["panel", 12.1], "de un presupuesto de Factusol sale una factura del panel");

// ─── 11. Proyectos sigue con sus clientes ───────────────────────────────────
await comoUsuario(PROY);
igual(await cuenta("select count(*)::int n from public.clientes where en_proyectos"), 1, "Proyectos ve su cliente (los de Factusol, aparte)");
igual((await q("select * from public.ventas_documentos")).rows, [], "y con Proyectos no se ven las ventas");
await comoUsuario(EDITA);
igual((await q("delete from public.clientes where id = $1 returning id", [cliAna.id])).rows, [], "un cliente no se borra desde Ventas");

// ─── 12. Auditoría de lo hecho a mano ───────────────────────────────────────
await comoServidor();
ok(await cuenta("select count(*)::int n from public.audit_log where tabla = 'ventas_documentos' and accion = 'crear'") >= 8, "los documentos hechos en el panel sí se auditan");
igual(await cuenta("select count(*)::int n from public.audit_log where tabla in ('ventas_lineas', 'ventas_numeracion', 'ventas_relaciones')"), 0, "las líneas no");

// ─── 12 bis. Quitar series importadas de Factusol ───────────────────────────
await comoUsuario(EDITA);
const d9 = (tipo, numero, extra = {}) => ({ tipo, serie: "9", ejercicio: 2025, numero, fecha: "2025-06-01", estado: tipo === "factura" ? "emitida" : "pendiente", cliente_codigo: 8,
  cliente_nombre: "Ana Pérez", neto: 10, base_imponible: 10, cuota_iva: 2.1, total: 12.1, lineas: [{ descripcion: "Cristal", cantidad: 1, precio: 10, iva_pct: 21, importe: 10 }], ...extra });
await importar({ documentos: [d9("albaran", 3), d9("factura", 5, { estado_cobro: "cobrada", cobros: [{ fecha: "2025-06-02", importe: 12.1 }] }),
    { ...d9("presupuesto", 1), serie: "8" }, { ...d9("albaran", 41), serie: "1", lineas: [{ descripcion: "a", cantidad: 1, precio: 1, importe: 1 }, { descripcion: "b", cantidad: 1, precio: 1, importe: 1 }] }],
  relaciones: [{ origen: { tipo: "albaran", ejercicio: 2025, serie: "9", numero: 3 }, destino: { tipo: "factura", ejercicio: 2025, serie: "9", numero: 5 } }] });
const series = async () => (await uno("select public.ventas_series_factusol() r")).r;
const quitar = async (s, limite) => (await uno("select public.ventas_quitar_series_factusol($1::text[], $2) r", [s, limite ?? 300])).r;
const importados = async () => (await q("select tipo || ' ' || serie || '-' || numero d from public.ventas_documentos where origen = 'factusol' order by 1")).rows.map((r) => r.d);
let ser = await series();
igual(ser.series.map((s) => [s.serie, s.presupuestos, s.albaranes, s.facturas, s.lineas, s.cobros]), [["1", 1, 2, 1, 5, 1], ["8", 1, 0, 0, 1, 0], ["9", 0, 1, 1, 2, 1]],
  "lo que hay de cada serie de Factusol: documentos por tipo, líneas y cobros");
igual([ser.excluidas, ser.puede_quitar], [[], false], "con «Editar» se ve, pero quitar series es cosa del super admin");
await falla(quitar(["1"]), /ventas_sin_permiso/, "con «Editar» no se quitan series");
await falla(q("insert into public.ventas_series_excluidas (serie) values ('1')"), /permission denied/, "ni se apunta una serie a mano");
await comoUsuario(VER);
igual((await series()).series.length, 3, "con «Ver» se ve lo que hay");
await falla(quitar(["1"]), /ventas_sin_permiso/, "y no se quita nada");
await comoUsuario(PROY);
igual(await series(), {}, "sin Ventas no se ve nada");
await comoWeb();
await falla(q("select public.ventas_series_factusol()"), /permission denied/, "la web (anon) no llama a las series");
await falla(q("select public.ventas_quitar_series_factusol('{1}'::text[], 10)"), /permission denied/, "ni las quita");
await falla(q("select public.ventas_series_previsto('{1}'::text[])"), /permission denied/, "ni pregunta qué se borraría");
await comoUsuario(EDITA);
await falla(q("select public.ventas_series_bloqueados('{1}'::text[])"), /permission denied/, "la función interna no se llama desde el panel");

await q("select public.ventas_rectificar((select id from public.ventas_documentos where origen = 'factusol' and serie = '1' and tipo = 'factura' and numero = 120), 'Prueba')");

await comoServidor();
const antesSeries = { panel: await cuenta("select count(*)::int n from public.ventas_documentos where origen = 'panel'"), clientes: await cuenta("select count(*)::int n from public.clientes"),
  articulos: await cuenta("select count(*)::int n from public.ventas_articulos"), audit: await cuenta("select count(*)::int n from public.audit_log where tabla = 'ventas_documentos'") };
await comoUsuario(SA);
igual((await series()).puede_quitar, true, "el super admin sí puede");
await falla(quitar([]), /ventas_series_vacias/, "hay que decir qué series");
await falla(quitar([" ", ""]), /ventas_series_vacias/, "y no valen vacías");
// De la serie 1 hay cuatro: el presupuesto 9 se queda (de él salió una factura del panel) y la factura 120 también (está rectificada desde el panel).
igual((await uno("select public.ventas_series_previsto($1::text[]) r", [["1", " 8 "]])).r,
  { series: ["1", "8"], documentos: 3, presupuestos: 1, albaranes: 2, facturas: 0, lineas: 4, cobros: 0, bloqueados: 2 },
  "antes de borrar se sabe exactamente qué se va a quitar y qué no se puede");
igual(await importados(), ["albaran 1-40", "albaran 1-41", "albaran 9-3", "factura 1-120", "factura 9-5", "presupuesto 1-9", "presupuesto 8-1"].sort(), "y mirarlo no borra nada");
let rq = await quitar(["1", " 8 "], 1);
igual(rq, { borrados: 1, quedan: 2, bloqueados: 2 }, "va por tandas: borra una, dice cuántas quedan y cuántas no se pueden quitar");
igual((await series()).excluidas, ["1", "8"], "y desde la primera tanda las series quedan apuntadas para no volver a traerlas");
rq = await quitar(["1", "8"]);
igual(rq, { borrados: 2, quedan: 0, bloqueados: 2 }, "la siguiente termina");
igual(await quitar(["1", "8"]), { borrados: 0, quedan: 0, bloqueados: 2 }, "repetirlo no hace nada");
igual(await importados(), ["albaran 9-3", "factura 1-120", "factura 9-5", "presupuesto 1-9"],
  "quedan la serie 9 entera y, de la 1, lo que tiene algo colgando en el panel (la factura rectificada y el presupuesto del que salió una factura)");
await comoServidor();
igual([await cuenta("select count(*)::int n from public.ventas_lineas l where not exists (select 1 from public.ventas_documentos d where d.id = l.documento_id)"),
  await cuenta("select count(*)::int n from public.ventas_lineas l join public.ventas_documentos d on d.id = l.documento_id where d.origen = 'factusol' and d.serie = '9'"),
  await cuenta("select count(*)::int n from public.ventas_cobros c join public.ventas_documentos d on d.id = c.documento_id where d.origen = 'factusol' and d.serie = '9'"),
  await cuenta("select count(*)::int n from public.ventas_relaciones r join public.ventas_documentos d on d.id = r.destino_id where d.origen = 'factusol' and d.serie = '9'")], [0, 2, 1, 1],
  "sus líneas se van con ellos; las líneas, los cobros y el rastro de la serie 9 siguen");
igual({ panel: await cuenta("select count(*)::int n from public.ventas_documentos where origen = 'panel'"), clientes: await cuenta("select count(*)::int n from public.clientes"),
  articulos: await cuenta("select count(*)::int n from public.ventas_articulos"), audit: await cuenta("select count(*)::int n from public.audit_log where tabla = 'ventas_documentos'") },
  { ...antesSeries, audit: antesSeries.audit + 2 }, "no toca los documentos del panel, los clientes ni los artículos, y deja una fila de auditoría por tanda (no una por documento)");
igual((await q("select accion, registro_id r, detalles->'series' s, (detalles->>'documentos_borrados')::int n, actor_user_id a from public.audit_log where registro_id = 'series-factusol' order by created_at, id")).rows
  .map((r) => [r.accion, r.s, r.n, r.a]), [["eliminar", ["1", "8"], 1, SA], ["eliminar", ["1", "8"], 2, SA]], "con quién, qué series y cuántos documentos");
igual(await cuenta("select count(*)::int n from public.audit_log where tabla = 'ventas_series_excluidas'"), 0, "la lista de series excluidas no deja más filas de auditoría que esas");
// Readmitir: solo el super admin; no trae nada por sí solo.
await comoUsuario(EDITA);
await falla(q("select public.ventas_readmitir_series_factusol('{1}'::text[])"), /ventas_sin_permiso/, "readmitir una serie tampoco es de «Editar»");
await comoUsuario(SA);
igual((await uno("select public.ventas_readmitir_series_factusol('{8, x}'::text[]) r")).r, { readmitidas: 1 }, "el super admin readmite una serie");
igual((await series()).excluidas, ["1"], "y deja de estar excluida");
igual((await importados()).length, 4, "sin traer nada por sí sola");
await comoUsuario(EDITA);

// ─── 12 ter. Albaranes de Factusol editables ────────────────────────────────
await comoServidor();
await aplicar(EDITABLES);
await aplicar(EDITABLES);
await comoUsuario(EDITA);
const a7 = (numero, extra = {}) => ({ tipo: "albaran", serie: "7", ejercicio: 2025, numero, fecha: "2025-07-01", estado: "pendiente", cliente_codigo: 8, cliente_nombre: "Ana Pérez",
  neto: 10, base_imponible: 10, cuota_iva: 2.1, total: 12.1, observaciones: "De Factusol", lineas: [{ descripcion: "Cristal", cantidad: 1, precio: 10, iva_pct: 21, importe: 10 }], ...extra });
await importar({ documentos: [a7(1), a7(2)] });
const idA7 = async (n) => (await uno("select id from public.ventas_documentos where tipo = 'albaran' and serie = '7' and numero = $1", [n])).id;
const a71 = await idA7(1);
const a72 = await idA7(2);
await q("select public.ventas_guardar_documento($1, $2::jsonb)", [a71, JSON.stringify({ cliente_nombre: "Ana Pérez", observaciones: "Entregar por la tarde",
  lineas: [{ descripcion: "Cristal templado", cantidad: 2, precio: 10, iva_pct: 21 }] })]);
const ed = await doc(a71);
igual([ed.origen, ed.serie, ed.numero, ed.estado, ed.total], ["factusol", "7", 1, "pendiente", 24.2], "un albarán de Factusol se edita: conserva serie y número y recalcula el total");
ok((await uno("select editado_en_panel is not null e from public.ventas_documentos where id = $1", [a71])).e, "y queda apuntado que se retocó en el panel");
await q("update public.ventas_documentos set notas_privadas = 'ok' where id = $1", [a72]);
igual((await doc(a72)).total, 12.1, "uno sin retocar conserva el total de Factusol aunque se le pongan notas");
await importar({ documentos: [a7(1, { observaciones: "Otra vez", total: 99, lineas: [{ descripcion: "X", cantidad: 9, precio: 11, iva_pct: 21, importe: 99 }] }),
  a7(2, { observaciones: "Cambiado en Factusol" })] });
igual([(await doc(a71)).total, (await uno("select observaciones o from public.ventas_documentos where id = $1", [a71])).o], [24.2, "Entregar por la tarde"],
  "volver a importar no pisa el albarán retocado");
igual((await q("select descripcion d, cantidad::float c from public.ventas_lineas where documento_id = $1", [a71])).rows, [{ d: "Cristal templado", c: 2 }], "ni sus líneas");
igual((await uno("select observaciones o from public.ventas_documentos where id = $1", [a72])).o, "Cambiado en Factusol", "pero sí pone al día el que no se tocó");
await falla(q("delete from public.ventas_documentos where id = $1", [a71]), /ventas_documento_cerrado/, "un albarán de Factusol sigue sin borrarse");
await falla(q("select public.ventas_guardar_documento($1, '{\"lineas\": []}'::jsonb)", [pFs.id]), /ventas_documento_cerrado/, "y los presupuestos de Factusol siguen cerrados");
await falla(q("select public.ventas_guardar_documento($1, '{\"lineas\": []}'::jsonb)", [fFs.id]), /ventas_documento_cerrado/, "y las facturas");
const fDeA7 = (await uno("select public.ventas_convertir($1::uuid[], 'factura') id", [[a71]])).id;
igual([(await doc(fDeA7)).total, (await doc(a71)).estado], [24.2, "facturado"], "el albarán retocado se factura con lo que se cambió");
await comoUsuario(SA);
await quitar(["7"]);
igual((await importados()).filter((x) => x.includes(" 7-")), ["albaran 7-1"], "quitar la serie se lleva el que no se tocó (el facturado queda bloqueado)");
await comoServidor();
await db.exec(adaptar(ROLLBACK_EDITABLES));
igual(await cuenta("select count(*)::int n from information_schema.columns where table_name = 'ventas_documentos' and column_name = 'editado_en_panel'"), 0,
  "la vuelta atrás quita la marca de retocado");
await comoUsuario(EDITA);
await falla(q("select public.ventas_guardar_documento($1, '{\"lineas\": []}'::jsonb)", [a71]), /ventas_documento_cerrado/, "y los albaranes de Factusol vuelven a estar cerrados");
await comoServidor();
await aplicar(EDITABLES);

// ─── 12 quater. Facturas emitidas editables ───────────────────────────────────
await aplicar(FACTURAS_EDITABLES);
await aplicar(FACTURAS_EDITABLES);
await comoUsuario(EDITA);
const f6 = (numero, extra = {}) => ({ tipo: "factura", serie: "6", ejercicio: 2025, numero, fecha: "2025-08-01", estado: "emitida", cliente_codigo: 8, cliente_nombre: "Ana Pérez",
  neto: 10, base_imponible: 10, cuota_iva: 2.1, total: 12.1, estado_cobro: "pendiente", observaciones: "De Factusol",
  lineas: [{ descripcion: "Cristal", cantidad: 1, precio: 10, iva_pct: 21, importe: 10 }], cobros: [], ...extra });
await importar({ documentos: [f6(1), f6(2)] });
const idF6 = async (n) => (await uno("select id from public.ventas_documentos where tipo = 'factura' and serie = '6' and numero = $1", [n])).id;
const f61 = await idF6(1);
const f62 = await idF6(2);
await q("select public.ventas_guardar_documento($1, $2::jsonb)", [f61, JSON.stringify({ cliente_nombre: "Ana Pérez", observaciones: "Corregida",
  lineas: [{ descripcion: "Cristal templado", cantidad: 2, precio: 10, iva_pct: 21 }, { descripcion: "Colocación", cantidad: 1, precio: 5, iva_pct: 21 }] })]);
const ef = await doc(f61);
igual([ef.origen, ef.serie, ef.numero, ef.estado, ef.total], ["factusol", "6", 1, "emitida", 30.25],
  "una factura de Factusol se edita: conserva serie, número y estado y recalcula el total");
ok((await uno("select editado_en_panel is not null e from public.ventas_documentos where id = $1", [f61])).e, "y queda apuntada como retocada");
await q("update public.ventas_documentos set serie = 'Z', numero = 99, estado = 'borrador' where id = $1", [f62]);
igual([(await doc(f62)).serie, (await doc(f62)).numero, (await doc(f62)).estado, (await doc(f62)).total], ["6", 2, "emitida", 12.1],
  "una sin retocar no cambia de serie, número ni estado, y conserva el total de Factusol");
await importar({ documentos: [f6(1, { observaciones: "Otra vez", total: 99, estado_cobro: "cobrada", cobros: [{ fecha: "2025-09-01", importe: 30.25 }],
  lineas: [{ descripcion: "X", cantidad: 9, precio: 11, iva_pct: 21, importe: 99 }] }), f6(2, { observaciones: "Cambiada en Factusol" })] });
const tras = await uno("select observaciones o, total::float t, cobrado::float c, estado_cobro ec from public.ventas_documentos where id = $1", [f61]);
igual([tras.o, tras.t], ["Corregida", 30.25], "volver a importar no pisa la factura retocada");
igual([tras.c, tras.ec], [30.25, "cobrada"], "pero sí pone al día lo cobrado en Factusol");
igual((await q("select descripcion d from public.ventas_lineas where documento_id = $1 order by posicion", [f61])).rows.map((r) => r.d), ["Cristal templado", "Colocación"],
  "ni sus líneas");
igual((await uno("select observaciones o from public.ventas_documentos where id = $1", [f62])).o, "Cambiada en Factusol", "la que no se tocó sí se pone al día");
await falla(q("delete from public.ventas_documentos where id = $1", [f61]), /ventas_documento_cerrado/, "una factura de Factusol sigue sin borrarse");
const antesF2 = await doc(f2);
await q("select public.ventas_guardar_documento($1, $2::jsonb)", [f2, JSON.stringify({ cliente_nombre: "Carpintería Sol SL", fecha: "2027-01-01", serie: "Q",
  lineas: [{ descripcion: "Mampara corregida", cantidad: 1, precio: 200, iva_pct: 21 }] })]);
const trasF2 = await doc(f2);
igual([trasF2.serie, trasF2.numero, trasF2.estado, trasF2.total, (await uno("select fecha::text f from public.ventas_documentos where id = $1", [f2])).f],
  [antesF2.serie, antesF2.numero, "emitida", 242, "2026-12-15"], "una factura emitida en el panel se edita: conserva serie, número, estado y fecha, y recalcula el total");
await falla(q("delete from public.ventas_documentos where id = $1", [f2]), /ventas_documento_cerrado/, "y sigue sin borrarse");
await falla(q("select public.ventas_guardar_documento($1, '{\"lineas\": []}'::jsonb)", [pFs.id]), /ventas_documento_cerrado/, "ni los presupuestos de Factusol");
await q("select public.ventas_guardar_documento($1, $2::jsonb)", [a71, JSON.stringify({ cliente_nombre: "Ana Pérez", lineas: [{ descripcion: "Cristal", cantidad: 3, precio: 10, iva_pct: 21 }] })]);
igual((await doc(a71)).total, 36.3, "y los albaranes de Factusol se siguen editando");
await comoServidor();
await db.exec(adaptar(ROLLBACK_FACTURAS_EDITABLES));
await comoUsuario(EDITA);
await falla(q("select public.ventas_guardar_documento($1, '{\"lineas\": []}'::jsonb)", [f62]), /ventas_documento_cerrado/,
  "la vuelta atrás vuelve a cerrar las facturas de Factusol");
await falla(q("select public.ventas_guardar_documento($1, '{\"lineas\": []}'::jsonb)", [f2]), /ventas_documento_cerrado/, "y las emitidas en el panel");
await q("select public.ventas_guardar_documento($1, $2::jsonb)", [a71, JSON.stringify({ cliente_nombre: "Ana Pérez", lineas: [{ descripcion: "Cristal", cantidad: 1, precio: 10, iva_pct: 21 }] })]);
igual((await doc(a71)).total, 12.1, "y deja los albaranes de Factusol como estaban: editables");
await comoServidor();
await aplicar(FACTURAS_EDITABLES);
await db.exec(adaptar(ROLLBACK_FACTURAS_EDITABLES));
await db.exec(adaptar(ROLLBACK_EDITABLES));

// ─── 12 quinquies. Códigos automáticos de cliente y artículo ───────────────────
await aplicar(CODIGOS);
await aplicar(CODIGOS);
const siguiente = async (que) => (await uno("select public.ventas_siguiente_codigo($1) c", [que])).c;
await comoUsuario(VER);
const maxCli = (await uno("select coalesce(max(codigo), 0) m from public.clientes")).m;
igual(await siguiente("cliente"), String(maxCli + 1), "con «Ver» se pide el siguiente código de cliente: el mayor + 1");
await comoUsuario(EDITA);
await q("insert into public.ventas_articulos (codigo, descripcion) values ('900', 'Numérico'), ('ZZ9999', 'Con letras'), ('0099', 'Con ceros')");
igual(await siguiente("articulo"), "901", "el de artículo es el mayor código solo de números + 1 (los que llevan letras no cuentan)");
const conCodigo = await uno("insert into public.clientes (nombre, codigo) values ('Cliente con código', $1) returning codigo", [maxCli + 1]);
igual(conCodigo.codigo, maxCli + 1, "un cliente nuevo del panel se guarda con su código");
igual(await siguiente("cliente"), String(maxCli + 2), "y el siguiente ya cuenta con él");
await falla(q("insert into public.clientes (nombre, codigo) values ('Repetido', $1)", [maxCli + 1]), /clientes_codigo_uidx|duplicate/, "dos clientes no pueden tener el mismo código");
await falla(q("select public.ventas_siguiente_codigo('factura')"), /ventas_codigo_tipo/, "solo hay códigos automáticos de cliente y de artículo");
await comoUsuario(STAFF);
await falla(q("select public.ventas_siguiente_codigo('cliente')"), /ventas_sin_permiso/, "sin «Ver» en Ventas no se pide");
await comoWeb();
await falla(q("select public.ventas_siguiente_codigo('cliente')"), /permission denied|ventas_sin_permiso/, "ni desde la web");
await comoServidor();
await db.exec(adaptar(ROLLBACK_CODIGOS));
igual(await cuenta("select count(*)::int n from pg_proc where proname = 'ventas_siguiente_codigo'"), 0, "la vuelta atrás quita la función");
igual(await cuenta("select count(*)::int n from public.clientes where codigo = $1", [maxCli + 1]), 1, "y los códigos puestos se quedan");
await aplicar(CODIGOS);
await q("delete from public.clientes where codigo = $1", [maxCli + 1]);

// ─── 12 sexies. Código automático de cliente 9XXXX ──────────────────────────
await aplicar(CODIGOS_9);
await aplicar(CODIGOS_9);
await comoUsuario(EDITA);
await q("insert into public.clientes (nombre, codigo) values ('Fuera de la serie', 123456)");
igual(await siguiente("cliente"), "90001", "sin ninguno en la serie, el primero automático es 90001 (los de fuera no cuentan)");
await q("insert into public.clientes (nombre, codigo) values ('Serie A', 90001), ('Serie B', 90057)");
igual(await siguiente("cliente"), "90058", "después, el mayor de la serie 9XXXX + 1");
igual(await siguiente("articulo"), "901", "los artículos siguen igual");
await q("insert into public.clientes (nombre, codigo) values ('Último', 99999)");
await falla(q("select public.ventas_siguiente_codigo('cliente')"), /ventas_codigos_agotados/, "con la serie llena pide ponerlo a mano");
await comoServidor();
await db.exec(adaptar(ROLLBACK_CODIGOS_9));
await comoUsuario(EDITA);
igual(await siguiente("cliente"), "123457", "la vuelta atrás deja el mayor + 1 de antes");
await comoServidor();
await aplicar(CODIGOS_9);
await db.exec(adaptar(ROLLBACK_CODIGOS_9));
await db.exec(adaptar(ROLLBACK_CODIGOS));
await q("delete from public.clientes where codigo in (123456, 90001, 90057, 99999)");

// ─── 13. Vuelta atrás y reaplicación ────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK_SERIES));
igual(await cuenta("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'ventas\\_%series%'") +
  await cuenta("select count(*)::int n from pg_class where relname = 'ventas_series_excluidas'"), 0, "la vuelta atrás de las series quita sus funciones y su tabla");
await aplicar(SERIES);
igual(await cuenta("select count(*)::int n from public.ventas_series_excluidas"), 0, "y se vuelve a aplicar");
await db.exec(adaptar(ROLLBACK_SERIES));
// Primero la de las tandas: la importación vuelve a ser la de antes y sigue funcionando.
await db.exec(adaptar(ROLLBACK_TANDAS));
ok(!/statement_timeout/.test(await margen()) && /search_path=public/.test(await margen()), "la vuelta atrás de las tandas quita el margen de 45 segundos");
await comoUsuario(EDITA);
res = await importar(lote);
igual([res.documentos, res.lineas, res.relaciones, res.omitidos], [3, 3, 1, 1], "y la importación de antes sigue funcionando");
await comoServidor();
await aplicar(TANDAS);
await comoUsuario(EDITA);
res = await importar(lote);
igual([res.documentos, res.lineas, res.relaciones, res.omitidos], [3, 3, 1, 1], "y se vuelve a aplicar: repetir una importación da lo mismo");
await comoServidor();
await db.exec(adaptar(ROLLBACK_TANDAS));
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1)", [TABLAS]), 0,
  "la vuelta atrás quita todas las tablas");
igual(await cuenta("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'ventas\\_%'"), 0, "y sus funciones");
igual(await cuenta("select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'clientes' and column_name in ('codigo', 'en_proyectos', 'regimen_iva')"), 0,
  "y las columnas añadidas a clientes");
igual((await q("select nombre from public.clientes")).rows, [{ nombre: "Carpintería Sol SL" }], "el cliente de Proyectos se queda; los de Factusol se van");
igual(await cuenta("select count(*)::int n from pg_trigger where tgname = 'trg_auditoria' and tgrelid = 'public.clientes'::regclass and pg_get_triggerdef(oid) !~ 'ventas'"), 1,
  "y clientes vuelve a su auditoría de siempre");
await aplicar(MIGRACION);
igual(await cuenta("select count(*)::int n from public.ventas_config"), 1, "y se vuelve a aplicar");

console.log(`test-ventas: ${comprobaciones} comprobaciones OK`);
