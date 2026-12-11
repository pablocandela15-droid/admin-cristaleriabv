import { useEffect, useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

// ---------------------------------------------------------------------------
// Candado de «Ventas» (migración 20261210300000_candado_ventas): FactuGlass y ContaGlass van en el menú dentro del
// desplegable «Ventas», que pide una contraseña extra. Quien la escribe abre los dos módulos para su inicio de sesión;
// se cierran solos al rato sin actividad (minutos configurables) y queda registro de cada acceso. La contraseña la
// comprueba la base de datos y, mientras está cerrado, ni las tablas ni las funciones de los dos módulos responden:
// esto es solo la parte que lo enseña.
//
// El estado vive aquí (un almacén pequeño, sin React Query) porque lo leen a la vez el menú lateral y las páginas.
// Sin la migración aplicada (o sin contraseña puesta) todo se comporta como antes: abierto.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

/** Nombre del aviso de «se está usando Ventas» que escucha el cierre automático. */
export const EVENTO_ACTIVIDAD_VENTAS = "ventas:actividad";
/**
 * Un trabajo largo dentro de Ventas (una importación) cuenta como estar usándolo: sin esto, el cierre automático por
 * inactividad lo cortaría a media faena si nadie toca el ratón mientras tanto.
 */
export function avisarActividadVentas(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENTO_ACTIVIDAD_VENTAS));
}

/** Módulos del catálogo (`lib/modulosPanel.ts`) que van dentro de «Ventas». */
export const CLAVES_MODULOS_VENTAS: readonly string[] = ["ventas", "contabilidad"];

export interface EstadoCandado {
  /** Aún no se sabe (primera consulta en marcha). */
  cargando: boolean;
  hayClave: boolean;
  abierto: boolean;
  /** Minutos sin actividad tras los que se cierra solo. */
  minutos: number;
  /** Cuándo caduca en el servidor si no hay más actividad (ISO). */
  caduca: string | null;
  /** El super admin: pone la contraseña, los minutos y ve el registro. */
  puedeConfigurar: boolean;
}
export const ESTADO_ABIERTO_SIN_CLAVE: EstadoCandado = { cargando: false, hayClave: false, abierto: true, minutos: 15, caduca: null, puedeConfigurar: false };
const ESTADO_INICIAL: EstadoCandado = { ...ESTADO_ABIERTO_SIN_CLAVE, cargando: true, abierto: false };

/** Respuesta al escribir una contraseña. Si no vale: `motivo` «clave» (con los intentos que `quedan`) o «espera» (con los `minutos`). */
export interface ResultadoClave {
  ok: boolean;
  motivo?: "clave" | "espera";
  quedan?: number;
  minutos?: number;
}

export interface AccesoVentas {
  id: number;
  en: string;
  email: string | null;
  evento: EventoCandado;
  detalle: Record<string, unknown>;
  ip: string | null;
  user_agent: string | null;
}
export type EventoCandado =
  | "desbloqueo" | "intento_fallido" | "bloqueo_por_intentos" | "bloqueo" | "cierre_automatico"
  | "exportacion" | "clave_puesta" | "clave_cambiada" | "clave_quitada" | "ajuste";

export const ETIQUETA_EVENTO: Record<EventoCandado, string> = {
  desbloqueo: "Abre Ventas",
  intento_fallido: "Contraseña incorrecta",
  bloqueo_por_intentos: "Bloqueado por fallar 5 veces",
  bloqueo: "Cierra Ventas",
  cierre_automatico: "Cierre automático por inactividad",
  exportacion: "Exporta",
  clave_puesta: "Pone la contraseña",
  clave_cambiada: "Cambia la contraseña",
  clave_quitada: "Quita la contraseña",
  ajuste: "Cambia el cierre automático",
};

/** Texto de la columna «Detalle» del registro. */
export function detalleAcceso(a: Pick<AccesoVentas, "evento" | "detalle">): string {
  if (a.evento === "exportacion") return String(a.detalle?.que ?? "");
  if (a.evento === "ajuste" && a.detalle?.minutos != null) return `${a.detalle.minutos} minutos`;
  if (a.evento === "intento_fallido" && a.detalle?.donde === "cambio_de_clave") return "Al cambiar la contraseña";
  return "";
}

