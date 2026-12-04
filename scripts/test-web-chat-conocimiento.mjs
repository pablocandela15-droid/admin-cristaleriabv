// Base de conocimiento del chat de la web (supabase/migrations/20261204230000_web_chat_conocimiento.sql) y su vuelta
// atrás, encima del núcleo y la web, contra un Postgres en memoria (PGlite). Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: se aplica entera y dos veces; los fragmentos del panel salen de web_contenido y se rehacen solos al guardar
// (trigger); los de la web, sin plazos, años de garantía ni formas de pago; la búsqueda encuentra lo que toca con
// preguntas normales, con faltas («orario», «telefno», «kiero una mampara pa la bañera») y por sinónimos; la web
// (anon) no lee nada; el panel lo ve con «Ver» en Contenido; y la vuelta atrás y su reaplicación.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { BASE, adaptar } from "./pglite-supabase.mjs";

const leer = (r) => readFile(r, "utf8");
const NUCLEO = await leer("supabase/migrations/20261118120000_nucleo_panel.sql");
const WEB = await leer("supabase/migrations/20261123100000_web_y_presupuestos.sql");
const MIGRACION = await leer("supabase/migrations/20261204230000_web_chat_conocimiento.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261204230000_web_chat_conocimiento_ROLLBACK.sql");
const sinAuditoria = (sql) => [...sql.matchAll(/^drop trigger if exists trg_auditoria on public\.\w+;$/gm)].map((m) => m[0]).join("\n");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = await PGlite.create({ extensions: { pg_trgm, unaccent } });
const q = (sql, params) => db.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const cuenta = async (sql, params) => (await uno(sql, params)).n;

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

// Contenido como el de producción (resumido).
const NEGOCIO = {
  name: "Cristalería Baix Vinalopó", email: "info@cristaleriabaixvinalopo.es", whatsapp: "34650066323", yearsExperience: 30,
  description: "Especialistas en cristalería, mamparas, espejos, cerramientos y aluminio en el Baix Vinalopó.",
  hours: [{ days: "Lunes a viernes", time: "9:00 – 13:30 y 16:00 – 19:30" }, { days: "Sábados y domingos", time: "Cerrado" }],
  phones: [{ label: "Oficina", display: "650 06 63 23", tel: "+34650066323" }],
  address: { street: "C/ Pío XII, 5", postalCode: "03330", city: "Crevillente", province: "Alicante" },
  serviceArea: "Baix Vinalopó: Crevillente, Alicante, Elche, Santa Pola y alrededores. También trabajamos en otras zonas de la provincia de Alicante.",
};
const SERVICIOS = {
  mamparas: { name: "Mamparas", short: "Mamparas de baño y ducha a medida", intro: "Diseñamos, fabricamos e instalamos mamparas para plato de ducha y bañera.", features: ["Perfilería completa o mínima.", "Tratamiento antical"], ideas: ["Sobre plato de ducha", "De obra"] },
  aluminio: { name: "Aluminio y PVC", short: "Carpintería de aluminio y PVC", intro: "Fabricamos ventanas, puertas y correderas a medida en aluminio o en PVC.", features: ["Doble acristalamiento con cámara y cristal acústico"], ideas: ["Ventanas"] },
  otros: { name: "Otros trabajos", short: "Cristales sueltos y trabajos especiales", intro: "Cortamos cristal a medida: sobremesas, estanterías y sustitución de cristales rotos.", features: [], ideas: ["Sobremesa"] },
  espejos: { name: "Espejos", short: "Espejos decorativos y funcionales", intro: "Cortamos y colocamos espejos a medida.", features: ["Corte a medida y formas especiales"], ideas: ["Baño"] },
};
const FAQ = [
  { q: "¿Qué diferencia hay entre cristal laminado y templado?", a: "El laminado lleva una lámina de PVB…", tags: ["laminado", "diferencia", "pvb"] },
  { q: "¿La visita técnica tiene coste?", a: "Gratuita en Crevillente; fuera, 10 € por cada 10 km.", tags: ["visita", "coste", "gratis"] },
];

await db.exec(BASE);
await db.exec(adaptar(NUCLEO));
await aplicar(WEB);
await comoServidor();
await q("insert into public.web_contenido (clave, valor) values ('negocio', $1), ('servicios', $2), ('faq', $3) on conflict (clave) do update set valor = excluded.valor",
  [JSON.stringify(NEGOCIO), JSON.stringify(SERVICIOS), JSON.stringify(FAQ)]);

// ─── 1. Se aplica entera (y dos veces) ──────────────────────────────────────
await aplicar(MIGRACION);
await aplicar(MIGRACION);
await comoServidor();
const contar = (fuente) => cuenta("select count(*)::int n from public.web_chat_conocimiento where fuente = $1", [fuente]);
igual(await contar("contenido"), 5 + Object.keys(SERVICIOS).length + FAQ.length, "negocio (5), un fragmento por servicio y por pregunta");
ok((await contar("web")) >= 8, "los fragmentos de la web");
const web = (await q("select texto from public.web_chat_conocimiento where fuente = 'web'")).rows.map((r) => r.texto).join(" ");
ok(!/\b\d+\s*años\b|anticipo|tarjeta|transferencia|\d+\s*(a|y)\s*\d+\s*d[ií]as/i.test(web), "sin años de garantía, formas de pago ni plazos inventados");
ok(/650 06 63 23/.test((await uno("select texto from public.web_chat_conocimiento where id = 'negocio-contacto'")).texto), "el teléfono de la oficina");
ok((await uno("select palabras_clave from public.web_chat_conocimiento where id = 'servicio-mamparas'")).palabras_clave.includes("ducha"), "sinónimos del servicio");

