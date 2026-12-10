// web-chat: asistente virtual de la web con IA (pública, verify_jwt = false). La lógica está en ./logica.ts; aquí solo
// los clientes de Supabase. Los ajustes (encendido, modelo, instrucciones y límites) se editan en Web › Asistente.
// Secreto: OPENAI_API_KEY_CHATWEB o, si no está, OPENAI_API_KEY. Sin clave, la web responde en local con las FAQ.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { claveIA, modeloUtilizable } from "../_shared/ia/modelos.ts";
import { crearFetchIA } from "../_shared/ia/proveedor.ts";
import { ipCliente } from "../_shared/ip-cliente.ts";
import { registrarUso } from "../_shared/registrar-uso-ia.ts";
import { fotoDeBook, fotoDeCatalogo, FUENTES_FOTOS, type FotoConocimiento, type FuenteFotos } from "./fotos.ts";
import { CORS, FUNCION, manejarWebChat, MAX_FRAGMENTOS, MODELO_POR_DEFECTO, SIN_FOTOS, type AjustesFotos, type Contenido, type Fragmento, type Reserva } from "./logica.ts";

const URL_SB = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICIO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const admin = createClient(URL_SB, SERVICIO, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { "x-audit-source": FUNCION } },
});

// web_contenido cambia poco: se guarda 60 s por instancia.
let contenidoCache: { hasta: number; datos: Contenido } | null = null;
async function leerContenido(): Promise<Contenido> {
  if (contenidoCache && contenidoCache.hasta > Date.now()) return contenidoCache.datos;
  const { data, error } = await admin.from("web_contenido").select("clave, valor").in("clave", ["negocio", "servicios", "faq"]);
  if (error) throw new Error(error.message);
  const datos: Contenido = {};
  for (const fila of data ?? []) datos[fila.clave as string] = fila.valor;
  contenidoCache = { hasta: Date.now() + 60_000, datos };
  return datos;
}

// Fotos del chat: también 60 s por instancia y por ajustes (catálogos elegidos o books).
const fotosCache = new Map<string, { hasta: number; datos: FotoConocimiento[] }>();
async function leerFotos(a: AjustesFotos): Promise<FotoConocimiento[]> {
  const clave = `${a.fuente}:${[...a.catalogos].sort().join(",")}`;
  const guardado = fotosCache.get(clave);
  if (guardado && guardado.hasta > Date.now()) return guardado.datos;
  let datos: FotoConocimiento[] = [];
  if (a.fuente === "catalogos" && a.catalogos.length) {
    const { data, error } = await admin.from("chat_fotos_conocimiento")
      .select("id, catalogo_id, proveedor, categoria, modelo, atributos, palabras_clave, imagen, ancho, alto, orden")
      .in("catalogo_id", a.catalogos).eq("activa", true).order("orden").limit(2000);
    if (error) throw new Error(error.message);
    datos = (data ?? []).map((f) => fotoDeCatalogo(f as Record<string, unknown>)).filter((f): f is FotoConocimiento => f !== null);
  } else if (a.fuente === "books") {
    const { data: books, error } = await admin.from("web_albumes").select("id, titulo, descripcion, servicio").eq("publicado", true);
    if (error) throw new Error(error.message);
    const porId = new Map((books ?? []).map((b) => [b.id as string, b]));
    if (porId.size) {
      const { data: fotos, error: e2 } = await admin.from("web_fotos")
        .select("id, album_id, ruta, titulo, alt, ancho, alto, orden").eq("publicado", true).in("album_id", [...porId.keys()]).limit(3000);
      if (e2) throw new Error(e2.message);
      datos = (fotos ?? []).map((f) => fotoDeBook(
        { id: f.id, url: `${URL_SB}/storage/v1/object/public/web-fotos/${f.ruta}`, titulo: f.titulo, alt: f.alt, orden: f.orden, ancho: f.ancho, alto: f.alto },
        porId.get(f.album_id as string)!,
      ));
    }
  }
  fotosCache.set(clave, { hasta: Date.now() + 60_000, datos });
  return datos;
}

