// web-simulador: «Así quedará tu baño» de la web (pública, verify_jwt = false). La lógica está en ./logica.ts y los
// textos para la IA en ./prompt.ts; aquí solo los clientes de Supabase. Los ajustes (encendido, modelo, calidad,
// catálogos y límites) se editan en Web › Simulador. Secreto: OPENAI_API_KEY_CHATWEB o, si no está, OPENAI_API_KEY.
// OCR_TRABAJOS_SECRET: el de las llamadas de servidor (accion «vista», desde web_simulador_vistas_lanzar).
// SIMULADOR_URL_WEB (opcional): la web de la que se descargan las fotos del catálogo (por defecto, la de producción).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { claveIA, modeloIA } from "../_shared/ia/modelos.ts";
import { crearFetchIA } from "../_shared/ia/proveedor.ts";
import { ipCliente } from "../_shared/ip-cliente.ts";
import { registrarUso } from "../_shared/registrar-uso-ia.ts";
import { verificarSecreto } from "../_shared/secreto-servidor.ts";
import { CORS, FUNCION, MODELO_ANALISIS, fotoDeFila, manejarSimulador, type FotoCatalogo, type Reserva, type VistaColor } from "./logica.ts";

const URL_SB = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICIO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const URL_WEB = (Deno.env.get("SIMULADOR_URL_WEB") ?? "").trim() || "https://cristaleriabv.vercel.app";
const admin = createClient(URL_SB, SERVICIO, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { "x-audit-source": FUNCION } },
});

// Las fotos del catálogo cambian poco: 5 minutos por instancia. El estado (encendido y catálogos), 30 s.
let fotosCache: { hasta: number; datos: FotoCatalogo[] } | null = null;
async function leerFotos(): Promise<FotoCatalogo[]> {
  if (fotosCache && fotosCache.hasta > Date.now()) return fotosCache.datos;
  const { data, error } = await admin.from("chat_fotos_conocimiento")
    .select("id, catalogo_id, proveedor, categoria, modelo, atributos, imagen, ancho, alto, orden")
    .eq("activa", true).eq("categoria", "mamparas").order("catalogo_id").order("orden").limit(3000);
  if (error) throw new Error(error.message);
  const datos = (data ?? []).map((f) => fotoDeFila(f as Record<string, unknown>)).filter((f): f is FotoCatalogo => f !== null);
  fotosCache = { hasta: Date.now() + 300_000, datos };
  return datos;
}

let estadoCache: { hasta: number; datos: { activo: boolean; catalogos: string[] } } | null = null;
async function leerEstado(): Promise<{ activo: boolean; catalogos: string[] }> {
  if (estadoCache && estadoCache.hasta > Date.now()) return estadoCache.datos;
  const { data, error } = await admin.rpc("web_simulador_estado");
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { activo?: unknown; catalogos?: unknown };
  const datos = {
    activo: d.activo === true,
    catalogos: Array.isArray(d.catalogos) ? d.catalogos.filter((c): c is string => typeof c === "string") : [],
  };
  estadoCache = { hasta: Date.now() + 30_000, datos };
  return datos;
}

// Vistas por color (fotos de catálogo generadas en los colores que faltan). Pocas y cambian poco: 60 s.
const CUBO_VISTAS = "simulador-vistas";
let vistasCache: { hasta: number; datos: VistaColor[] } | null = null;
async function leerVistas(): Promise<VistaColor[]> {
  if (vistasCache && vistasCache.hasta > Date.now()) return vistasCache.datos;
  const { data, error } = await admin.from("web_simulador_vistas")
    .select("modelo_id, color, estado, ruta, ancho, alto, actualizado_en").limit(3000);
  if (error) throw new Error(error.message);
  const datos = (data ?? []).map((v) => ({
    modelo_id: v.modelo_id as string,
    color: v.color as string,
    estado: v.estado as VistaColor["estado"],
    url: v.ruta
      ? `${admin.storage.from(CUBO_VISTAS).getPublicUrl(v.ruta as string).data.publicUrl}?v=${Date.parse(v.actualizado_en as string) || 0}`
      : null,
    ancho: typeof v.ancho === "number" ? v.ancho : null,
    alto: typeof v.alto === "number" ? v.alto : null,
  }));
  vistasCache = { hasta: Date.now() + 60_000, datos };
  return datos;
}
const rutaVista = (modeloId: string, color: string) => {
  const [catalogo, modelo] = modeloId.split(":");
  const limpio = (t: string) => t.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "x";
  return `${limpio(catalogo ?? "")}/${limpio(modelo ?? modeloId)}--${color}.jpg`;
};