// ─── 2. Se rehace al guardar en el panel ────────────────────────────────────
await q("update public.web_contenido set valor = $1 where clave = 'faq'", [JSON.stringify([...FAQ, { q: "¿Hacéis vinilos?", a: "Sí, vinilos para mamparas.", tags: ["vinilo"] }])]);
igual(await contar("contenido"), 5 + Object.keys(SERVICIOS).length + FAQ.length + 1, "la pregunta nueva entra sola");
await q("update public.web_contenido set valor = jsonb_set(valor, '{hours,0,time}', '\"8:00 – 14:00\"') where clave = 'negocio'");
ok(/8:00 – 14:00/.test((await uno("select texto from public.web_chat_conocimiento where id = 'negocio-horario'")).texto), "el horario nuevo, al momento");
ok((await contar("web")) >= 8, "los de la web no se tocan al rehacer");

// ─── 3. Búsqueda ────────────────────────────────────────────────────────────
await comoFuncion();
const buscar = async (texto, n = 4) => (await q("select id, puntos from public.web_chat_buscar($1, $2)", [texto, n])).rows.map((r) => r.id);
const primero = async (texto, ids, msg) => {
  const r = await buscar(texto);
  if (process.env.VER) console.log(texto, "→", r.join(", "));
  ok(ids.includes(r[0]), `${msg}: «${texto}» → ${r.join(", ") || "(nada)"}`);
};
await primero("¿Qué horario tenéis?", ["negocio-horario"], "horario");
await primero("orario de lunes", ["negocio-horario"], "horario con falta");
await primero("¿Abrís los sábados?", ["negocio-horario"], "sábados");
await primero("telefno?", ["negocio-contacto"], "teléfono con falta");
await primero("Dame el número para hablar con alguien", ["negocio-contacto"], "contacto");
await primero("¿Tenéis wasap?", ["negocio-contacto"], "whatsapp coloquial");
await primero("¿Dónde estáis?", ["negocio-direccion"], "dirección");
await primero("¿Venís hasta Torrevieja?", ["negocio-zona", "web-visita"], "zona");
await primero("kiero una mampara pa la bañera k precio tiene", ["servicio-mamparas", "web-mamparas-opciones", "web-calculadora"], "mampara con faltas");
await primero("¿Cuánto cuesta una mampara de 120 cm?", ["web-calculadora", "web-mamparas-opciones", "servicio-mamparas", "web-mamparas-catalogo"], "precio");
await primero("Se me ha roto el cristal de una ventana", ["servicio-otros", "servicio-aluminio"], "cristal roto");
await primero("¿Hacéis ventanas de PVC?", ["servicio-aluminio"], "PVC");
await primero("Quiero ventanas que aíslen del ruido", ["servicio-aluminio"], "ruido");
await primero("¿Qué garantía dais?", ["web-garantia"], "garantía");
await primero("¿Lo instaláis vosotros o solo lo vendéis?", ["web-proceso", "web-entrega"], "instalación");
await primero("¿Cuándo me dais el presupuesto final?", ["web-presupuesto-detallado"], "presupuesto final");
await primero("diferencia entre templado y laminado", ["faq-1"], "pregunta frecuente");
await primero("¿Hacéis mamparas casi sin perfiles?", ["web-mamparas-opciones", "servicio-mamparas"], "sin perfil");
igual(await buscar("hola buenas"), [], "solo saludo: nada");
igual(await buscar(""), [], "vacío: nada");
ok((await buscar("mampara", 30)).length <= 20, "como mucho 20");

// ─── 4. Permisos ────────────────────────────────────────────────────────────
await comoWeb();
await falla(q("select * from public.web_chat_conocimiento"), /permission denied/, "la web no lee la tabla");
await falla(q("select * from public.web_chat_buscar('mampara')"), /permission denied/, "ni busca");
await falla(q("select public.web_chat_conocimiento_rehacer()"), /permission denied/, "ni rehace");

// ─── 5. Vuelta atrás y reaplicación ─────────────────────────────────────────
await comoServidor();
await db.exec(ROLLBACK);
igual(await cuenta("select count(*)::int n from pg_tables where tablename = 'web_chat_conocimiento'"), 0, "sin tabla");
await q("update public.web_contenido set valor = valor where clave = 'faq'");
ok(true, "guardar en el panel sigue funcionando sin el trigger");
await aplicar(MIGRACION);
await comoServidor();
ok((await contar("contenido")) > 0 && (await contar("web")) > 0, "se vuelve a aplicar entera");

console.log(`Base de conocimiento del chat de la web (PGlite): ${comprobaciones} comprobaciones OK`);
