import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  CONFIG_CONTA_POR_DEFECTO, type ApunteConta, type AsientoConta, type AsientoEntrada, type ConfigConta, type CuentaConta, type EjercicioConta, type FilaBalance,
  type FacturaAContabilizar, type FacturaPendiente, type LibroIva, type Mayor, type RegistroIva, type ResultadoContabilizar, type ResultadoTraspaso,
  type ResumenConta, type TipoPendiente,
} from "@/lib/contabilidad/tipos";
import type { ResultadoContasol } from "@/lib/contabilidad/contasol";
import { errorDeEnvio, mensajeErrorImportacion } from "@/lib/importarPorTandas";
import { CLAVE_VENTAS, limpiarBusqueda } from "@/hooks/useVentas";

// ---------------------------------------------------------------------------
// ContaGlass (migración 20261210200000_contaglass): plan de cuentas, diario, libros de IVA y enlace con FactuGlass,
// con la RLS de la sección «contabilidad» («Ver» consulta; «Editar» cambia). Los asientos se guardan con funciones de
// la base (conta_guardar_asiento, conta_borrar_asiento, conta_traspasar_ventas…): el número, el cuadre y el ejercicio
// cerrado los comprueba ella. Sin tipos generados: las tablas son nuevas y la página tiene que decir «falta la
// migración» en vez de romper.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

export const CLAVE_CONTA = ["contabilidad"] as const;
export const POR_PAGINA_CONTA = 50;

type ErrorBase = { message?: string; code?: string } | null;

function sinMigracion(e: ErrorBase): boolean {
  if (!e) return false;
  if (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202") return true;
  return /conta_/.test(e.message ?? "") && /does not exist|could not find|schema cache/i.test(e.message ?? "");
}

/** Mensaje legible de un error de la base. Los de ContaGlass llegan como «conta_clave: frase para el usuario». */
export function mensajeErrorConta(e: ErrorBase): string {
  const m = e?.message ?? "Error desconocido";
  if (/conta_sin_permiso/.test(m) || e?.code === "42501" || /row-level security|permission denied/i.test(m)) return "No tienes permiso para cambiar ContaGlass (hace falta «Editar»).";
  const propio = m.match(/(?:conta|ventas)_[a-z_]+: (.+)$/s);
  if (propio) return propio[1].charAt(0).toUpperCase() + propio[1].slice(1) + (/[.!?]$/.test(propio[1]) ? "" : ".");
  if (/conta_cuentas_pkey/.test(m)) return "Ya hay una cuenta con ese código.";
  if (/conta_apuntes_cuenta_fkey|foreign key/i.test(m)) return "Esa cuenta tiene apuntes o registros de IVA: no se puede borrar.";
  if (/duplicate key|unique/i.test(m)) return "Ya existe.";
  if (/check/i.test(m)) return "Hay un valor no válido. Revisa los datos.";
  return m;
}

const lanzar = (error: ErrorBase) => {
  if (error) throw new Error(mensajeErrorConta(error));
};

const num = <T extends object>(fila: T, campos: (keyof T)[]): T => {
  const r = { ...fila } as Record<string, unknown>;
  for (const c of campos) if (r[c as string] != null) r[c as string] = Number(r[c as string]);
  return r as T;
};

export function useRefrescarConta() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: CLAVE_CONTA });
    // Las listas de FactuGlass enseñan qué facturas están traspasadas y la cuenta de cada cliente.
    qc.invalidateQueries({ queryKey: CLAVE_VENTAS });
  };
}

// ─── Ajustes y resumen ──────────────────────────────────────────────────────
/** null = falta aplicar la migración. */
export function useConfigConta(activo = true) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "config"],
    enabled: activo,
    queryFn: async (): Promise<ConfigConta | null> => {
      const { data, error } = await sb.from("conta_config").select("*").eq("id", 1).maybeSingle();
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      if (!data) return CONFIG_CONTA_POR_DEFECTO;
      return num(data as ConfigConta, ["digitos"]);
    },
    staleTime: 60_000,
  });
}

export function useGuardarConfigConta() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (cambios: Partial<ConfigConta>) => {
      const { error } = await sb.from("conta_config").update(cambios).eq("id", 1);
      lanzar(error);
    },
    onSuccess: refrescar,
  });
}

