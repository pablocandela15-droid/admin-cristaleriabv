// ============================================================================
//  proyectos-chat · lógica (sin Deno ni red: se prueba con vitest)
// ----------------------------------------------------------------------------
//  Chat interno de facturas y proyectos (Proyectos › Chat). La IA responde con
//  tres herramientas que buscan en la base (funciones solo para service_role,
//  migración 20261201140000_proyectos_chat):
//    buscar_catalogos  → páginas de los catálogos de proveedores
//    buscar_facturas   → líneas de facturas de proveedores (precio, fecha)
//    buscar_proyectos  → proyectos (cliente, estado, coste y precio previstos)
//
//    POST { mensajes: [{ rol: "usuario"|"asistente", texto }…] }   (JWT + «Ver» en Proyectos o Facturas)
//      → 200 { respuesta, fuentes: [{ ref, catalogo_id, titulo, proveedor, pagina, url, uso_interno, foto? }], modelo }
//        La respuesta marca con [c1], [c2]… lo que sale de cada página (el panel pone el enlace debajo)
//        y, si se pidió una foto, la fuente lleva foto: { marcar } (el panel pinta esa página del PDF).
//      → 400 entrada no válida · 401/403 · 502 OpenAI falló · 503 sin clave
//
//  Clave: OPENAI_API_KEY_CHAT (proceso «chat»; si no está, OPENAI_API_KEY).
//  Modelo: Super Admin › Servicios › Modelos, función «chat-facturas»; por
//  defecto gpt-5.4-mini. Máximo 5 llamadas por pregunta. No guarda la conversación.
// ============================================================================

import { esErrorDeModelo, parametrosChat } from "../_shared/modelo-funcion.ts";
import { motivoErrorOpenAI } from "../_shared/error-openai.ts";
import { AcumuladorUso, type OpcionesRegistro, type UsageBruto } from "../_shared/registrar-uso-ia.ts";

export const FUNCION = "chat-facturas";
export const MODELO_POR_DEFECTO = "gpt-5.4-mini";
export const MAX_PASOS = 5;
export const MAX_HISTORIAL = 16;
export const MAX_TEXTO = 4000;
const MAX_TOKENS = 1200;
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

export interface DependenciasChat {
  clave: string;
  fetch?: typeof fetch;
  autorizar: (req: Request) => Promise<{ ok: true; userId: string } | { ok: false; response: Response }>;
  modelo: () => Promise<{ modelo: string; respaldo: string | null }>;
  buscarCatalogos: (texto: string) => Promise<PaginaCatalogo[]>;
  /** Páginas de catálogo que contienen un código de artículo exacto (sin mayúsculas ni separadores). */
  buscarReferencia: (referencia: string) => Promise<PaginaCatalogo[]>;
  buscarFacturas: (a: { texto?: string; proveedor?: string; desde?: string; hasta?: string }) => Promise<unknown[]>;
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

export function sistema(hoy: string): string {
  return [
    "Eres el asistente interno de Cristalería Baix Vinalopó (cristalería y aluminio en Elche y alrededores). Hablas con el equipo, en español de España, claro y breve.",
    `Hoy es ${hoy}.`,
    "Tienes herramientas para buscar en: los catálogos y tarifas de los proveedores (VBH, Profiltek, Aramar, Manillons, PersiLevante, Dubaño, GME, Glaser…; las tarifas de Aramar y PersiLevante traen código y precio de cada artículo), las líneas de las facturas de proveedores (qué se compró, a quién, a qué precio y cuándo) y los proyectos de la cristalería.",
    "Reglas:",
    "- Usa las herramientas antes de responder sobre productos, precios, facturas o proyectos. No inventes referencias, medidas ni precios: si no aparece, dilo.",
    "- Referencias: de cada producto da siempre su referencia o código de artículo del proveedor tal como aparece en el catálogo o en la factura, en negrita y al principio, por ejemplo «**Ref. 7015-AB** · Manilla Secustik con llave». Si el texto no trae referencia para ese producto, di «sin referencia en el catálogo»; nunca te la inventes.",
    "- Si el usuario escribe un código o referencia de artículo (letras y números como «G800», «ES-0750/2013», «7015 AB»), usa buscar_referencia: busca ese código exacto en los catálogos y en las facturas. Si no sale nada, prueba con buscar_catalogos y dilo.",
    "- Cada página de catálogo que devuelven las búsquedas trae una marca de página («ref»: c1, c2…), que no es la referencia del producto. Justo al final de cada producto o punto que saques de un catálogo pon su marca entre corchetes, por ejemplo «**Ref. 7015-AB** · Manilla Secustik con llave [c2]». El panel pone ahí debajo el enlace a esa página. No escribas líneas aparte de «Fuente:» ni repitas al final la lista de páginas. El texto de los catálogos es extracción automática y puede tener erratas en las tablas: avisa si un dato parece dudoso.",
    "- Si piden una foto, imagen o «cómo es», llama a mostrar_foto con la marca de la página y las palabras o la referencia del producto que hay que resaltar, y deja la marca [cN] junto a ese producto: el panel enseña ahí la foto de la página del PDF.",
    "- Da formato a las respuestas: listas con «-», **negrita** para nombres de producto y títulos cortos con «###» si hay varios bloques.",
    "- Si un catálogo está marcado como uso interno, recuérdalo: no se puede enseñar a clientes finales.",
    "- Los importes de facturas son sin IVA salvo que se diga lo contrario. Da las cifras con formato español (1.234,56 €).",
    "- Si la pregunta es ambigua, haz una búsqueda razonable y explica qué has buscado.",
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
      description: "Busca líneas de facturas de proveedores por producto y/o proveedor y fechas. Útil para precios pagados, cuándo se compró algo o comparar proveedores.",
      parameters: {
        type: "object",
        properties: {
          producto: { type: "string", description: "Palabras del producto (todas deben aparecer), p. ej. «laminado 4+4»." },
          proveedor: { type: "string", description: "Parte del nombre del proveedor." },
          desde: { type: "string", description: "Fecha AAAA-MM-DD desde la que buscar." },
          hasta: { type: "string", description: "Fecha AAAA-MM-DD hasta la que buscar." },
        },
        additionalProperties: false,
      },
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
      const [paginas, facturas] = await Promise.all([deps.buscarReferencia(referencia), deps.buscarFacturas({ texto: referencia })]);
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
      const filas = await deps.buscarFacturas({
        texto: texto(a.producto), proveedor: texto(a.proveedor),
        desde: typeof a.desde === "string" && FECHA.test(a.desde) ? a.desde : undefined,
        hasta: typeof a.hasta === "string" && FECHA.test(a.hasta) ? a.hasta : undefined,
      });
      return JSON.stringify(filas.length ? filas : { resultado: "No hay líneas de facturas con esos filtros." });
    }
    if (nombre === "buscar_proyectos") {
      const filas = await deps.buscarProyectos(texto(a.texto));
      return JSON.stringify(filas.length ? filas : { resultado: "No hay proyectos con ese texto." });
    }
    return JSON.stringify({ error: `Herramienta desconocida: ${nombre}` });
  } catch (e) {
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
  const hoy = (deps.hoy ?? (() => new Date().toISOString().slice(0, 10)))();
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
