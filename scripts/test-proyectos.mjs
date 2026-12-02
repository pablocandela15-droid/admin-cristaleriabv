// Proyectos, fase 1 (supabase/migrations/20261201100000_proyectos.sql) y su vuelta atrás, encima de todas las
// anteriores, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; RLS y barrera de sesión; la web (anon) no lee nada; con «Ver» en proyectos se
// lee y no se cambia; con «Editar» se crean clientes, proyectos, líneas, horas y asignaciones; sin la sección no se ve
// nada; el número PR-AAAA-NNNN no se reutiliza ni cambia; el estado apunta cuándo cambió; los CHECK (descuentos,
// mano de obra, IVA 0 % con motivo, categoría de mano de obra); las facturas se ven desde Proyectos sin el permiso de
// Facturas; las FK con Visitas técnicas; y la vuelta atrás y su reaplicación.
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
].map(leer));
const MIGRACION = await leer("supabase/migrations/20261201100000_proyectos.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261201100000_proyectos_ROLLBACK.sql");
const MIGRACION_PP = await leer("supabase/migrations/20261201120000_proyectos_presupuestos_proveedor.sql");
const ROLLBACK_PP = await leer("supabase/rollbacks/20261201120000_proyectos_presupuestos_proveedor_ROLLBACK.sql");
const MIGRACION_CHAT = await leer("supabase/migrations/20261201140000_proyectos_chat.sql");
const ROLLBACK_CHAT = await leer("supabase/rollbacks/20261201140000_proyectos_chat_ROLLBACK.sql");
const MIGRACION_FOTOS = await leer("supabase/migrations/20261201410000_chat_fotos.sql");
const ROLLBACK_FOTOS = await leer("supabase/rollbacks/20261201410000_chat_fotos_ROLLBACK.sql");
const MIGRACION_REF = await leer("supabase/migrations/20261201600000_chat_referencias.sql");
const ROLLBACK_REF = await leer("supabase/rollbacks/20261201600000_chat_referencias_ROLLBACK.sql");
const MIGRACION_CONV = await leer("supabase/migrations/20261201610000_chat_conversaciones.sql");
const ROLLBACK_CONV = await leer("supabase/rollbacks/20261201610000_chat_conversaciones_ROLLBACK.sql");
const MIGRACION_CONOC = await leer("supabase/migrations/20261202120000_catalogos_conocimiento.sql");
const ROLLBACK_CONOC = await leer("supabase/rollbacks/20261202120000_catalogos_conocimiento_ROLLBACK.sql");
const MIGRACION_TEXTOS = await leer("supabase/migrations/20261201150000_catalogos_textos.sql");
const ROLLBACK_TEXTOS = await leer("supabase/rollbacks/20261201150000_catalogos_textos_ROLLBACK.sql");
const sinAuditoria =(sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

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
await aplicar(MIGRACION_PP);
await aplicar(MIGRACION_PP);
await aplicar(MIGRACION_CHAT);
await aplicar(MIGRACION_CHAT);

const TABLAS = ["proyectos_config", "clientes", "proyectos", "proyecto_lineas", "proyecto_horas", "proyecto_facturas",
  "facturas_stock", "proyectos_numeracion"];
igual((await q("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1) and not relrowsecurity",
  [TABLAS])).rows, [], "todas con RLS");
igual(await cuenta("select count(*)::int n from pg_policies where tablename = 'proyectos_numeracion'"), 0, "el contador, sin políticas");
igual(await cuenta("select count(*)::int n from pg_policies where policyname = 'acceso_panel_no_bloqueado' and permissive = 'RESTRICTIVE' and tablename = any($1)", [TABLAS]), 7,
  "las del panel, con la barrera de sesión bloqueada");
const cfg = await uno("select mano_obra, euros_cada_10km::float e, multiplicador_minimo::float m, material_general_pct::float g, cobro_presupuesto c from public.proyectos_config");
igual(cfg.mano_obra.oficial, { coste: 22, venta: 30 }, "oficial 22 €/h de coste y 30 de venta");
igual([cfg.e, cfg.m, cfg.g], [10, 2, 3], "10 € cada 10 km, ×2 y 3 % de material general");
igual(cfg.c, { sencillo: 20, medio: 50, complejo: 80 }, "presupuesto de 20, 50 u 80 €");

await falla(q(`update public.proyectos_config set mano_obra = '{"oficial":{"coste":22,"venta":30}}'`), /check/, "faltan peón y aprendiz");
await falla(q(`update public.proyectos_config set cobro_presupuesto = '{"sencillo":20,"medio":"x","complejo":80}'`), /check/, "cobro no numérico");
await falla(q("update public.proyectos_config set multiplicador_minimo = 0.5"), /check/, "multiplicador por debajo de 1");

// ─── 2. Usuarios ────────────────────────────────────────────────────────────
const usuarios = [[SA, "sa@example.com"], [VER, "ver@example.com"], [EDITA, "edita@example.com"], [STAFF, "staff@example.com"]];
await db.exec(`
  insert into auth.users (id, email) values ${usuarios.map(([id, e]) => `('${id}', '${e}')`).join(", ")};
  insert into auth.sessions (id, user_id) values ${usuarios.map(([id]) => `('${sesion(id)}', '${id}')`).join(", ")};
  insert into public.super_admins (user_id, email) values ('${SA}', 'sa@example.com');
  insert into public.user_roles (user_id, role) values ${usuarios.slice(1).map(([id]) => `('${id}', 'staff')`).join(", ")};
  insert into public.user_permissions (user_id, section_key, can_view, can_edit) values
    ('${VER}', 'proyectos', true, false), ('${EDITA}', 'proyectos', true, true), ('${STAFF}', 'dashboard', true, true);
`);

// Datos de Facturas (como los dejaría el OCR).
await comoServidor();
const prov = await uno("insert into public.proveedores (nombre, cif) values ('Sedatec SL', 'B12345678') returning id");
const fac = await uno(`insert into public.facturas (proveedor, cif, numero_documento, fecha, subtotal, iva, total, proveedor_id)
                       values ('Sedatec SL', 'B12345678', 'F-100', '2026-11-28', 1108.63, 232.81, 1341.44, $1) returning id`, [prov.id]);
const fac2 = await uno(`insert into public.facturas (proveedor, numero_documento, fecha, subtotal, iva, total, proveedor_id)
                        values ('Sedatec SL', 'F-101', '2026-11-29', 86.40, 18.14, 104.54, $1) returning id`, [prov.id]);

// ─── 3. Lectura y escritura según el permiso ────────────────────────────────
await comoWeb();
await falla(q("select * from public.clientes"), /permission denied/, "la web (anon) no lee clientes");
await falla(q("select * from public.proyectos_buscar_facturas()"), /permission denied/, "ni busca facturas");

await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.proyectos_config"), 0, "sin la sección no ve los ajustes");
igual(await cuenta("select count(*)::int n from public.proyectos_buscar_facturas()"), 0, "ni las facturas desde Proyectos");
await falla(q("insert into public.clientes (nombre) values ('X')"), /row-level security/, "ni crea clientes");

await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.proyectos_config"), 1, "con «Ver» lee los ajustes");
await falla(q("insert into public.clientes (nombre) values ('X')"), /row-level security/, "pero no crea clientes");
igual((await q("update public.proyectos_config set validez_dias = 15 returning id")).rows.length, 0, "ni cambia los ajustes");
igual(await cuenta("select count(*)::int n from public.proyectos_buscar_facturas()"), 2, "y ve las facturas desde Proyectos sin el permiso de Facturas");
igual(await q("select count(*)::int n from public.facturas").then((r) => r.rows[0].n, () => 0), 0, "aunque la tabla de Facturas no la ve");

await comoUsuario(EDITA);
const cli = await uno(`insert into public.clientes (nombre, tipo, descuentos, cobra_visita) values ('Vaper Ilice', 'constructora', '{"vidrio":5,"aluminio":3}', false) returning id`);
await falla(q(`insert into public.clientes (nombre, descuentos) values ('Mal', '{"vidrio":120}')`), /check/, "descuento por encima del 100 %");
await falla(q(`insert into public.clientes (nombre, tipo) values ('Mal', 'marciano')`), /check/, "tipo de cliente desconocido");
const p1 = await uno(`insert into public.proyectos (nombre, cliente_id, tipo_trabajo, distancia_km, numero) values ('Reforma Sant Antoni del Plà', $1, 'vidrio', 20, 'X') returning id, numero, estado`, [cli.id]);
const anio = new Date().getFullYear();
igual(p1.numero, `PR-${anio}-0001`, "número PR-AAAA-0001 (lo que se mande se ignora)");
igual(p1.estado, "iniciado", "empieza en «Proyecto iniciado»");
const antes = await uno("select estado_en from public.proyectos where id = $1", [p1.id]);
await q("update public.proyectos set estado = 'presupuesto', numero = 'PR-0000-9999' where id = $1", [p1.id]);
const desp = await uno("select numero, estado, estado_en >= $2::timestamptz x from public.proyectos where id = $1", [p1.id, antes.estado_en]);
igual([desp.numero, desp.estado, desp.x], [`PR-${anio}-0001`, "presupuesto", true], "el número no cambia y el estado apunta cuándo cambió");
await falla(q("update public.proyectos set estado = 'pensando' where id = $1", [p1.id]), /check/, "estado desconocido");

await q(`insert into public.proyecto_lineas (proyecto_id, tipo, partida, descripcion, proveedor_id, cantidad, coste_unitario, precio_unitario, descuento_pct)
         values ($1, 'material', 'vidrio', 'Doble acristalamiento, 17 piezas', $2, 1, 1068.63, 2250, 5)`, [p1.id, prov.id]);
await q(`insert into public.proyecto_lineas (proyecto_id, tipo, partida, categoria_mo, descripcion, cantidad, coste_unitario, precio_unitario)
         values ($1, 'mano_obra', 'mano_obra', 'oficial', 'Oficial', 8, 22, 30)`, [p1.id]);
await falla(q(`insert into public.proyecto_lineas (proyecto_id, tipo, partida, descripcion, iva_pct) values ($1, 'material', 'vidrio', 'Sin motivo', 0)`, [p1.id]),
  /check/, "IVA 0 % sin motivo");
await q(`insert into public.proyecto_lineas (proyecto_id, tipo, partida, descripcion, iva_pct, motivo_iva) values ($1, 'material', 'aluminio', 'Ventanas', 0, 'Inversión del sujeto pasivo (art. 84.Uno.2.f LIVA)')`, [p1.id]);
await falla(q(`insert into public.proyecto_lineas (proyecto_id, tipo, partida, descripcion) values ($1, 'mano_obra', 'mano_obra', 'Sin categoría')`, [p1.id]),
  /check/, "mano de obra sin categoría");
await falla(q(`insert into public.proyecto_lineas (proyecto_id, tipo, partida, descripcion, iva_pct) values ($1, 'material', 'vidrio', 'IVA raro', 7)`, [p1.id]),
  /check/, "solo 21, 10 o 0 % de IVA");
await q("insert into public.proyecto_horas (proyecto_id, categoria_mo, horas) values ($1, 'oficial', 10)", [p1.id]);
await q("insert into public.proyecto_facturas (proyecto_id, factura_id) values ($1, $2)", [p1.id, fac.id]);
await falla(q("insert into public.proyecto_facturas (proyecto_id, factura_id) values ($1, $2)", [p1.id, fac.id]), /duplicate|unique/, "una factura, una vez por proyecto");
await q("insert into public.facturas_stock (factura_id) values ($1)", [fac2.id]);

const det = await q("select factura_id, proveedor, importe_proyecto::float i, compartida from public.proyecto_facturas_detalle($1)", [p1.id]);
igual(det.rows, [{ factura_id: fac.id, proveedor: "Sedatec SL", i: 1108.63, compartida: false }], "la factura asignada, entera, con su proveedor");
const sin = await q("select factura_id from public.proyectos_buscar_facturas(null, true)");
igual(sin.rows, [], "la asignada y la de stock no salen como pendientes");
const busc = await uno("select proyectos, stock from public.proyectos_buscar_facturas('F-101')");
igual([busc.proyectos, busc.stock], [[], true], "la de stock se ve marcada");

// Segundo proyecto: número siguiente y reparto de una factura.
const p2 = await uno("insert into public.proyectos (nombre, cliente_id) values ('Mampara baño', $1) returning id, numero", [cli.id]);
igual(p2.numero, `PR-${anio}-0002`, "el siguiente número");
await q("insert into public.proyecto_facturas (proyecto_id, factura_id, importe) values ($1, $2, 100)", [p2.id, fac.id]);
igual((await uno("select compartida from public.proyecto_facturas_detalle($1)", [p1.id])).compartida, true, "la factura repartida se marca compartida");
await q("delete from public.proyectos where id = $1", [p2.id]);
const p3 = await uno("insert into public.proyectos (nombre, cliente_id) values ('Espejo', $1) returning numero", [cli.id]);
igual(p3.numero, `PR-${anio}-0003`, "un número borrado no se reutiliza");
await falla(q("delete from public.clientes where id = $1", [cli.id]), /foreign key|violates/, "un cliente con proyectos no se borra");

await q("update public.proyectos_config set material_general_pct = 4");
igual((await uno("select material_general_pct::float g from public.proyectos_config")).g, 4, "con «Editar» cambia los ajustes");

// Presupuestos de proveedores (20261201120000).
const nuevoProv = (await uno("select public.proyectos_crear_proveedor('Cristalería F.Sola S.L.') id")).id;
igual((await uno("select public.proyectos_crear_proveedor('cristalería f.sola s.l.') id")).id, nuevoProv, "crear un proveedor que ya existe devuelve el mismo");
const lineasPP = JSON.stringify([{ ref: "V1", descripcion: "4/16/4", cantidad: 2.32, unidad: "m2", importe: 87.02 }]);
await q("insert into public.proyecto_presupuestos_proveedor (proyecto_id, proveedor_id, numero, base, lineas, elegido) values ($1, $2, 'PR-2612626', 1068.63, $3, true)", [p1.id, prov.id, lineasPP]);
await q("insert into public.proyecto_presupuestos_proveedor (proyecto_id, proveedor_id, numero, base, lineas) values ($1, $2, '267054', 1194.70, '[]')", [p1.id, nuevoProv]);
await falla(q("update public.proyecto_presupuestos_proveedor set elegido = true where numero = '267054'"), /duplicate|unique/, "solo un presupuesto elegido por proyecto y partida");
await falla(q(`insert into public.proyecto_presupuestos_proveedor (proyecto_id, proveedor_id, lineas) values ($1, $2, '[{"importe":3}]')`, [p1.id, prov.id]), /check/, "cada línea necesita descripción");
await falla(q(`insert into public.proyecto_presupuestos_proveedor (proyecto_id, proveedor_id, lineas) values ($1, $2, '{"a":1}')`, [p1.id, prov.id]), /check/, "las líneas son una lista");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.proyecto_presupuestos_proveedor"), 2, "con «Ver» se ven los presupuestos de proveedores");
await falla(q("insert into public.proyecto_presupuestos_proveedor (proyecto_id, proveedor_id) values ($1, $2)", [p1.id, prov.id]), /row-level security|permission/, "con «Ver» no se crean");
await falla(q("select public.proyectos_crear_proveedor('Otro')"), /permiso/, "con «Ver» no se crean proveedores");
await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.proyecto_presupuestos_proveedor"), 0, "sin la sección no se ven");

// Chat (20261201140000): catálogos con buscador y búsquedas para la IA (solo service_role).
await comoServidor();
await q(`insert into public.catalogos_paginas (catalogo_id, proveedor, titulo, url, pagina, texto) values
  ('vbh--greenteq-ventana', 'VBH Iberia', 'greenteQ ventana', 'https://www.vbh.com.es/v.pdf', 3, 'Manillas de ventana con llave. Cremonas oscilobatientes de aluminio.'),
  ('vbh--greenteq-ventana', 'VBH Iberia', 'greenteQ ventana', 'https://www.vbh.com.es/v.pdf', 4, 'Bisagras para puertas correderas.'),
  ('profiltek--seleccion', 'Profiltek', 'Selección 2026-27', null, 10, 'Mamparas de baño con perfilería de aluminio y vidrio templado.')`);
const cat = await q("select catalogo_id, pagina from public.chat_buscar_catalogos('¿Qué manillas oscilobatientes tenéis para ventanas?', 6)");
igual(cat.rows[0], { catalogo_id: "vbh--greenteq-ventana", pagina: 3 }, "el buscador encuentra la página de manillas (plurales y sin acentos)");
igual((await q("select pagina from public.chat_buscar_catalogos('mampára', 6)")).rows.map((x) => x.pagina), [10], "sin importar el acento");
igual((await q("select * from public.chat_buscar_catalogos('', 6)")).rows, [], "sin palabras no busca nada");
await q("insert into public.productos_factura (factura_id, nombre, cantidad, unidad, precio_unitario, total) values ($1, 'Vidrio laminado 4+4 incoloro', 3, 'm2', 30, 90)", [fac.id]);
igual((await q("select producto, proveedor from public.chat_buscar_facturas('laminado 4+4', null, null, null, 40)")).rows,
  [{ producto: "Vidrio laminado 4+4 incoloro", proveedor: "Sedatec SL" }], "busca líneas de facturas por producto");
igual((await q("select producto from public.chat_buscar_facturas(null, 'sedatec', null, null, 40)")).rows.length, 1, "y por proveedor");
igual((await q("select producto from public.chat_buscar_facturas('templado', null, null, null, 40)")).rows, [], "sin coincidencias, nada");
const pry = await uno("select numero, cliente, coste_previsto::float c from public.chat_buscar_proyectos('sant antoni', 15)");
igual([pry.numero, pry.cliente], [p1.numero, "Vaper Ilice"], "busca proyectos por nombre, con su cliente");
await comoUsuario(VER);
igual(await cuenta("select count(*)::int n from public.catalogos_paginas"), 3, "con «Ver» se leen los catálogos");
await falla(q("select * from public.chat_buscar_catalogos('manillas', 6)"), /permission denied/, "las búsquedas del chat, solo para el servidor");
await falla(q("insert into public.catalogos_paginas (catalogo_id, proveedor, titulo, pagina, texto) values ('x-y', 'X', 'X', 1, 'x')"), /row-level security|permission/, "nadie del panel escribe catálogos");
await comoUsuario(STAFF);
igual(await cuenta("select count(*)::int n from public.catalogos_paginas"), 0, "sin la sección no se leen los catálogos");

// Textos de catálogos (20261201150000): se cargan, se buscan, repetir es seguro y la vuelta atrás los quita.
await comoServidor();
const paginasAntes = await cuenta("select count(*)::int n from public.catalogos_paginas");
await db.exec(MIGRACION_TEXTOS);
const cargadas = (await cuenta("select count(*)::int n from public.catalogos_paginas")) - paginasAntes;
ok(cargadas > 300, `se cargan las páginas de los catálogos (${cargadas})`);
await db.exec(MIGRACION_TEXTOS);
igual((await cuenta("select count(*)::int n from public.catalogos_paginas")) - paginasAntes, cargadas, "aplicarla otra vez no duplica");
ok((await cuenta("select count(distinct pagina)::int n from public.catalogos_paginas where catalogo_id = 'aramar--catalogo-6-0'")) > 50, "Aramar 6.0 va página a página");
ok((await q("select 1 from public.chat_buscar_catalogos('Hegox corredera', 6) where catalogo_id like 'aramar--%'")).rows.length > 0, "el buscador encuentra Hegox en Aramar");
// Búsqueda por referencia (20261201600000): el código tal cual, sin mayúsculas ni separadores.
await db.exec(MIGRACION_REF);
await db.exec(MIGRACION_REF);
const porRef = (await q("select catalogo_id, pagina, exacta, texto from public.chat_buscar_referencia('es 0750/2013', 6)")).rows;
igual(porRef.map((x) => [x.catalogo_id, x.pagina]), [["aramar--catalogo-6-0", 2]], "encuentra la referencia aunque se escriba con otros separadores");
ok(porRef[0].exacta && /0750/.test(porRef[0].texto), "como palabra suelta y con el trozo donde aparece");
const g8 = (await q("select exacta from public.chat_buscar_referencia('g800', 12)")).rows;
ok(g8.length > 0 && g8[0].exacta, "G800 sin importar mayúsculas, primero las coincidencias exactas");
igual((await q("select * from public.chat_buscar_referencia('a-1', 6)")).rows, [], "menos de 3 letras o cifras no busca");
igual((await q("select * from public.chat_buscar_referencia('zzq99999', 6)")).rows, [], "una referencia que no existe, nada");
await comoUsuario(VER);
await falla(q("select * from public.chat_buscar_referencia('g800', 6)"), /permission denied/, "la búsqueda por referencia, solo para el servidor");
await comoServidor();
await db.exec(ROLLBACK_REF);
igual(await cuenta("select count(*)::int n from pg_proc where proname = 'chat_buscar_referencia'"), 0, "la vuelta atrás quita la búsqueda por referencia");
await db.exec(MIGRACION_REF);
await db.exec(ROLLBACK_TEXTOS);
igual(await cuenta("select count(*)::int n from public.catalogos_paginas"), paginasAntes, "la vuelta atrás quita solo esas páginas");

// Conocimiento (20261202120000): resumen por catálogo e importación desde el panel (solo quien edita Proyectos).
await aplicar(MIGRACION_CONOC);
await aplicar(MIGRACION_CONOC);
igual(await cuenta("select count(*)::int n from pg_trigger where tgname = 'trg_auditoria' and tgrelid = 'public.catalogos_paginas'::regclass"), 0, "los textos de catálogos no se auditan");
const tarifa = { catalogo_id: "persilevante--tarifa-prueba", proveedor: "PersiLevante", titulo: "Tarifa de prueba", url: null, uso_interno: true,
  paginas: [{ pagina: 1, texto: "Eje octogonal 40 código 1234567890 12,50 €" }, { pagina: 2, texto: "Cápsula 40" }, { pagina: 3, texto: "  " }] };
await comoUsuario(VER);
await falla(q("select public.chat_catalogos_importar($1)", [JSON.stringify(tarifa)]), /editar Proyectos/, "con solo «Ver» no se importa");
await comoUsuario(EDITA);
igual((await uno("select public.chat_catalogos_importar($1) n", [JSON.stringify(tarifa)])).n, 2, "quien edita Proyectos importa (sin páginas vacías)");
igual((await uno("select public.chat_catalogos_importar($1) n", [JSON.stringify({ ...tarifa, paginas: [tarifa.paginas[0]] })])).n, 1, "importar otra vez sustituye las páginas");
await falla(q("select public.chat_catalogos_importar($1)", [JSON.stringify({ ...tarifa, catalogo_id: "../x" })]), /no válido/, "identificador con formato fijo");
await comoUsuario(VER);
const resumen = (await q("select catalogo_id, proveedor, paginas, uso_interno from public.chat_catalogos_resumen() where proveedor = 'PersiLevante'")).rows;
igual(resumen, [{ catalogo_id: "persilevante--tarifa-prueba", proveedor: "PersiLevante", paginas: 1, uso_interno: true }], "el resumen da un renglón por catálogo");
await falla(q("select public.chat_catalogos_quitar('persilevante--tarifa-prueba')"), /editar Proyectos/, "con solo «Ver» no se quita");
await comoUsuario(STAFF);
igual((await q("select * from public.chat_catalogos_resumen()")).rows, [], "sin la sección no se ve el resumen");
await comoUsuario(EDITA);
igual((await uno("select public.chat_catalogos_quitar('persilevante--tarifa-prueba') n")).n, 1, "quien edita Proyectos lo quita");
await comoServidor();
await db.exec(ROLLBACK_CONOC);
igual(await cuenta("select count(*)::int n from pg_proc where proname like 'chat_catalogos_%'"), 0, "la vuelta atrás quita las funciones de Conocimiento");
await aplicar(MIGRACION_CONOC);

// Fotos del chat (20261201410000): cubo privado de caché; lo usa quien ve Proyectos o Facturas, con nombres fijos.
await aplicar(MIGRACION_FOTOS);
await aplicar(MIGRACION_FOTOS);
igual(await uno("select public, allowed_mime_types from storage.buckets where id = 'chat-fotos'"), { public: false, allowed_mime_types: ["image/png"] }, "cubo privado, solo PNG");
await comoUsuario(VER);
await q("insert into storage.objects (bucket_id, name) values ('chat-fotos', 'vbh--ventana--p12--a1b2.png')");
await falla(q("insert into storage.objects (bucket_id, name) values ('chat-fotos', '../otra.png')"), /row-level security/, "nombres fijos");
igual(await cuenta("select count(*)::int n from storage.objects where bucket_id = 'chat-fotos'"), 1, "con «Ver» se lee la foto");
igual((await q("delete from storage.objects where bucket_id = 'chat-fotos' returning name")).rows, [], "una foto de menos de 1 hora no se borra");
await comoServidor();
await q("update storage.objects set created_at = now() - interval '2 hours' where bucket_id = 'chat-fotos'");
await comoUsuario(VER);
igual((await q("delete from storage.objects where bucket_id = 'chat-fotos' returning name")).rows.length, 1, "la caducada sí");
await comoUsuario(STAFF);
await falla(q("insert into storage.objects (bucket_id, name) values ('chat-fotos', 'vbh--ventana--p1--a.png')"), /row-level security/, "sin la sección no se guardan");
await comoServidor();
await db.exec(adaptar(ROLLBACK_FOTOS));
igual(await cuenta("select count(*)::int n from pg_policies where policyname like 'chat_fotos_%'"), 0, "la vuelta atrás quita las políticas de las fotos");

// Historial del chat (20261201610000): cada usuario ve y borra solo sus conversaciones; sin auditoría.
await aplicar(MIGRACION_CONV);
await aplicar(MIGRACION_CONV);
igual(await cuenta("select count(*)::int n from pg_trigger where tgname = 'trg_auditoria' and tgrelid = 'public.chat_conversaciones'::regclass"), 0, "el historial no se audita");
await comoUsuario(VER);
const conv = await uno(`insert into public.chat_conversaciones (titulo, mensajes) values ('Manillas VBH', '[{"rol":"usuario","texto":"hola"}]') returning id, user_id`);
igual(conv.user_id, VER, "la conversación es de quien la crea");
await q("update public.chat_conversaciones set mensajes = mensajes || '[{\"rol\":\"asistente\",\"texto\":\"hola\"}]', user_id = $2 where id = $1", [conv.id, EDITA]);
igual(await uno("select user_id, jsonb_array_length(mensajes) n from public.chat_conversaciones where id = $1", [conv.id]), { user_id: VER, n: 2 }, "se continúa y no cambia de dueño");
await falla(q("insert into public.chat_conversaciones (user_id, titulo) values ($1, 'ajena')", [EDITA]), /row-level security/, "no se crean conversaciones a nombre de otro");
await comoUsuario(EDITA);
igual(await cuenta("select count(*)::int n from public.chat_conversaciones"), 0, "cada uno ve solo las suyas");
igual((await q("delete from public.chat_conversaciones returning id")).rows, [], "ni borra las de otro");
await comoUsuario(STAFF);
await falla(q("insert into public.chat_conversaciones (titulo) values ('x')"), /row-level security/, "sin Proyectos ni Facturas no hay historial");
await comoUsuario(VER);
igual((await q("delete from public.chat_conversaciones where id = $1 returning id", [conv.id])).rows.length, 1, "las propias se borran");
await comoServidor();
await db.exec(ROLLBACK_CONV);
igual(await cuenta("select count(*)::int n from pg_class where relname = 'chat_conversaciones'"), 0, "la vuelta atrás quita el historial");
await aplicar(MIGRACION_CONV);
await comoUsuario(EDITA);

// ─── 4. Visitas técnicas ────────────────────────────────────────────────────
igual(await cuenta("select count(*)::int n from pg_constraint where conname in ('visitas_tecnicas_cliente_fk', 'visitas_tecnicas_proyecto_fk')"), 2,
  "las visitas enlazan con clientes y proyectos (FK)");

// ─── 5. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(adaptar(ROLLBACK_CHAT));
igual(await cuenta("select count(*)::int n from pg_class where relname = 'catalogos_paginas'"), 0, "la vuelta atrás del chat quita los catálogos");
await db.exec(adaptar(ROLLBACK_PP));
igual(await cuenta("select count(*)::int n from pg_class where relname = 'proyecto_presupuestos_proveedor'"), 0, "la vuelta atrás de presupuestos de proveedores quita su tabla");
await db.exec(adaptar(ROLLBACK));
igual(await cuenta("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname = any($1)", [TABLAS]), 0,
  "la vuelta atrás quita todas las tablas");
igual(await cuenta("select count(*)::int n from public.facturas"), 2, "y deja las facturas");
igual(await cuenta("select count(*)::int n from pg_constraint where conname like 'visitas_tecnicas_%_fk'"), 0, "y las visitas sin FK");
await aplicar(MIGRACION);
await aplicar(MIGRACION_PP);
await aplicar(MIGRACION_CHAT);
igual(await cuenta("select count(*)::int n from public.proyectos_config"), 1, "y se vuelve a aplicar");

console.log(`test-proyectos: ${comprobaciones} comprobaciones OK`);