export function useResumenConta() {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "resumen"],
    queryFn: async (): Promise<ResumenConta | null> => {
      const { data, error } = await sb.rpc("conta_resumen");
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(mensajeErrorConta(error));
      }
      const r = (data ?? {}) as Partial<ResumenConta>;
      return {
        ejercicio: r.ejercicio == null ? null : Number(r.ejercicio),
        ejercicios: (r.ejercicios ?? []).map((e) => ({ ...e, ejercicio: Number(e.ejercicio), descuadre: Number(e.descuadre ?? 0) })),
        cuentas: Number(r.cuentas ?? 0), asientos: Number(r.asientos ?? 0), iva_repercutido: Number(r.iva_repercutido ?? 0), iva_soportado: Number(r.iva_soportado ?? 0),
        descuadre: Number(r.descuadre ?? 0), facturas_sin_traspasar: Number(r.facturas_sin_traspasar ?? 0), cobros_sin_traspasar: Number(r.cobros_sin_traspasar ?? 0),
      };
    },
  });
}

export function useGuardarEjercicio() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (e: EjercicioConta) => {
      const { error } = await sb.rpc("conta_guardar_ejercicio", { p_ejercicio: e.ejercicio, p_inicio: e.inicio, p_fin: e.fin, p_cerrado: e.cerrado });
      lanzar(error);
    },
    onSuccess: refrescar,
  });
}

// ─── Plan de cuentas ────────────────────────────────────────────────────────
export interface FiltroCuentas { busqueda: string; solo: "todas" | "auxiliares" | "grupos"; pagina: number }

async function consultarCuentas(f: FiltroCuentas, porPagina = POR_PAGINA_CONTA): Promise<{ filas: CuentaConta[]; total: number }> {
  let q = sb.from("conta_cuentas").select("*", { count: "exact" });
  const t = limpiarBusqueda(f.busqueda).replace(/\./g, "");
  if (/^\d+$/.test(t)) q = q.like("codigo", `${t}%`);
  else if (t) q = q.or(`descripcion.ilike.%${t}%,nif.ilike.%${t}%`);
  if (f.solo === "auxiliares") q = q.eq("auxiliar", true);
  else if (f.solo === "grupos") q = q.eq("auxiliar", false);
  const { data, error, count } = await q.order("codigo").range(f.pagina * porPagina, f.pagina * porPagina + porPagina - 1);
  if (error) {
    if (sinMigracion(error)) return { filas: [], total: 0 };
    throw new Error(error.message);
  }
  return { filas: (data ?? []) as CuentaConta[], total: count ?? 0 };
}

export function useCuentas(f: FiltroCuentas) {
  return useQuery({ queryKey: [...CLAVE_CONTA, "cuentas", f], queryFn: () => consultarCuentas(f), placeholderData: keepPreviousData });
}

/** Para el buscador de cuentas de los apuntes: por código (desde el principio) o por nombre; primero las auxiliares. */
export async function buscarCuentas(texto: string, soloAuxiliares = true): Promise<CuentaConta[]> {
  const t = limpiarBusqueda(texto).replace(/\./g, "");
  let q = sb.from("conta_cuentas").select("*");
  if (/^\d+$/.test(t)) q = q.like("codigo", `${t}%`);
  else if (t) q = q.or(`descripcion.ilike.%${t}%,nif.ilike.%${t}%`);
  if (soloAuxiliares) q = q.eq("auxiliar", true);
  const { data, error } = await q.order("codigo").limit(30);
  if (error) throw new Error(mensajeErrorConta(error));
  return (data ?? []) as CuentaConta[];
}

export async function leerCuentas(codigos: string[]): Promise<CuentaConta[]> {
  const unicos = [...new Set(codigos.filter(Boolean))];
  if (!unicos.length) return [];
  const { data, error } = await sb.from("conta_cuentas").select("*").in("codigo", unicos);
  if (error) throw new Error(mensajeErrorConta(error));
  return (data ?? []) as CuentaConta[];
}

/**
 * La cuenta auxiliar principal de una cuenta del plan: «572» → 57200000. Si no existe y la de grupo sí, la crea con su
 * nombre. Devuelve null si no existe ni la una ni la otra (o si no se puede crear).
 */
export async function asegurarAuxiliarDeGrupo(grupo: string, digitos: number): Promise<CuentaConta | null> {
  const corto = grupo.replace(/\D/g, "");
  if (!corto || corto.length > digitos) return null;
  const codigo = corto.padEnd(digitos, "0");
  const cuentas = await leerCuentas([codigo, corto]);
  const existe = cuentas.find((c) => c.codigo === codigo);
  if (existe) return existe;
  const padre = cuentas.find((c) => c.codigo === corto);
  if (!padre) return null;
  const { data, error } = await sb.from("conta_cuentas").insert({ codigo, descripcion: padre.descripcion }).select().single();
  if (error) return null;
  return data as CuentaConta;
}

