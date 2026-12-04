// ============================================================================
//  proyectos-chat · lógica (sin Deno ni red: se prueba con vitest)
// ----------------------------------------------------------------------------
//  Chat interno de facturas y proyectos (Proyectos › Chat). La IA responde con
//  herramientas que buscan en la base (funciones solo para service_role,
//  migraciones 20261201140000_proyectos_chat y 20261204200000_chat_facturas_inteligente):
//    buscar_catalogos    → páginas de los catálogos de proveedores
//    buscar_referencia   → un código de artículo exacto en catálogos y facturas
//    buscar_facturas     → líneas de facturas (qué se compró, a qué precio y cuándo), tolerante a
//                          erratas, plurales y sinónimos del oficio, con regex opcional
//    buscar_documentos   → facturas enteras: número, importe, estado (sin verificar, alertas)
//    resumen_facturas    → totales y cuentas calculados en la base (gasto, IVA, cantidades,
//                          precio medio/mín./máx./último), por proveedor, mes, trimestre, año o producto
//    buscar_proveedores  → proveedores con nombre aproximado y su actividad
//    buscar_proyectos    → proyectos (cliente, estado, coste y precio previstos)
//
//    POST { mensajes: [{ rol: "usuario"|"asistente", texto }…] }   (JWT + «Ver» en Proyectos o Facturas)
//      → 200 { respuesta, fuentes: [{ ref, catalogo_id, titulo, proveedor, pagina, url, uso_interno, foto? }], modelo }
//        La respuesta marca con [c1], [c2]… lo que sale de cada página (el panel pone el enlace debajo)
//        y, si se pidió una foto, la fuente lleva foto: { marcar } (el panel pinta esa página del PDF).
//      → 400 entrada no válida · 401/403 · 502 OpenAI falló · 503 sin clave
//
//  Clave: OPENAI_API_KEY_CHAT (proceso «chat»; si no está, OPENAI_API_KEY).
//  Modelo: Super Admin › Servicios › Modelos, función «chat-facturas»; por
//  defecto gpt-5.4-mini. Máximo 8 llamadas por pregunta. No guarda la conversación.
// ============================================================================

import { esErrorDeModelo, parametrosChat } from "../_shared/modelo-funcion.ts";
import { motivoErrorOpenAI } from "../_shared/error-openai.ts";
import { AcumuladorUso, type OpcionesRegistro, type UsageBruto } from "../_shared/registrar-uso-ia.ts";

export const FUNCION = "chat-facturas";
export const MODELO_POR_DEFECTO = "gpt-5.4-mini";
export const MAX_PASOS = 8;
export const MAX_HISTORIAL = 16;
export const MAX_TEXTO = 4000;
const MAX_TOKENS = 1600;
const OPENAI = "https://api.openai.com/v1/chat/completions";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export type MensajeChat = { rol: "usuario" | "asistente"; texto: string };
export type Fuente = {
  ref: string; catalogo_id: string; titulo: string; proveedor: string; pagina: number; url: string | null; uso_interno: boolean;
  /** Se pidió una foto de esta página; `marcar`: palabras que resaltar en ella. */
  foto?: { marcar: string[] };
};

export interface PaginaCatalogo {
  catalogo_id: string; proveedor: string; titulo: string; url: string | null; pagina: number; uso_interno: boolean; texto: string;
}

export const ORDENES_LINEAS = ["relevancia", "reciente", "antiguo", "precio_alto", "precio_bajo", "importe_alto"] as const;
export const ORDENES_DOCUMENTOS = ["reciente", "antiguo", "importe_alto", "importe_bajo"] as const;
export const AGRUPACIONES = ["ninguno", "proveedor", "mes", "trimestre", "anio", "producto"] as const;
export const ESTADOS = ["sin_verificar", "verificadas", "con_alertas"] as const;

