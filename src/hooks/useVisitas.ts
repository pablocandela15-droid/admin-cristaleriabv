import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

// ---------------------------------------------------------------------------
// Visitas técnicas (migración 20261130140000_visitas_tecnicas): lecturas con la RLS de la sección «visitas» y
// cambios por la Edge Function visitas-panel (para que Google Calendar quede siempre al día).
// Sin tipos generados: las tablas son nuevas y la página tiene que decir «falta la migración» en vez de romper.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

export const CLAVE_VISITAS = ["visitas"] as const;

export interface Franja {
  dia: number;
  inicio: string;
  fin: string;
}

export interface TipoVisita {
  clave: string;
  nombre: string;
  minutos: number;
}

export interface ConfigVisitas {
  activo: boolean;
  franjas: Franja[];
  tipos: TipoVisita[];
  antelacion_min_dias: number;
  antelacion_max_dias: number;
  paso_minutos: number;
  margen_minutos: number;
  /** Km por carretera como mucho entre visitas seguidas de una franja (0 = sin tope). */
  km_max_entre_visitas: number;
  fechas_bloqueadas: string[];
  origen_direccion: string;
  origen_lat: number;
  origen_lng: number;
  optimizar_activo: boolean;
  dias_optimizacion: number;
  ahorro_minimo: number;
  horas_respuesta: number;
  envio_automatico: boolean;
  whatsapp_plantilla: string;
  whatsapp_idioma: string;
  web_url: string;
  google_calendario_id: string;
  actualizado_en: string;
}

export type EstadoVisita = "reservada" | "hecha" | "cancelada" | "no_presentado";

export interface Visita {
  id: string;
  referencia: string;
  estado: EstadoVisita;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  duracion_min: number;
  tipo_clave: string;
  tipo_nombre: string;
  cliente_nombre: string;
  cliente_telefono: string;
  cliente_email: string | null;
  direccion: string;
  poblacion: string;
  direccion_mapa: string | null;
  lat: number | null;
  lng: number | null;
  notas: string | null;
  notas_internas: string | null;
  origen: "web" | "panel";
  presupuesto_web_id: string | null;
  cliente_id: string | null;
  proyecto_id: string | null;
  google_estado: "pendiente" | "ok" | "error" | "sin_conexion";
  google_error: string | null;
  hora_reservada: string | null;
  motivo_cancelacion: string | null;
  creado_en: string;
}

export interface Propuesta {
  id: string;
  visita_id: string;
  hora_actual: string;
  hora_propuesta: string;
  estado: "pendiente" | "aceptada" | "rechazada" | "caducada" | "anulada";
  aplicada: boolean;
  sin_aplicar: boolean;
  mensaje: string | null;
  caduca_en: string;
  enviada_por: "whatsapp_api" | "manual" | null;
  enviada_en: string | null;
  envio_error: string | null;
  respondida_en: string | null;
  creado_en: string;
  visita: Pick<Visita, "referencia" | "fecha" | "cliente_nombre" | "cliente_telefono" | "poblacion" | "estado"> | null;
}

export interface EstadoConexiones {
  google: { app: boolean; conectado: boolean; email?: string | null; error?: string | null; redirect_uri: string; pendientes: number; conectado_en?: string | null };
  whatsapp_api: boolean;
  rutas: "ors" | "osrm";
  ia: boolean;
}

export interface ResultadoFranja {
  franja: { inicio: string; fin: string };
  resultado: "sin_cambios" | "propuesta" | "ya_optimizada" | "pocas" | "error";
  viajeActual?: number;
  viajeNuevo?: number;
  fuente?: "ors" | "osrm" | "estimacion";
  cambios?: Array<{ visita_id: string; referencia: string; cliente: string; poblacion: string; hora_actual: string; hora_nueva: string }>;
  orden?: Array<{ visita_id: string; referencia: string; cliente: string; poblacion: string; hora: string }>;
  propuestas?: number;
  enviadas?: number;
  error?: string;
}

function sinMigracion(e: { code?: string; message?: string } | null): boolean {
  if (!e) return false;
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  return /visitas_/.test(e.message ?? "") && /does not exist|could not find|schema cache/i.test(e.message ?? "");
}

/** Llama a visitas-panel y devuelve su respuesta; los errores llevan el mensaje de la función. */
export async function llamarVisitasPanel<T>(cuerpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>("visitas-panel", { body: cuerpo });
  if (error) {
    let mensaje = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const j = (await ctx.clone().json()) as { error?: string };
        if (j?.error) mensaje = j.error;
      } catch {
        /* sin cuerpo JSON */
      }
    }
    throw new Error(mensaje || "No se ha podido completar.");
  }
  return data as T;
}

export function useConfigVisitas() {
  return useQuery({
    queryKey: [...CLAVE_VISITAS, "config"],
    queryFn: async (): Promise<ConfigVisitas | null> => {
      const { data, error } = await sb.from("visitas_config").select("*").eq("id", 1).maybeSingle();
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      return data as ConfigVisitas | null;
    },
  });
}