export type DatosCuenta = Pick<CuentaConta, "codigo" | "descripcion"> & Partial<Pick<CuentaConta, "nif" | "direccion" | "cp" | "poblacion" | "provincia" | "telefono" | "email" | "observaciones">>;

export function useGuardarCuenta() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async ({ nueva, ...c }: DatosCuenta & { nueva: boolean }): Promise<CuentaConta> => {
      const { codigo, ...resto } = c;
      const r = nueva ? await sb.from("conta_cuentas").insert({ codigo, ...resto }).select().single() : await sb.from("conta_cuentas").update(resto).eq("codigo", codigo).select().single();
      lanzar(r.error);
      return r.data as CuentaConta;
    },
    onSuccess: refrescar,
  });
}

export function useBorrarCuenta() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (codigo: string) => {
      const { error } = await sb.from("conta_cuentas").delete().eq("codigo", codigo);
      lanzar(error);
    },
    onSuccess: refrescar,
  });
}

// ─── Diario ─────────────────────────────────────────────────────────────────
export interface FiltroAsientos { ejercicio: number | null; busqueda: string; origen: string; desde: string; hasta: string; pagina: number }

async function consultarAsientos(f: FiltroAsientos, porPagina = POR_PAGINA_CONTA): Promise<{ filas: AsientoConta[]; total: number }> {
  let q = sb.from("conta_asientos").select("id, ejercicio, diario, numero, fecha, concepto, tipo, origen, ventas_documento_id, ventas_cobro_id, importe", { count: "exact" });
  if (f.ejercicio) q = q.eq("ejercicio", f.ejercicio);
  const t = limpiarBusqueda(f.busqueda);
  if (/^\d+$/.test(t)) q = q.eq("numero", Number(t));
  else if (t) q = q.ilike("concepto", `%${t}%`);
  if (f.origen) q = q.eq("origen", f.origen);
  if (f.desde) q = q.gte("fecha", f.desde);
  if (f.hasta) q = q.lte("fecha", f.hasta);
  const { data, error, count } = await q.order("fecha", { ascending: false }).order("numero", { ascending: false }).range(f.pagina * porPagina, f.pagina * porPagina + porPagina - 1);
  if (error) {
    if (sinMigracion(error)) return { filas: [], total: 0 };
    throw new Error(error.message);
  }
  return { filas: (data ?? []).map((a) => num(a as AsientoConta, ["importe"])), total: count ?? 0 };
}

export function useAsientos(f: FiltroAsientos) {
  return useQuery({ queryKey: [...CLAVE_CONTA, "asientos", f], queryFn: () => consultarAsientos(f), placeholderData: keepPreviousData });
}

export interface AsientoCompleto extends AsientoConta { apuntes: ApunteConta[]; iva: RegistroIva | null; cuentas: Record<string, string> }

const NUM_IVA: (keyof RegistroIva)[] = ["base", "cuota", "recargo", "retencion_pct", "retencion", "total"];
const aRegistroIva = (r: RegistroIva): RegistroIva => ({
  ...num(r, NUM_IVA),
  lineas: (r.lineas ?? []).map((l) => ({ base: Number(l.base), iva_pct: Number(l.iva_pct), cuota: Number(l.cuota), recargo_pct: Number(l.recargo_pct), recargo: Number(l.recargo) })),
});

export async function leerAsiento(id: string): Promise<AsientoCompleto | null> {
  const [a, ap, iva] = await Promise.all([
    sb.from("conta_asientos").select("*").eq("id", id).maybeSingle(),
    sb.from("conta_apuntes").select("*").eq("asiento_id", id).order("orden"),
    sb.from("conta_iva").select("*").eq("asiento_id", id).order("creado_en").limit(1),
  ]);
  if (a.error) throw new Error(mensajeErrorConta(a.error));
  if (!a.data) return null;
  lanzar(ap.error);
  lanzar(iva.error);
  const apuntes = (ap.data ?? []).map((x) => num(x as ApunteConta, ["debe", "haber"]));
  const cuentas = await leerCuentas(apuntes.map((x) => x.cuenta));
  return {
    ...num(a.data as AsientoConta, ["importe"]), apuntes, iva: iva.data?.[0] ? aRegistroIva(iva.data[0] as RegistroIva) : null,
    cuentas: Object.fromEntries(cuentas.map((c) => [c.codigo, c.descripcion])),
  };
}

export function useAsiento(id: string | null) {
  return useQuery({ queryKey: [...CLAVE_CONTA, "asiento", id], enabled: !!id, queryFn: () => leerAsiento(id!) });
}