/** `fetch` que manda a Claude los modelos claude-… y a OpenAI el resto (la edición de imagen). Ver _shared/ia. */
const fetchIA = crearFetchIA({ funcion: FUNCION });

Deno.serve((req: Request) =>
  manejarSimulador(req, {
    // La imagen la genera OpenAI (Claude no genera imágenes); el análisis de la foto va con Claude si hay clave.
    clave: claveIA("chatweb"),
    fetch: fetchIA,
    modeloAnalisis: () => modeloIA(FUNCION, MODELO_ANALISIS, { cliente: admin, proceso: "chatweb" }),
    ip: ipCliente,
    sal: SERVICIO,
    urlWeb: URL_WEB,
    autorizarPrueba: (r) => exigirPermiso(r, "web_contenido", "edit", { crearCliente: createClient, corsHeaders: CORS }),
    estado: leerEstado,
    fotos: leerFotos,
    async reservar(ipHash, prueba): Promise<Reserva> {
      const { data, error } = await admin.rpc("web_simulador_reservar", { p_ip_hash: ipHash, p_prueba: prueba });
      if (error) throw new Error(error.message);
      const r = data as { ok?: boolean; id?: number; modelo?: string; calidad?: string; motivo?: string } | null;
      if (r?.ok === true && typeof r.modelo === "string") {
        return { ok: true, id: typeof r.id === "number" ? r.id : null, modelo: r.modelo, calidad: typeof r.calidad === "string" ? r.calidad : "high" };
      }
      if (r?.ok === false && (r.motivo === "apagado" || r.motivo === "limite_ip" || r.motivo === "limite_dia" || r.motivo === "limite_gasto")) {
        return { ok: false, motivo: r.motivo };
      }
      throw new Error("Respuesta inesperada de web_simulador_reservar");
    },
    async marcar(id, resultado) {
      await admin.rpc("web_simulador_marcar", { p_id: id, p_resultado: resultado });
    },
    registrar: (uso, opciones) => registrarUso(uso, { ...opciones, cliente: admin }),
    autorizarServidor: (r) => verificarSecreto(r, Deno.env.get("OCR_TRABAJOS_SECRET")),
    vistas: {
      listar: leerVistas,
      async reclamar(modeloId, color, origen) {
        const { data, error } = await admin.rpc("web_simulador_vista_reclamar", { p_modelo: modeloId, p_color: color, p_origen: origen });
        if (error) throw new Error(error.message);
        return data === true;
      },
      async guardar(modeloId, color, jpeg, tamano, fallo) {
        let ruta: string | null = null;
        let motivo = fallo;
        if (jpeg) {
          ruta = rutaVista(modeloId, color);
          const { error } = await admin.storage.from(CUBO_VISTAS).upload(ruta, jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "31536000" });
          if (error) {
            motivo = `Storage: ${error.message}`;
            ruta = null;
          }
        }
        const { error } = await admin.rpc("web_simulador_vista_guardar", {
          p_modelo: modeloId, p_color: color, p_ruta: ruta, p_ancho: tamano?.ancho ?? null, p_alto: tamano?.alto ?? null, p_error: motivo,
        });
        if (error) throw new Error(error.message);
        vistasCache = null;
        return ruta ? admin.storage.from(CUBO_VISTAS).getPublicUrl(ruta).data.publicUrl : null;
      },
    },
  }),
);