/** Columnas de `visitas_config` con permiso de escritura desde el panel (las mismas que el `grant update` de la migración). */
export const CAMPOS_CONFIG_EDITABLES = [
  "activo", "franjas", "tipos", "antelacion_min_dias", "antelacion_max_dias", "paso_minutos", "margen_minutos",
  "fechas_bloqueadas", "origen_direccion", "origen_lat", "origen_lng", "optimizar_activo", "dias_optimizacion",
  "ahorro_minimo", "horas_respuesta", "envio_automatico", "whatsapp_plantilla", "whatsapp_idioma", "web_url",
  "google_calendario_id", "km_max_entre_visitas",
] as const;

export function useGuardarConfigVisitas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (cambios: Partial<Omit<ConfigVisitas, "actualizado_en">>) => {
      // Solo las columnas que el panel puede cambiar (las demás, como `id`, no tienen permiso de escritura).
      const fila = Object.fromEntries(Object.entries(cambios).filter(([k]) => (CAMPOS_CONFIG_EDITABLES as readonly string[]).includes(k)));
      const { error } = await sb.from("visitas_config").update(fila).eq("id", 1);
      if (error) throw new Error(error.message.includes("check") ? "Hay un valor no válido (revisa franjas, duraciones y antelación)." : error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_VISITAS }),
  });
}

/** Visitas entre dos fechas (incluidas), en orden. */
export function useVisitasEntre(desde: string, hasta: string) {
  return useQuery({
    queryKey: [...CLAVE_VISITAS, "lista", desde, hasta],
    queryFn: async (): Promise<Visita[] | null> => {
      const { data, error } = await sb.from("visitas_tecnicas").select("*").gte("fecha", desde).lte("fecha", hasta)
        .order("fecha").order("hora_inicio");
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      return (data ?? []) as Visita[];
    },
  });
}

export function useVisita(id: string | null) {
  return useQuery({
    queryKey: [...CLAVE_VISITAS, "una", id],
    enabled: Boolean(id),
    queryFn: async (): Promise<Visita | null> => {
      const { data, error } = await sb.from("visitas_tecnicas").select("*").eq("id", id).maybeSingle();
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      return data as Visita | null;
    },
  });
}

export function usePropuestas() {
  return useQuery({
    queryKey: [...CLAVE_VISITAS, "propuestas"],
    queryFn: async (): Promise<Propuesta[]> => {
      const { data, error } = await sb.from("visitas_propuestas")
        .select("*, visita:visitas_tecnicas(referencia, fecha, cliente_nombre, cliente_telefono, poblacion, estado)")
        .order("creado_en", { ascending: false }).limit(100);
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return (data ?? []) as Propuesta[];
    },
  });
}

export function useEstadoConexiones() {
  return useQuery({
    queryKey: [...CLAVE_VISITAS, "estado"],
    queryFn: () => llamarVisitasPanel<EstadoConexiones>({ accion: "estado" }),
    staleTime: 30_000,
    retry: false,
  });
}

export interface TramoRuta {
  /** Id de la visita de llegada, u «origen» (vuelta al taller). */
  hasta: string;
  km: number | null;
  minutos: number;
}

export interface RutaDia {
  fecha: string;
  visitas: string[];
  tramos: TramoRuta[];
  km: number | null;
  minutos: number;
  trazado: Array<[number, number]> | null;
}

export interface RutasVisitas {
  dias: RutaDia[];
  fuente: "ors" | "osrm" | "estimacion";
  origen: { lat: number; lng: number };
}

/** Km y minutos de coche entre las visitas de cada día (y el trazado por carretera para el mapa). */
export function useRutasVisitas(desde: string, hasta: string, opciones: { trazado?: boolean; activo?: boolean; firma?: string } = {}) {
  return useQuery({
    queryKey: [...CLAVE_VISITAS, "rutas", desde, hasta, Boolean(opciones.trazado), opciones.firma ?? ""],
    enabled: opciones.activo ?? true,
    queryFn: () => llamarVisitasPanel<RutasVisitas>({ accion: "ruta", desde, hasta, trazado: Boolean(opciones.trazado) }),
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

/** «12,3 km» (o «—» si falta). */
export const textoKm = (km: number | null | undefined) =>
  km === null || km === undefined ? "—" : `${km.toLocaleString("es-ES", { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
/** «1 h 05 min» o «25 min». */
export const textoMinutos = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`);

/** Acción de visitas-panel que cambia datos: al terminar, recarga todo lo de visitas. */
export function useAccionVisitas<T = unknown>() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cuerpo: Record<string, unknown>) => llamarVisitasPanel<T>(cuerpo),
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_VISITAS }),
  });
}

/** Notas internas y enlaces con Proyectos (no salen en el calendario): directo con la RLS. */
export function useGuardarNotasVisita() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...cambios }: { id: string; notas_internas?: string | null; cliente_id?: string | null; proyecto_id?: string | null }) => {
      const { error } = await sb.from("visitas_tecnicas").update(cambios).eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_VISITAS }),
  });
}

// ─── Utilidades de fechas (hora local del navegador = España) ───────────────
export const hoyIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Lunes de la semana de una fecha. */
export function lunesDe(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return sumarDias(fecha, d === 0 ? -6 : 1 - d);
}
export const NOMBRES_DIA = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
export function fechaCorta(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  return d.toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
export function fechaLarga(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  return d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
export const hm = (t: string | null | undefined) => (t ?? "").slice(0, 5);