export function useGuardarAsiento() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async ({ id, asiento }: { id: string | null; asiento: AsientoEntrada }): Promise<string> => {
      const { data, error } = await sb.rpc("conta_guardar_asiento", { p_id: id, p: asiento });
      lanzar(error);
      return data as string;
    },
    onSuccess: refrescar,
  });
}

export function useBorrarAsiento() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.rpc("conta_borrar_asiento", { p_id: id });
      lanzar(error);
    },
    onSuccess: refrescar,
  });
}

export function usePuntear() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ apuntes, valor }: { apuntes: string[]; valor: boolean }) => {
      const { error } = await sb.rpc("conta_puntear", { p_apuntes: apuntes, p_valor: valor });
      lanzar(error);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...CLAVE_CONTA, "mayor"] });
      qc.invalidateQueries({ queryKey: [...CLAVE_CONTA, "informes", "extracto"] });
    },
  });
}

// ─── Mayor y sumas y saldos ─────────────────────────────────────────────────
export interface FiltroMayor { cuenta: string; ejercicio: number | null; desde: string; hasta: string }

export function useMayor(f: FiltroMayor) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "mayor", f],
    enabled: !!f.cuenta && !!f.ejercicio,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Mayor> => {
      const { data, error } = await sb.rpc("conta_mayor", { p_cuenta: f.cuenta, p_ejercicio: f.ejercicio, p_desde: f.desde || null, p_hasta: f.hasta || null });
      lanzar(error);
      const m = (data ?? {}) as Partial<Mayor>;
      return {
        saldo_anterior: Number(m.saldo_anterior ?? 0),
        apuntes: (m.apuntes ?? []).map((a) => ({ ...a, debe: Number(a.debe), haber: Number(a.haber), numero: Number(a.numero), orden: Number(a.orden) })),
      };
    },
  });
}

export interface FiltroBalance { ejercicio: number | null; desde: string; hasta: string; digitos: number | null }

export function useBalance(f: FiltroBalance) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "balance", f],
    enabled: !!f.ejercicio,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<FilaBalance[]> => {
      const { data, error } = await sb.rpc("conta_sumas_y_saldos", { p_ejercicio: f.ejercicio, p_desde: f.desde || null, p_hasta: f.hasta || null, p_digitos: f.digitos });
      lanzar(error);
      return ((data ?? []) as FilaBalance[]).map((x) => num(x, ["debe", "haber", "saldo"]));
    },
  });
}

// ─── Libros de IVA ──────────────────────────────────────────────────────────
export interface FiltroIva { libro: LibroIva; ejercicio: number | null; desde: string; hasta: string }

/** Todos los registros del periodo (un trimestre son unos cientos): los totales del libro se suman en pantalla. */
export function useLibroIva(f: FiltroIva) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "iva", f],
    enabled: !!f.ejercicio,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<RegistroIva[]> => {
      const filas: RegistroIva[] = [];
      for (let desde = 0; desde < 20000; desde += 1000) {
        let q = sb.from("conta_iva").select("*").eq("libro", f.libro).eq("ejercicio", f.ejercicio);
        if (f.desde) q = q.gte("fecha", f.desde);
        if (f.hasta) q = q.lte("fecha", f.hasta);
        const { data, error } = await q.order("fecha").order("numero").range(desde, desde + 999);
        if (error) {
          if (sinMigracion(error)) return [];
          throw new Error(error.message);
        }
        filas.push(...((data ?? []) as RegistroIva[]).map(aRegistroIva));
        if ((data ?? []).length < 1000) break;
      }
      return filas;
    },
  });
}

// ─── Enlace con FactuGlass ──────────────────────────────────────────────────
export function useTraspasarVentas() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (p: { desde: string; hasta: string; facturas: boolean; cobros: boolean; importadas: boolean }): Promise<ResultadoTraspaso> => {
      const { data, error } = await sb.rpc("conta_traspasar_ventas", { p_desde: p.desde, p_hasta: p.hasta, p_facturas: p.facturas, p_cobros: p.cobros, p_importadas: p.importadas });
      lanzar(error);
      const r = (data ?? {}) as Partial<ResultadoTraspaso>;
      return { facturas: Number(r.facturas ?? 0), cobros: Number(r.cobros ?? 0), omitidos: r.omitidos ?? [] };
    },
    onSuccess: refrescar,
  });
}

export function useTraspasarFactura() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (documento: string): Promise<string> => {
      const { data, error } = await sb.rpc("conta_traspasar_factura", { p_doc: documento });
      lanzar(error);
      return data as string;
    },
    onSuccess: refrescar,
  });
}