/** Frase para quien ha fallado la contraseña. */
export function mensajeResultado(r: ResultadoClave): string {
  if (r.ok) return "";
  const minutos = r.minutos ?? 15;
  const quedan = r.quedan ?? 0;
  if (r.motivo === "espera") return `Demasiados intentos fallidos. Espera ${minutos === 1 ? "1 minuto" : `${minutos} minutos`} y vuelve a probar.`;
  if (quedan <= 0) return "Contraseña incorrecta. No quedan intentos: espera 15 minutos.";
  return `Contraseña incorrecta. ${quedan === 1 ? "Queda 1 intento" : `Quedan ${quedan} intentos`}.`;
}

type ErrorBase = { message?: string; code?: string } | null;
const sinMigracion = (e: ErrorBase) =>
  !!e && (e.code === "PGRST202" || e.code === "42883" || (/candado_/.test(e.message ?? "") && /does not exist|could not find|schema cache/i.test(e.message ?? "")));

/** Mensaje legible de un error de la base: llegan como «candado_clave: frase para el usuario». */
export function mensajeErrorCandado(e: ErrorBase): string {
  const m = e?.message ?? "Error desconocido";
  const propio = m.match(/candado_[a-z_]+: (.+)$/s);
  if (propio) return propio[1].charAt(0).toUpperCase() + propio[1].slice(1) + (/[.!?]$/.test(propio[1]) ? "" : ".");
  if (sinMigracion(e)) return "Falta aplicar la migración del candado de Ventas.";
  return m;
}

// ─── Almacén ────────────────────────────────────────────────────────────────
let estado: EstadoCandado = ESTADO_INICIAL;
let cargaEnCurso: Promise<EstadoCandado> | null = null;
let cargado = false;
let usuario: string | null | undefined;
let escuchandoSesion = false;
const oyentes = new Set<() => void>();

function poner(nuevo: EstadoCandado) {
  const igual = (Object.keys(nuevo) as (keyof EstadoCandado)[]).every((k) => estado[k] === nuevo[k]);
  if (igual) return;
  estado = nuevo;
  oyentes.forEach((o) => o());
}

export const leerEstadoCandado = () => estado;

/** Vuelve a preguntar a la base cómo está el candado. Nunca lanza: si no se puede saber, la base sigue mandando. */
export function cargarEstadoCandado(): Promise<EstadoCandado> {
  if (cargaEnCurso) return cargaEnCurso;
  cargaEnCurso = (async () => {
    try {
      const { data, error } = await sb.rpc("candado_estado");
      if (error || !data) {
        // Sin la función (migración sin aplicar): como antes del candado. Otro fallo (sin conexión…): se deja lo que
        // había y, si aún no se sabía nada, se enseña el módulo (la base no devolverá nada si está cerrado).
        if (sinMigracion(error) || !cargado) poner(ESTADO_ABIERTO_SIN_CLAVE);
      } else {
        const d = data as { hay_clave?: boolean; abierto?: boolean; minutos?: number; caduca?: string | null; puede_configurar?: boolean };
        poner({ cargando: false, hayClave: !!d.hay_clave, abierto: !!d.abierto, minutos: Number(d.minutos) || 15, caduca: d.caduca ?? null, puedeConfigurar: !!d.puede_configurar });
      }
    } catch {
      if (!cargado) poner(ESTADO_ABIERTO_SIN_CLAVE);
    }
    cargado = true;
    cargaEnCurso = null;
    return estado;
  })();
  return cargaEnCurso;
}

function escucharSesion() {
  if (escuchandoSesion) return;
  escuchandoSesion = true;
  try {
    sb.auth.onAuthStateChange((_evento, sesion) => {
      const id = sesion?.user?.id ?? null;
      if (id === usuario) return;
      const primera = usuario === undefined;
      usuario = id;
      if (primera) return;
      // Otra persona (o nadie): lo que se sabía ya no vale. Fuera del callback de Auth, que no admite llamadas dentro.
      cargado = false;
      poner(ESTADO_INICIAL);
      if (id) setTimeout(() => void cargarEstadoCandado(), 0);
    });
  } catch {
    // Sin cliente de Auth (pruebas): no hay cambios de sesión que seguir.
  }
}