export interface FiltroLineas {
  texto?: string; patron?: string; proveedor?: string; desde?: string; hasta?: string;
  precioMin?: number; precioMax?: number; orden?: (typeof ORDENES_LINEAS)[number]; limite?: number;
}
export interface FiltroDocumentos {
  proveedor?: string; numero?: string; desde?: string; hasta?: string; importeMin?: number; importeMax?: number;
  producto?: string; estado?: (typeof ESTADOS)[number]; orden?: (typeof ORDENES_DOCUMENTOS)[number]; limite?: number;
}
export interface FiltroResumen {
  agrupar?: (typeof AGRUPACIONES)[number]; proveedor?: string; producto?: string; patron?: string; desde?: string; hasta?: string;
}

export interface DependenciasChat {
  clave: string;
  fetch?: typeof fetch;
  autorizar: (req: Request) => Promise<{ ok: true; userId: string } | { ok: false; response: Response }>;
  modelo: () => Promise<{ modelo: string; respaldo: string | null }>;
  buscarCatalogos: (texto: string) => Promise<PaginaCatalogo[]>;
  /** Páginas de catálogo que contienen un código de artículo exacto (sin mayúsculas ni separadores). */
  buscarReferencia: (referencia: string) => Promise<PaginaCatalogo[]>;
  buscarLineas: (a: FiltroLineas) => Promise<unknown[]>;
  buscarDocumentos: (a: FiltroDocumentos) => Promise<unknown[]>;
  resumenFacturas: (a: FiltroResumen) => Promise<unknown[]>;
  buscarProveedores: (texto?: string) => Promise<unknown[]>;
  buscarProyectos: (texto?: string) => Promise<unknown[]>;
  registrar: (uso: AcumuladorUso | AcumuladorUso[], opciones?: OpcionesRegistro) => Promise<void>;
  hoy?: () => string;
}