/**
 * Fragmentos de la base de conocimiento para una pregunta (web_chat_buscar, con índices de texto completo y
 * trigramas). Como mucho 1,5 s: si tarda más, se responde sin ellos.
 */
async function buscarConocimiento(texto: string): Promise<Fragmento[]> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => rechazar(new Error("timeout en web_chat_buscar")), 1500);
  });
  try {
    const { data, error } = await Promise.race([admin.rpc("web_chat_buscar", { p_texto: texto, p_limite: MAX_FRAGMENTOS }), limite]);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<{ id?: unknown; titulo?: unknown; texto?: unknown }>)
      .filter((f) => typeof f.id === "string" && typeof f.titulo === "string" && typeof f.texto === "string")
      .map((f) => ({ id: f.id as string, titulo: f.titulo as string, texto: f.texto as string }));
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }
}

/** Ajustes de fotos que devuelve web_asistente_reservar (si faltan o no son válidos, sin fotos). */
function ajustesFotos(r: { fotos_fuente?: unknown; fotos_catalogos?: unknown } | null): AjustesFotos {
  if (!r || !FUENTES_FOTOS.includes(r.fotos_fuente as FuenteFotos)) return SIN_FOTOS;
  const catalogos = Array.isArray(r.fotos_catalogos) ? r.fotos_catalogos.filter((c): c is string => typeof c === "string") : [];
  return { fuente: r.fotos_fuente as FuenteFotos, catalogos };
}

/** `fetch` que manda a Claude los modelos claude-… y a OpenAI el resto (ver _shared/ia). */
const fetchIA = crearFetchIA({ funcion: FUNCION });

Deno.serve((req: Request) =>
  manejarWebChat(req, {
    clave: claveIA("chatweb"),
    fetch: fetchIA,
    ip: ipCliente,
    sal: SERVICIO,
    autorizarPrueba: (r) => exigirPermiso(r, "web_contenido", "edit", { crearCliente: createClient, corsHeaders: CORS }),
    async reservar(ipHash, prueba): Promise<Reserva> {
      const { data, error } = await admin.rpc("web_asistente_reservar", { p_ip_hash: ipHash, p_prueba: prueba });
      if (error) throw new Error(error.message);
      const r = data as {
        ok?: boolean; id?: number; modelo?: string; instrucciones?: string; motivo?: string; mensaje_limite?: string;
        fotos_fuente?: unknown; fotos_catalogos?: unknown;
      } | null;
      const mensajeLimite = typeof r?.mensaje_limite === "string" ? r.mensaje_limite : null;
      const fotos = ajustesFotos(r);
      if (r?.ok === true && typeof r.modelo === "string") {
        // El modelo guardado en Web › Asistente, si su proveedor tiene clave; si es de Claude y aún no hay
        // ANTHROPIC_API_KEY, el de OpenAI de siempre (y al revés).
        const modelo = modeloUtilizable(FUNCION, r.modelo, MODELO_POR_DEFECTO, "chatweb").modelo;
        return { ok: true, id: typeof r.id === "number" ? r.id : null, modelo, instrucciones: r.instrucciones ?? "", mensajeLimite, fotos };
      }
      if (r?.ok === false && (r.motivo === "apagado" || r.motivo === "limite_ip" || r.motivo === "limite_dia" || r.motivo === "limite_gasto")) {
        return { ok: false, motivo: r.motivo, mensajeLimite, fotos };
      }
      throw new Error("Respuesta inesperada de web_asistente_reservar");
    },
    async marcar(id, resultado) {
      await admin.rpc("web_asistente_marcar", { p_id: id, p_resultado: resultado });
    },
    contenido: leerContenido,
    registrar: (uso, opciones) => registrarUso(uso, { ...opciones, cliente: admin }),
    fotos: leerFotos,
    conocimiento: buscarConocimiento,
  }),
);
