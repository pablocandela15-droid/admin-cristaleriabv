import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

// Facturas › Correo (20261201400000_correo_facturas.sql): las cuentas de correo de las que se leen las facturas y lo
// que ha llegado. El panel solo LEE las tablas (con «Editar» en Facturas); dar de alta, probar, borrar y «Revisar
// ahora» van por la Edge Function `correo-facturas`, que cifra la contraseña (nunca vuelve al navegador).

const sb = supabase as unknown as SupabaseClient;

export const CLAVE_CORREO_CUENTAS = ["correo-facturas", "cuentas"] as const;
export const CLAVE_CORREO_ADJUNTOS = ["correo-facturas", "adjuntos"] as const;
export const CLAVE_IMPORTACIONES_DRIVE = ["correo-facturas", "importaciones"] as const;

export interface CuentaCorreo {
  id: string;
  nombre: string;
  email: string;
  servidor: string;
  puerto: number;
  usuario: string;
  carpeta: string;
  activa: boolean;
  revisado_at: string | null;
  ultimo_ok_at: string | null;
  ultimo_error: string | null;
  correos_revisados: number;
  adjuntos_leidos: number;
  created_at: string;
}

export type EstadoAdjuntoCorreo = "leyendo" | "guardado" | "repetido" | "error" | "descartado";

export interface AdjuntoCorreo {
  id: number;
  /** «correo» o «drive» (importado de una carpeta de Drive). */
  origen?: "correo" | "drive";
  cuenta_id: string | null;
  remitente: string | null;
  asunto: string | null;
  recibido_at: string;
  nombre: string;
  estado: EstadoAdjuntoCorreo;
  factura_id: number | null;
  drive_id: string | null;
  drive_ruta: string | null;
  error: string | null;
  created_at: string;
}

export interface FormularioCuenta {
  id?: string | null;
  nombre: string;
  email: string;
  servidor: string;
  puerto: number;
  usuario: string;
  carpeta: string;
  activa: boolean;
  contrasena: string;
}

export interface ResultadoCorreo {
  ok: boolean;
  error?: string;
  id?: string;
  correos?: number;
  nombre?: string;
}

export type EstadoImportacion = "pendiente" | "leyendo" | "terminada" | "error" | "cancelada";

/** Una carpeta de Drive cuyas facturas se importan (20261201500000_importar_drive.sql). */
export interface ImportacionDrive {
  id: string;
  carpeta_id: string;
  nombre: string;
  /** «inventario»: solo se apuntó lo que hay, sin OCR. */
  modo?: "importar" | "inventario";
  estado: EstadoImportacion;
  carpetas_vistas: number;
  encontrados: number;
  leidos: number;
  repetidos: number;
  saltados: number;
  errores: number;
  ultimo_error: string | null;
  terminada_at: string | null;
  created_at: string;
}

/** Mensaje legible del error de una Edge Function (el cuerpo trae { error }). */
async function mensajeFuncion(error: unknown, porDefecto: string): Promise<string> {
  const ctx = (error as { context?: Response })?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const j = await ctx.json();
      if (typeof j?.error === "string") return j.error;
    } catch {
      // cuerpo no JSON
    }
  }
  return error instanceof Error && error.message ? error.message : porDefecto;
}

async function llamar(cuerpo: Record<string, unknown>, porDefecto: string): Promise<ResultadoCorreo> {
  const { data, error } = await supabase.functions.invoke<ResultadoCorreo>("correo-facturas", { body: cuerpo });
  if (error) return { ok: false, error: await mensajeFuncion(error, porDefecto) };
  return data ?? { ok: false, error: "Respuesta vacía" };
}

export function useCuentasCorreo(enabled = true) {
  return useQuery({
    queryKey: CLAVE_CORREO_CUENTAS,
    enabled,
    refetchInterval: 60_000,
    queryFn: async (): Promise<CuentaCorreo[]> => {
      const { data, error } = await sb.from("correo_cuentas")
        .select("id, nombre, email, servidor, puerto, usuario, carpeta, activa, revisado_at, ultimo_ok_at, ultimo_error, correos_revisados, adjuntos_leidos, created_at")
        .order("created_at");
      if (error) throw new Error(error.message);
      return (data ?? []) as CuentaCorreo[];
    },
  });
}

export function useAdjuntosCorreo(enabled = true, limite = 50) {
  return useQuery({
    queryKey: [...CLAVE_CORREO_ADJUNTOS, limite],
    enabled,
    refetchInterval: 30_000,
    queryFn: async (): Promise<AdjuntoCorreo[]> => {
      const { data, error } = await sb.from("correo_adjuntos")
        .select("id, origen, cuenta_id, remitente, asunto, recibido_at, nombre, estado, factura_id, drive_id, drive_ruta, error, created_at")
        .order("created_at", { ascending: false })
        .limit(limite);
      if (error) throw new Error(error.message);
      return (data ?? []) as AdjuntoCorreo[];
    },
  });
}