export interface Traspasado { documento_id: string; asiento_id: string; ejercicio: number; numero: number; cobros_pendientes: number }

/** Qué facturas de FactuGlass (de las dadas) tienen ya su asiento. Sin ContaGlass aplicado, ninguna. */
export function useTraspasados(documentos: string[]) {
  const ids = [...documentos].sort();
  return useQuery({
    // Bajo la clave de los documentos de FactuGlass: al apuntar o quitar un cobro se vuelve a preguntar cuántos faltan por pasar.
    queryKey: [...CLAVE_VENTAS, "documentos", "traspasados", ids],
    enabled: ids.length > 0,
    staleTime: 30_000,
    queryFn: async (): Promise<Record<string, Traspasado>> => {
      const { data, error } = await sb.rpc("conta_traspasados", { p_documentos: ids });
      if (error) return {};
      return Object.fromEntries(((data ?? []) as Traspasado[]).map((t) => [t.documento_id, t]));
    },
  });
}

// ─── «Traer facturas»: lista de pendientes, cuentas propuestas por la IA y contabilizar ─
export const MAX_FACTURAS_IA = 40;

/** Facturas sin asiento de unas fechas (recibidas de proveedor o emitidas de FactuGlass) con sus cuentas propuestas. */
export function useFacturasPendientes(f: { tipo: TipoPendiente; desde: string; hasta: string; importadas: boolean; activo: boolean }) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "pendientes", f.tipo, f.desde, f.hasta, f.importadas],
    enabled: f.activo && !!f.desde && !!f.hasta && f.desde <= f.hasta,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<FacturaPendiente[]> => {
      const { data, error } = await sb.rpc("conta_facturas_pendientes", { p_desde: f.desde, p_hasta: f.hasta, p_tipo: f.tipo, p_importadas: f.importadas });
      if (error) {
        if (sinMigracion(error)) throw new Error("Falta preparar la base de datos para «Traer facturas» (migración 20261216201000_conta_traer_facturas).");
        throw new Error(mensajeErrorConta(error));
      }
      return ((data ?? []) as FacturaPendiente[]).map((x) => num(x, ["base", "iva", "retencion", "total"]));
    },
  });
}

/** Pide a la IA (Edge Function conta-cuentas-ia) las cuentas de unas facturas, en tandas de 40. Devuelve cuántas propuso. */
export function useProponerCuentasIA() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { tipo: "recibida" | "emitida"; ids: string[] }): Promise<number> => {
      let propuestas = 0;
      for (let i = 0; i < p.ids.length; i += MAX_FACTURAS_IA) {
        const { data, error } = await supabase.functions.invoke("conta-cuentas-ia", { body: { tipo: p.tipo, ids: p.ids.slice(i, i + MAX_FACTURAS_IA) } });
        if (error) {
          let mensaje = error.message;
          try {
            const cuerpo = await (error as { context?: Response }).context?.json();
            if (cuerpo?.error) mensaje = cuerpo.error;
          } catch { /* sin cuerpo */ }
          throw new Error(/Failed to send|not found|404/i.test(mensaje) ? "La función de IA de ContaGlass aún no está publicada." : mensaje);
        }
        if (data?.ok === false) throw new Error(data.error ?? "La IA no ha podido proponer cuentas.");
        propuestas += Array.isArray(data?.propuestas) ? data.propuestas.length : 0;
      }
      return propuestas;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_CONTA, "pendientes"] }),
  });
}

export function useContabilizarFacturas() {
  const refrescar = useRefrescarConta();
  return useMutation({
    mutationFn: async (lista: FacturaAContabilizar[]): Promise<ResultadoContabilizar> => {
      const { data, error } = await sb.rpc("conta_contabilizar_facturas", { p_lista: lista });
      lanzar(error);
      const r = (data ?? {}) as Partial<ResultadoContabilizar>;
      return { facturas: Number(r.facturas ?? 0), omitidos: r.omitidos ?? [] };
    },
    onSuccess: refrescar,
  });
}

// ─── Importación de ContaSOL ────────────────────────────────────────────────
export async function importarLoteContasol(carga: Record<string, unknown>): Promise<Partial<ResultadoContasol>> {
  const { data, error, status } = await sb.rpc("conta_importar_contasol", { p: carga });
  // Con el código del error: el envío por tandas repite solo lo que se corta por tiempo o por la conexión.
  if (error) throw errorDeEnvio({ ...error, status }, mensajeErrorImportacion(error, mensajeErrorConta(error)));
  return (data ?? {}) as Partial<ResultadoContasol>;
}