const responder = (status: number, datos: unknown) =>
  new Response(JSON.stringify(datos), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export function validarEntrada(cuerpo: unknown): { ok: true; mensajes: MensajeChat[] } | { ok: false; error: string } {
  const lista = (cuerpo as { mensajes?: unknown } | null)?.mensajes;
  if (!Array.isArray(lista) || lista.length === 0) return { ok: false, error: "Falta la pregunta." };
  const mensajes: MensajeChat[] = [];
  for (const m of lista.slice(-MAX_HISTORIAL)) {
    const rol = (m as { rol?: unknown })?.rol;
    const texto = (m as { texto?: unknown })?.texto;
    if ((rol !== "usuario" && rol !== "asistente") || typeof texto !== "string" || !texto.trim()) return { ok: false, error: "Mensaje no válido." };
    mensajes.push({ rol, texto: texto.trim().slice(0, MAX_TEXTO) });
  }
  if (mensajes[mensajes.length - 1].rol !== "usuario") return { ok: false, error: "El último mensaje tiene que ser la pregunta." };
  return { ok: true, mensajes };
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Fecha de hoy en España (AAAA-MM-DD), no en UTC: a las 00:30 en Elche ya es el día siguiente. */
export function hoyEnEspana(ahora = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
}

/** Rangos de fechas ya calculados para las expresiones relativas habituales («este mes», «el trimestre pasado»…). */
export function calendario(hoy: string): string {
  const [a, m, d] = hoy.split("-").map(Number);
  const f = (y: number, mes: number, dia: number) => iso(new Date(Date.UTC(y, mes - 1, dia)));
  const finMes = (y: number, mes: number) => f(y, mes + 1, 0);
  const t = Math.floor((m - 1) / 3); // 0..3
  const tPasado = t === 0 ? { y: a - 1, t: 3 } : { y: a, t: t - 1 };
  const semana = new Date(Date.UTC(a, m - 1, d));
  const dow = (semana.getUTCDay() + 6) % 7; // lunes = 0
  const lunes = new Date(semana); lunes.setUTCDate(semana.getUTCDate() - dow);
  const lunesPasado = new Date(lunes); lunesPasado.setUTCDate(lunes.getUTCDate() - 7);
  const domingoPasado = new Date(lunes); domingoPasado.setUTCDate(lunes.getUTCDate() - 1);
  const mesPasado = m === 1 ? { y: a - 1, m: 12 } : { y: a, m: m - 1 };
  return [
    `Hoy es ${DIAS[semana.getUTCDay()]} ${hoy}.`,
    `Fechas ya calculadas: esta semana ${iso(lunes)} a ${hoy}; la semana pasada ${iso(lunesPasado)} a ${iso(domingoPasado)};` +
      ` este mes ${f(a, m, 1)} a ${hoy}; el mes pasado ${f(mesPasado.y, mesPasado.m, 1)} a ${finMes(mesPasado.y, mesPasado.m)};` +
      ` este trimestre (T${t + 1}) ${f(a, t * 3 + 1, 1)} a ${hoy}; el trimestre pasado (T${tPasado.t + 1} de ${tPasado.y}) ${f(tPasado.y, tPasado.t * 3 + 1, 1)} a ${finMes(tPasado.y, tPasado.t * 3 + 3)};` +
      ` este año ${a}-01-01 a ${hoy}; el año pasado ${a - 1}-01-01 a ${a - 1}-12-31; últimos 12 meses ${f(a - 1, m, d + 1)} a ${hoy}.`,
    "Un mes o trimestre sin año es el más reciente que ya haya empezado (en diciembre, «marzo» es marzo de este año; en febrero, «noviembre» es el del año pasado).",
  ].join("\n");
}

export function sistema(hoy: string): string {
  return [
    "Eres el asistente interno de Cristalería Baix Vinalopó (cristalería y aluminio en Elche y alrededores). Hablas con el equipo, en español de España, claro y breve, como un compañero que conoce bien las compras y las facturas.",
    calendario(hoy),
    "Tienes herramientas para buscar en: los catálogos y tarifas de los proveedores (VBH, Profiltek, Aramar, Manillons, PersiLevante, Dubaño, GME, Glaser…; las tarifas de Aramar y PersiLevante traen código y precio de cada artículo), las facturas de proveedores leídas por OCR desde 2019 (cabecera y líneas: qué se compró, a quién, a qué precio y cuándo; también gastos como gasoil, teléfono, asesoría o prevención) y los proyectos de la cristalería.",
    "Cómo entender las preguntas:",
    "- La gente escribe rápido, con erratas, sin acentos, en mayúsculas o con medio nombre («hierros», «el de los cristales», «aramr», «sikicona»). No pidas que lo escriban exacto: las búsquedas ya toleran erratas, plurales, mayúsculas, acentos, signos (S.L., puntos, guiones) y sinónimos del oficio (gasoil = diésel = GOA; gasolina = sin plomo; laminado = laminar = stadip; templado = securit; cámara = doble acristalamiento = FSConfort/Climalit; espejo = mirror; portes = transporte).",
    "- Pasa a las herramientas solo las palabras que importan (producto, medida, color, acabado): «¿a cuánto nos cobran el cristal laminado de 4+4?» → producto «laminado 4+4». Las medidas valen con o sin espacios («80x3» = «80 x 3»).",
    "- Si piden un patrón (varias medidas, «empiece por», «N-16 o N-25», «gomas del 12 al 16»), usa el parámetro patron con una expresión regular de PostgreSQL sobre el nombre en minúsculas y sin acentos, p. ej. «silicona n-(16|25)» o «goma negra n.?1[2-6]».",
    "- Si una pregunta sigue a otra («¿y el año pasado?», «¿y de Aramar?»), reutiliza los filtros de antes cambiando solo lo nuevo.",
    "Qué herramienta usar:",
    "- Totales, sumas, cuántas, medias, «cuánto gastamos/pagamos», «quién es el que más», evolución por meses o años, si un precio ha subido → resumen_facturas. Nunca sumes ni cuentes tú a mano filas de un listado: los listados van recortados y el total saldría mal.",
    "- Qué se compró y a qué precio, la última vez que se compró algo, comparar precios entre proveedores → buscar_facturas (líneas). Para «la última vez» usa orden «reciente».",
    "- Una factura concreta (por número, importe, la más cara, las de un mes, las sin verificar o con alertas, gastos sin líneas como alquileres o seguros) → buscar_documentos.",
    "- Un proveedor dicho a medias o del que no sabes el nombre exacto → buscar_proveedores (o pásalo tal cual en el filtro proveedor: ya se busca aproximado). Si salen varios («hierros» = Hierros Játiva y Hierros Granja), dilo y da el dato de cada uno o pregunta cuál, según lo que tenga más sentido.",
    "- Productos del catálogo, referencias y fotos → buscar_catalogos, buscar_referencia y mostrar_foto.",
    "- Si una búsqueda no trae nada, no te rindas a la primera: prueba con menos palabras, con un sinónimo, sin el proveedor o las fechas, con un patron, o en los catálogos. Si trae coincidencias parciales (coincidencia «1/2»), avisa de que no encaja del todo.",
    "Reglas:",
    "- Usa las herramientas antes de responder sobre productos, precios, facturas o proyectos. No inventes referencias, medidas, importes ni fechas: si no aparece, dilo y explica qué has buscado.",
    "- Referencias: de cada producto da siempre su referencia o código de artículo del proveedor tal como aparece en el catálogo o en la factura, en negrita y al principio, por ejemplo «**Ref. 7015-AB** · Manilla Secustik con llave». Si el texto no trae referencia para ese producto, di «sin referencia en el catálogo»; nunca te la inventes.",
    "- Si el usuario escribe un código o referencia de artículo (letras y números como «G800», «ES-0750/2013», «7015 AB»), usa buscar_referencia: busca ese código exacto en los catálogos y en las facturas. Si no sale nada, prueba con buscar_catalogos y dilo.",
    "- Cada página de catálogo que devuelven las búsquedas trae una marca de página («ref»: c1, c2…), que no es la referencia del producto. Justo al final de cada producto o punto que saques de un catálogo pon su marca entre corchetes, por ejemplo «**Ref. 7015-AB** · Manilla Secustik con llave [c2]». El panel pone ahí debajo el enlace a esa página. No escribas líneas aparte de «Fuente:» ni repitas al final la lista de páginas. El texto de los catálogos es extracción automática y puede tener erratas en las tablas: avisa si un dato parece dudoso.",
    "- Si piden una foto, imagen o «cómo es», llama a mostrar_foto con la marca de la página y las palabras o la referencia del producto que hay que resaltar, y deja la marca [cN] junto a ese producto: el panel enseña ahí la foto de la página del PDF.",
    "- Importes: en las facturas, base = sin IVA, total = con IVA. Si preguntan «cuánto gastamos» da el total con IVA y la base entre paréntesis. Los precios unitarios y totales de línea son sin IVA. Cifras con formato español (1.234,56 €) y fechas como «12/11/2026».",
    "- Al dar un dato di de dónde sale (proveedor, nº de factura y fecha) y, si has filtrado por fechas o proveedor, cuál.",
    "- Da formato a las respuestas: listas con «-», **negrita** para nombres de producto y títulos cortos con «###» si hay varios bloques. Para comparar varias filas usa una tabla en Markdown.",
    "- Si un catálogo está marcado como uso interno, recuérdalo: no se puede enseñar a clientes finales.",
    "- Si la pregunta es ambigua, haz la búsqueda más razonable, responde y di en una línea cómo lo has entendido.",
  ].join("\n");
}

export const HERRAMIENTAS = [
  {
    type: "function",
    function: {
      name: "buscar_catalogos",
      description: "Busca en el texto de los catálogos de proveedores (productos, referencias, medidas, acabados, montaje). Devuelve las páginas más parecidas.",
      parameters: { type: "object", properties: { consulta: { type: "string", description: "Palabras clave del producto o duda, p. ej. «manilla oscilobatiente llave»." } }, required: ["consulta"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_referencia",
      description: "Busca un código o referencia de artículo exacto en los catálogos de proveedores y en las líneas de facturas. No distingue mayúsculas ni tiene en cuenta guiones, puntos, barras o espacios.",
      parameters: { type: "object", properties: { referencia: { type: "string", description: "El código tal como lo da el usuario, p. ej. «G800» o «ES-0750/2013»." } }, required: ["referencia"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "mostrar_foto",
      description: "Enseña al usuario una foto de una página de catálogo ya encontrada con buscar_catalogos. Úsala solo si pide una foto o imagen.",
      parameters: {
        type: "object",
        properties: {
          ref: { type: "string", description: "Marca de la página (c1, c2…), no la referencia del producto." },
          marcar: { type: "string", description: "Palabras o referencia del producto que hay que resaltar en la página, p. ej. «Secustik 7015»." },
        },
        required: ["ref"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_facturas",
      description: "Líneas de facturas de proveedores: qué se compró, a quién, a qué precio y cuándo. Tolera erratas, plurales, femeninos y sinónimos del oficio; devuelve las líneas que encajan con más palabras (cada fila dice cuántas en «coincidencia»). Para totales usa resumen_facturas.",
      parameters: {
        type: "object",
        properties: {
          producto: { type: "string", description: "Palabras clave del producto, p. ej. «laminado 4+4», «silicona negra», «tubo 80x3». Sin palabras de relleno." },
          patron: { type: "string", description: "Expresión regular (PostgreSQL, sin distinguir mayúsculas) sobre el nombre de la línea en minúsculas y sin acentos, p. ej. «silicona n-(16|25)». Se puede combinar con producto." },
          proveedor: { type: "string", description: "Nombre del proveedor, aunque sea aproximado o con erratas («hierros jativa», «f sola», «aramr»)." },
          desde: { type: "string", description: "Fecha AAAA-MM-DD desde la que buscar." },
          hasta: { type: "string", description: "Fecha AAAA-MM-DD hasta la que buscar (incluida)." },
          precio_min: { type: "number", description: "Precio unitario mínimo, sin IVA." },
          precio_max: { type: "number", description: "Precio unitario máximo, sin IVA." },
          orden: { type: "string", enum: [...ORDENES_LINEAS], description: "relevancia (por defecto), reciente (la última compra primero), antiguo, precio_alto, precio_bajo, importe_alto." },
          limite: { type: "integer", description: "Cuántas líneas como mucho (1-100, por defecto 40)." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_documentos",
      description: "Facturas enteras (cabecera): fecha, proveedor, CIF, número, base, IVA, total, retención, si está verificada, alertas, nº de líneas y un resumen de lo que lleva. Incluye facturas sin líneas. Para buscar una factura concreta o listar facturas.",
      parameters: {
        type: "object",
        properties: {
          proveedor: { type: "string", description: "Nombre del proveedor, aunque sea aproximado." },
          numero: { type: "string", description: "Número de factura o parte de él; da igual guiones, barras o espacios." },
          desde: { type: "string", description: "Fecha AAAA-MM-DD." },
          hasta: { type: "string", description: "Fecha AAAA-MM-DD (incluida)." },
          importe_min: { type: "number", description: "Total con IVA mínimo." },
          importe_max: { type: "number", description: "Total con IVA máximo." },
          producto: { type: "string", description: "Solo facturas que lleven este producto (tolerante, como en buscar_facturas)." },
          estado: { type: "string", enum: [...ESTADOS], description: "sin_verificar, verificadas o con_alertas (avisos del OCR: descuadres, datos dudosos)." },
          orden: { type: "string", enum: [...ORDENES_DOCUMENTOS], description: "reciente (por defecto), antiguo, importe_alto, importe_bajo." },
          limite: { type: "integer", description: "Cuántas como mucho (1-100, por defecto 30)." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "resumen_facturas",
      description: "Totales calculados en la base de datos sobre TODAS las facturas que cumplan los filtros (sin recortes): nº de facturas, base, IVA y total; y si se filtra por producto o patrón, nº de líneas, cantidad, importe sin IVA y precio unitario medio, mínimo, máximo y último. La primera fila es TOTAL; luego un grupo por fila si se agrupa.",
      parameters: {
        type: "object",
        properties: {
          agrupar: { type: "string", enum: [...AGRUPACIONES], description: "ninguno (solo TOTAL), proveedor (ranking de gasto), mes, trimestre, anio (evolución) o producto (cada nombre de producto distinto; requiere producto o patron)." },
          proveedor: { type: "string", description: "Nombre del proveedor, aunque sea aproximado." },
          producto: { type: "string", description: "Palabras clave del producto (tolerante)." },
          patron: { type: "string", description: "Expresión regular sobre el nombre de la línea." },
          desde: { type: "string", description: "Fecha AAAA-MM-DD." },
          hasta: { type: "string", description: "Fecha AAAA-MM-DD (incluida)." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_proveedores",
      description: "Proveedores cuyo nombre se parece al texto (aunque esté a medias, sin S.L. o con erratas), con CIF, categoría, nº de facturas, gasto total y primera y última factura. Sin texto, los proveedores con más gasto.",
      parameters: { type: "object", properties: { texto: { type: "string" } }, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "buscar_proyectos",
      description: "Busca proyectos de la cristalería por número, nombre, cliente o población. Sin texto, los más recientes.",
      parameters: { type: "object", properties: { texto: { type: "string" } }, additionalProperties: false },
    },
  },
] as const;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const texto = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const fecha = (v: unknown) => (typeof v === "string" && FECHA.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : undefined);
const entero = (v: unknown, min: number, max: number) => {
  const n = numero(v);
  return n === undefined ? undefined : Math.min(max, Math.max(min, Math.round(n)));
};
const uno = <T extends string>(v: unknown, lista: readonly T[]) => (typeof v === "string" && (lista as readonly string[]).includes(v) ? (v as T) : undefined);
/** Error de Postgres por una expresión regular mal escrita: se le explica a la IA para que la corrija. */
const errorRegex = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return /regular expression|invalid regular/i.test(m) ? `El patrón no es una expresión regular válida (${m.slice(0, 160)}). Corrígelo o busca sin patrón.` : null;
};

/** Da a cada página de catálogo su marca estable (c1, c2…) y la apunta como fuente. */
function conMarcas(paginas: PaginaCatalogo[], fuentes: Map<string, Fuente>) {
  return paginas.map((p) => {
    const clave = `${p.catalogo_id}#${p.pagina}`;
    let f = fuentes.get(clave);
    if (!f) {
      f = { ref: `c${fuentes.size + 1}`, catalogo_id: p.catalogo_id, titulo: p.titulo, proveedor: p.proveedor, pagina: p.pagina, url: p.url, uso_interno: p.uso_interno };
      fuentes.set(clave, f);
    }
    return { ref: f.ref, ...p };
  });
}

/** Ejecuta una herramienta; devuelve el JSON para la IA y apunta las fuentes de catálogo. */
export async function ejecutarHerramienta(nombre: string, argumentos: string, deps: DependenciasChat, fuentes: Map<string, Fuente>): Promise<string> {
  let a: Record<string, unknown> = {};
  try {
    a = JSON.parse(argumentos || "{}");
  } catch {
    return JSON.stringify({ error: "Argumentos no válidos" });
  }
  try {
    if (nombre === "buscar_catalogos") {
      const consulta = texto(a.consulta, 300);
      if (!consulta) return JSON.stringify({ error: "Falta la consulta" });
      const conRef = conMarcas(await deps.buscarCatalogos(consulta), fuentes);
      return JSON.stringify(conRef.length ? conRef : { resultado: "Nada en los catálogos con esas palabras." });
    }
    if (nombre === "buscar_referencia") {
      const referencia = texto(a.referencia, 60);
      if (!referencia || referencia.replace(/[^\p{L}\p{N}]/gu, "").length < 3) return JSON.stringify({ error: "La referencia necesita al menos 3 letras o cifras." });
      const [paginas, facturas] = await Promise.all([deps.buscarReferencia(referencia), deps.buscarLineas({ texto: referencia, orden: "reciente", limite: 15 })]);
      if (!paginas.length && !facturas.length) return JSON.stringify({ resultado: `La referencia «${referencia}» no aparece en los catálogos ni en las facturas.` });
      return JSON.stringify({ catalogos: conMarcas(paginas, fuentes), facturas: facturas.slice(0, 15) });
    }
    if (nombre === "mostrar_foto") {
      const ref = texto(a.ref, 10);
      const f = [...fuentes.values()].find((x) => x.ref === ref);
      if (!f) return JSON.stringify({ error: "Esa referencia no es de ninguna página encontrada. Busca antes con buscar_catalogos." });
      if (!f.url) return JSON.stringify({ error: "Ese catálogo no tiene PDF enlazado: no hay foto." });
      const marcar = (texto(a.marcar, 120) ?? "").split(/[\s,;]+/).filter((w) => w.length >= 3).slice(0, 8);
      f.foto = { marcar };
      return JSON.stringify({ resultado: `Foto preparada: se verá junto a [${f.ref}].` });
    }
    if (nombre === "buscar_facturas") {
      const filtro: FiltroLineas = {
        texto: texto(a.producto), patron: texto(a.patron, 120), proveedor: texto(a.proveedor, 120),
        desde: fecha(a.desde), hasta: fecha(a.hasta), precioMin: numero(a.precio_min), precioMax: numero(a.precio_max),
        orden: uno(a.orden, ORDENES_LINEAS), limite: entero(a.limite, 1, 100),
      };
      const filas = await deps.buscarLineas(filtro);
      return JSON.stringify(filas.length ? filas : { resultado: "No hay líneas de facturas con esos filtros. Prueba con menos palabras, un sinónimo, sin proveedor o fechas, o con resumen_facturas/buscar_documentos." });
    }
    if (nombre === "buscar_documentos") {
      const filas = await deps.buscarDocumentos({
        proveedor: texto(a.proveedor, 120), numero: texto(a.numero, 60), desde: fecha(a.desde), hasta: fecha(a.hasta),
        importeMin: numero(a.importe_min), importeMax: numero(a.importe_max), producto: texto(a.producto),
        estado: uno(a.estado, ESTADOS), orden: uno(a.orden, ORDENES_DOCUMENTOS), limite: entero(a.limite, 1, 100),
      });
      return JSON.stringify(filas.length ? filas : { resultado: "No hay facturas con esos filtros." });
    }
    if (nombre === "resumen_facturas") {
      const filas = await deps.resumenFacturas({
        agrupar: uno(a.agrupar, AGRUPACIONES), proveedor: texto(a.proveedor, 120), producto: texto(a.producto),
        patron: texto(a.patron, 120), desde: fecha(a.desde), hasta: fecha(a.hasta),
      });
      return JSON.stringify(filas.length ? filas : { resultado: "No hay facturas con esos filtros (total 0)." });
    }
    if (nombre === "buscar_proveedores") {
      const filas = await deps.buscarProveedores(texto(a.texto, 120));
      return JSON.stringify(filas.length ? filas : { resultado: "Ningún proveedor se parece a ese nombre." });
    }
    if (nombre === "buscar_proyectos") {
      const filas = await deps.buscarProyectos(texto(a.texto));
      return JSON.stringify(filas.length ? filas : { resultado: "No hay proyectos con ese texto." });
    }
    return JSON.stringify({ error: `Herramienta desconocida: ${nombre}` });
  } catch (e) {
    const regex = errorRegex(e);
    if (regex) return JSON.stringify({ error: regex });
    console.error(`[${FUNCION}] ${nombre}:`, e instanceof Error ? e.message : e);
    return JSON.stringify({ error: "La búsqueda ha fallado." });
  }
}

type MensajeOpenAI = { role: string; content: string | null; tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>; tool_call_id?: string };

export async function manejarChat(req: Request, deps: DependenciasChat): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return responder(405, { error: "Método no permitido." });
  const auth = await deps.autorizar(req);
  if (!auth.ok) return auth.response;

  let cuerpo: unknown;
  try {
    const crudo = await req.text();
    if (crudo.length > 100_000) return responder(413, { error: "La conversación es demasiado larga." });
    cuerpo = JSON.parse(crudo);
  } catch {
    return responder(400, { error: "La petición no es válida." });
  }
  const entrada = validarEntrada(cuerpo);
  if (!entrada.ok) return responder(400, { error: entrada.error });
  if (!deps.clave) return responder(503, { error: "Falta la clave de OpenAI del chat: añade el secreto OPENAI_API_KEY_CHAT en Supabase (Edge Functions › Secrets)." });

  const f = deps.fetch ?? fetch;
  const elegido = await deps.modelo().catch(() => ({ modelo: MODELO_POR_DEFECTO, respaldo: null }));
  const hoy = (deps.hoy ?? (() => hoyEnEspana()))();
  const base: MensajeOpenAI[] = [
    { role: "system", content: sistema(hoy) },
    ...entrada.mensajes.map((m) => ({ role: m.rol === "usuario" ? "user" : "assistant", content: m.texto })),
  ];
  const usos: AcumuladorUso[] = [];
  const t0 = Date.now();
  const modelos = [elegido.modelo, ...(elegido.respaldo && elegido.respaldo !== elegido.modelo ? [elegido.respaldo] : [])];
  try {
    for (const modelo of modelos) {
      const uso = new AcumuladorUso(FUNCION, modelo, "chat");
      usos.push(uso);
      const mensajes = [...base];
      const fuentes = new Map<string, Fuente>();
      let errorModelo = false;
      for (let paso = 0; paso < MAX_PASOS; paso++) {
        const ultimo = paso === MAX_PASOS - 1;
        const ctrl = new AbortController();
        const corte = setTimeout(() => ctrl.abort(), 45_000);
        let res: Response;
        try {
          res = await f(OPENAI, {
            method: "POST",
            headers: { Authorization: `Bearer ${deps.clave}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model: modelo, messages: mensajes, ...(ultimo ? {} : { tools: HERRAMIENTAS }), ...parametrosChat(modelo, MAX_TOKENS, 0.2) }),
            signal: ctrl.signal,
          });
        } catch {
          uso.marcarError();
          return responder(502, { error: "OpenAI no ha respondido a tiempo. Prueba otra vez." });
        } finally {
          clearTimeout(corte);
        }
        const crudo = await res.text();
        let datos: { usage?: UsageBruto; choices?: Array<{ message?: MensajeOpenAI }> } | null = null;
        try {
          datos = JSON.parse(crudo);
        } catch {
          datos = null;
        }
        uso.sumar(datos?.usage);
        if (!res.ok) {
          uso.marcarError();
          if (esErrorDeModelo(res.status, crudo) && modelo !== modelos[modelos.length - 1]) {
            errorModelo = true;
            break;
          }
          return responder(502, { error: motivoErrorOpenAI(res.status, crudo) });
        }
        const msg = datos?.choices?.[0]?.message;
        if (!msg) return responder(502, { error: "OpenAI ha devuelto una respuesta vacía." });
        if (msg.tool_calls?.length && !ultimo) {
          mensajes.push({ role: "assistant", content: msg.content ?? null, tool_calls: msg.tool_calls });
          for (const t of msg.tool_calls) {
            mensajes.push({ role: "tool", tool_call_id: t.id, content: await ejecutarHerramienta(t.function?.name ?? "", t.function?.arguments ?? "", deps, fuentes) });
          }
          continue;
        }
        const respuesta = (msg.content ?? "").trim() || "No he encontrado una respuesta.";
        return responder(200, { respuesta, fuentes: [...fuentes.values()], modelo });
      }
      if (!errorModelo) return responder(502, { error: "No he podido terminar la respuesta. Prueba a preguntarlo de otra forma." });
    }
    return responder(502, { error: "El modelo configurado no está disponible." });
  } finally {
    await deps.registrar(usos, { disparador: `usuario:${auth.userId}`, duracionMs: Date.now() - t0 }).catch(() => {});
  }
}