function suscribir(oyente: () => void) {
  oyentes.add(oyente);
  return () => {
    oyentes.delete(oyente);
  };
}

/** Estado del candado, compartido por el menú y las páginas. La primera vez lo pide a la base. */
export function useCandadoVentas(): EstadoCandado {
  const actual = useSyncExternalStore(suscribir, leerEstadoCandado, leerEstadoCandado);
  useEffect(() => {
    escucharSesion();
    if (!cargado) void cargarEstadoCandado();
  }, []);
  return actual;
}

// ─── Acciones ───────────────────────────────────────────────────────────────
function resultado(data: unknown): ResultadoClave {
  const d = (data ?? {}) as { ok?: boolean; motivo?: string; quedan?: number; minutos?: number };
  if (d.ok) return { ok: true };
  if (d.motivo === "espera") return { ok: false, motivo: "espera", minutos: Math.max(1, Number(d.minutos) || 15) };
  return { ok: false, motivo: "clave", quedan: Math.max(0, Number(d.quedan) || 0) };
}

/** Escribe la contraseña extra. Con la buena, «Ventas» queda abierto en esta sesión. */
export async function desbloquearCandado(clave: string): Promise<ResultadoClave> {
  const { data, error } = await sb.rpc("candado_desbloquear", { p_clave: clave });
  if (error) throw new Error(mensajeErrorCandado(error));
  const r = resultado(data);
  if (r.ok) await cargarEstadoCandado();
  return r;
}

/** Cierra «Ventas» en esta sesión (a mano o por inactividad). */
export async function bloquearCandado(motivo: "manual" | "inactividad" = "manual"): Promise<void> {
  if (estado.hayClave) poner({ ...estado, abierto: false, caduca: null });
  try {
    await sb.rpc("candado_bloquear", { p_motivo: motivo });
  } catch {
    // Sin conexión: en el servidor caduca solo.
  }
  await cargarEstadoCandado();
}

/** «Sigo aquí». false = en el servidor ya está cerrado. null = no se ha podido preguntar. */
export async function latidoCandado(): Promise<boolean | null> {
  try {
    const { data, error } = await sb.rpc("candado_latido");
    if (error) return null;
    return data === true;
  } catch {
    return null;
  }
}

/** Pone, cambia o quita (nueva vacía) la contraseña. Solo el super admin. */
export async function ponerClaveCandado(nueva: string, actual: string | null): Promise<ResultadoClave> {
  const { data, error } = await sb.rpc("candado_poner_clave", { p_nueva: nueva, p_actual: actual });
  if (error) throw new Error(mensajeErrorCandado(error));
  const r = resultado(data);
  if (r.ok) await cargarEstadoCandado();
  return r;
}

export async function ajustarCandado(minutos: number): Promise<void> {
  const { error } = await sb.rpc("candado_ajustar", { p_minutos: minutos });
  if (error) throw new Error(mensajeErrorCandado(error));
  await cargarEstadoCandado();
}

export async function leerAccesosVentas(limite: number, antes: number | null): Promise<AccesoVentas[]> {
  const { data, error } = await sb.rpc("candado_accesos", { p_limite: limite, p_antes: antes });
  if (error) throw new Error(mensajeErrorCandado(error));
  return ((data ?? []) as AccesoVentas[]).map((a) => ({ ...a, id: Number(a.id), detalle: a.detalle ?? {} }));
}

/**
 * Apunta en el registro de accesos lo que se saca de «Ventas» (un PDF, un CSV…). Los ficheros se generan en el
 * navegador, así que lo dice el panel. No espera ni molesta si falla: la exportación ya está hecha.
 */
export function anotarExportacionVentas(que: string): void {
  void (async () => {
    try {
      await sb.rpc("candado_anotar_exportacion", { p_que: que });
    } catch {
      // Nada que hacer aquí.
    }
  })();
}

/** Solo para las pruebas: deja el almacén como recién cargada la página. */
export function reiniciarCandadoParaPruebas(nuevo?: EstadoCandado) {
  cargado = !!nuevo;
  cargaEnCurso = null;
  estado = nuevo ?? ESTADO_INICIAL;
  oyentes.forEach((o) => o());
}