export function useImportacionesDrive(enabled = true) {
  return useQuery({
    queryKey: CLAVE_IMPORTACIONES_DRIVE,
    enabled,
    // Mientras hay una en marcha se refresca más a menudo.
    refetchInterval: (q) => ((q.state.data as ImportacionDrive[] | undefined)?.some((i) => i.estado === "pendiente" || i.estado === "leyendo") ? 15_000 : 60_000),
    queryFn: async (): Promise<ImportacionDrive[]> => {
      const { data, error } = await sb.from("drive_importaciones")
        .select("id, carpeta_id, nombre, modo, estado, carpetas_vistas, encontrados, leidos, repetidos, saltados, errores, ultimo_error, terminada_at, created_at")
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw new Error(error.message);
      return (data ?? []) as ImportacionDrive[];
    },
  });
}

function useInvalidarCorreo() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: CLAVE_CORREO_CUENTAS });
    void qc.invalidateQueries({ queryKey: CLAVE_CORREO_ADJUNTOS });
    void qc.invalidateQueries({ queryKey: CLAVE_IMPORTACIONES_DRIVE });
  };
}

/** Importa las facturas de una carpeta de Drive (se pega su enlace). */
export function useImportarDrive() {
  const invalidar = useInvalidarCorreo();
  return useMutation({
    mutationFn: (url: string) => llamar({ modo: "importar_drive", url }, "No se pudo importar la carpeta."),
    onSettled: invalidar,
  });
}

export function useCancelarImportacion() {
  const invalidar = useInvalidarCorreo();
  return useMutation({
    mutationFn: (id: string) => llamar({ modo: "cancelar_importacion", id }, "No se pudo parar la importación."),
    onSettled: invalidar,
  });
}

export function useGuardarCuentaCorreo() {
  const invalidar = useInvalidarCorreo();
  return useMutation({
    mutationFn: (f: FormularioCuenta & { probar?: boolean }) => {
      const { probar, ...resto } = f;
      return llamar({ modo: probar ? "probar" : "guardar", ...resto, contrasena: resto.contrasena || undefined }, "No se pudo guardar la cuenta.");
    },
    onSettled: invalidar,
  });
}

export function useBorrarCuentaCorreo() {
  const invalidar = useInvalidarCorreo();
  return useMutation({
    mutationFn: (id: string) => llamar({ modo: "borrar", id }, "No se pudo borrar la cuenta."),
    onSettled: invalidar,
  });
}

export function useRevisarCorreo() {
  const invalidar = useInvalidarCorreo();
  return useMutation({
    mutationFn: (id?: string) => llamar({ modo: "revisar", id }, "No se pudo revisar el correo."),
    onSettled: invalidar,
  });
}

/** Servidor IMAP habitual para un correo (Gmail → imap.gmail.com; dominio propio → imap.<dominio>). */
export function servidorSugerido(email: string): string {
  const dominio = (email.split("@")[1] ?? "").trim().toLowerCase();
  if (dominio === "gmail.com" || dominio === "googlemail.com") return "imap.gmail.com";
  return dominio ? `imap.${dominio}` : "";
}

export function esGmail(servidor: string): boolean {
  return servidor.trim().toLowerCase() === "imap.gmail.com";
}

// Remitentes que el lector del correo no mira (avisos de Google, ChatGPT…). Esta tabla sí se edita desde el
// panel (RLS: «Editar» en Facturas).
export const CLAVE_REMITENTES_EXCLUIDOS = ["correo-facturas", "remitentes-excluidos"] as const;

export interface RemitenteExcluido {
  id: string;
  patron: string;
}

/** Normaliza lo escrito: «Avisos <AVISOS@Banco.es>» → «avisos@banco.es»; null si no vale. */
export function normalizarPatron(texto: string): string | null {
  const t = texto.trim().toLowerCase();
  const dir = /<([^<>\s]+)>/.exec(t)?.[1] ?? t;
  return /^@?[a-z0-9._+-]+(@[a-z0-9.-]+)?$/.test(dir) && dir.length >= 3 && dir.length <= 200 && /[.@]/.test(dir) ? dir : null;
}

export function useRemitentesExcluidos(enabled = true) {
  return useQuery({
    queryKey: CLAVE_REMITENTES_EXCLUIDOS,
    enabled,
    queryFn: async (): Promise<RemitenteExcluido[]> => {
      const { data, error } = await sb.from("correo_remitentes_excluidos").select("id, patron").order("patron");
      if (error) throw new Error(error.message);
      return (data ?? []) as RemitenteExcluido[];
    },
  });
}

export function useAnadirRemitenteExcluido() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patron: string) => {
      const { error } = await sb.from("correo_remitentes_excluidos").insert({ patron });
      if (error) throw new Error(error.code === "23505" ? "Ya está en la lista" : error.message);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: CLAVE_REMITENTES_EXCLUIDOS }),
  });
}

export function useQuitarRemitenteExcluido() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("correo_remitentes_excluidos").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: CLAVE_REMITENTES_EXCLUIDOS }),
  });
}
