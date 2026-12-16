import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { CLAVE_CONTA, mensajeErrorConta } from "@/hooks/useContabilidad";
import type { ApunteExtracto, CuentaExtracto, FilaSaldos, MovimientoMes } from "@/lib/contabilidad/informes";

// ---------------------------------------------------------------------------
// ContaGlass › Informes (migración 20261216200000_contaglass_informes): llamadas de solo lectura a las funciones de
// la base. Si falta la migración, el error dice que hay que aplicarla.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

type ErrorBase = { message?: string; code?: string } | null;

function lanzar(error: ErrorBase) {
  if (!error) return;
  if (error.code === "PGRST202" || /could not find the function/i.test(error.message ?? "")) {
    throw new Error("Falta aplicar en la base de datos la SQL de los informes de ContaGlass (20261216200000_contaglass_informes).");
  }
  throw new Error(mensajeErrorConta(error));
}

const n = (v: unknown) => Number(v ?? 0);

/** Tipos de asiento que se pueden dejar fuera de un informe. */
export type TipoExcluible = "apertura" | "regularizacion" | "cierre";

export interface FiltroSaldos {
  ejercicio: number | null; desde: string; hasta: string; cuentaDesde: string; cuentaHasta: string; niveles: number[]; excluir: TipoExcluible[];
}

/** Debe, haber y saldo anterior por cuenta en los niveles pedidos (sumas y saldos, PyG y balance de situación). */
export function useSaldosCuentas(f: FiltroSaldos, activo = true) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "informes", "saldos", f],
    enabled: activo && !!f.ejercicio && f.niveles.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<FilaSaldos[]> => {
      const { data, error } = await sb.rpc("conta_saldos_cuentas", {
        p_ejercicio: f.ejercicio, p_desde: f.desde || null, p_hasta: f.hasta || null, p_cuenta_desde: f.cuentaDesde || null, p_cuenta_hasta: f.cuentaHasta || null,
        p_niveles: f.niveles, p_excluir: f.excluir,
      });
      lanzar(error);
      return ((data ?? []) as FilaSaldos[]).map((x) => ({ ...x, nivel: n(x.nivel), anterior: n(x.anterior), debe: n(x.debe), haber: n(x.haber) }));
    },
  });
}

export interface FiltroMensual { ejercicio: number | null; cuentaDesde: string; cuentaHasta: string; nivel: number | null; excluir: TipoExcluible[] }

export function useSaldosMensuales(f: FiltroMensual) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "informes", "mensual", f],
    enabled: !!f.ejercicio && !!(f.cuentaDesde || f.cuentaHasta),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<MovimientoMes[]> => {
      const { data, error } = await sb.rpc("conta_saldos_mensuales", {
        p_ejercicio: f.ejercicio, p_cuenta_desde: f.cuentaDesde || null, p_cuenta_hasta: f.cuentaHasta || null, p_nivel: f.nivel, p_excluir: f.excluir,
      });
      lanzar(error);
      return ((data ?? []) as MovimientoMes[]).map((x) => ({ ...x, mes: n(x.mes), debe: n(x.debe), haber: n(x.haber) }));
    },
  });
}

export interface ApunteDiario { cuenta: string; descripcion: string | null; concepto: string; documento: string | null; debe: number; haber: number }
export interface AsientoDiario { id: string; diario: number; numero: number; fecha: string; concepto: string; tipo: string; origen: string; apuntes: ApunteDiario[] }
export interface Diario { total: number; debe: number; haber: number; asientos: AsientoDiario[] }
export interface FiltroDiario { ejercicio: number | null; desde: string; hasta: string; numeroDesde: string; numeroHasta: string }

export async function leerDiario(f: FiltroDiario, limite: number, salto: number): Promise<Diario> {
  const { data, error } = await sb.rpc("conta_diario", {
    p_ejercicio: f.ejercicio, p_desde: f.desde || null, p_hasta: f.hasta || null,
    p_numero_desde: f.numeroDesde ? Number(f.numeroDesde) : null, p_numero_hasta: f.numeroHasta ? Number(f.numeroHasta) : null,
    p_limite: limite, p_salto: salto,
  });
  lanzar(error);
  const d = (data ?? {}) as Partial<Diario>;
  return {
    total: n(d.total), debe: n(d.debe), haber: n(d.haber),
    asientos: (d.asientos ?? []).map((a) => ({ ...a, numero: n(a.numero), diario: n(a.diario), apuntes: (a.apuntes ?? []).map((x) => ({ ...x, debe: n(x.debe), haber: n(x.haber) })) })),
  };
}

/** Todo el diario pedido (para el PDF y el CSV), de 2.000 en 2.000 asientos. */
export async function leerDiarioEntero(f: FiltroDiario): Promise<Diario> {
  const primero = await leerDiario(f, 2000, 0);
  const asientos = [...primero.asientos];
  while (asientos.length < primero.total) {
    const mas = await leerDiario(f, 2000, asientos.length);
    if (!mas.asientos.length) break;
    asientos.push(...mas.asientos);
  }
  return { ...primero, asientos };
}

export function useDiarioMovimientos(f: FiltroDiario, pagina: number, porPagina: number) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "informes", "diario", f, pagina, porPagina],
    enabled: !!f.ejercicio,
    placeholderData: keepPreviousData,
    queryFn: () => leerDiario(f, porPagina, pagina * porPagina),
  });
}

export interface Extracto { cuentas: CuentaExtracto[]; apuntes: ApunteExtracto[]; total: number }
export interface FiltroExtracto { ejercicio: number | null; cuentaDesde: string; cuentaHasta: string; desde: string; hasta: string }

export function useExtracto(f: FiltroExtracto) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "informes", "extracto", f],
    enabled: !!f.ejercicio && !!(f.cuentaDesde || f.cuentaHasta),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Extracto> => {
      const { data, error } = await sb.rpc("conta_extracto", {
        p_ejercicio: f.ejercicio, p_cuenta_desde: f.cuentaDesde || null, p_cuenta_hasta: f.cuentaHasta || null, p_desde: f.desde || null, p_hasta: f.hasta || null,
      });
      lanzar(error);
      const e = (data ?? {}) as Partial<Extracto>;
      return {
        total: n(e.total),
        cuentas: (e.cuentas ?? []).map((c) => ({ ...c, anterior: n(c.anterior) })),
        apuntes: (e.apuntes ?? []).map((a) => ({ ...a, numero: n(a.numero), orden: n(a.orden), debe: n(a.debe), haber: n(a.haber) })),
      };
    },
  });
}

export interface AsientoDescuadrado { id: string; diario: number; numero: number; fecha: string; concepto: string; origen: string; debe: number; haber: number; apuntes: number }

export function useAsientosDescuadrados(ejercicio: number | null) {
  return useQuery({
    queryKey: [...CLAVE_CONTA, "informes", "descuadrados", ejercicio],
    enabled: !!ejercicio,
    queryFn: async (): Promise<AsientoDescuadrado[]> => {
      const { data, error } = await sb.rpc("conta_asientos_descuadrados", { p_ejercicio: ejercicio });
      lanzar(error);
      return ((data ?? []) as AsientoDescuadrado[]).map((a) => ({ ...a, numero: n(a.numero), diario: n(a.diario), debe: n(a.debe), haber: n(a.haber), apuntes: n(a.apuntes) }));
    },
  });
}

/** «430» → «431», «439» → «44»: el primer código que ya no empieza por el prefijo (null si no hay). */
export function siguientePrefijo(prefijo: string): string | null {
  const t = prefijo.replace(/9+$/, "");
  if (!t) return null;
  return t.slice(0, -1) + String(Number(t.slice(-1)) + 1);
}

/**
 * La cuenta con apuntes en el ejercicio anterior o siguiente a una dada (para pasar de una a otra en el mayor). Con
 * una cuenta de grupo («430»), la siguiente es la primera que ya no empieza por ella.
 */
export async function cuentaVecina(ejercicio: number, cuenta: string, sentido: 1 | -1, digitos: number): Promise<string | null> {
  let q = sb.from("conta_apuntes").select("cuenta").eq("ejercicio", ejercicio);
  if (sentido < 0) q = q.lt("cuenta", cuenta);
  else if (cuenta.length >= digitos) q = q.gt("cuenta", cuenta);
  else {
    const siguiente = siguientePrefijo(cuenta);
    if (!siguiente) return null;
    q = q.gte("cuenta", siguiente);
  }
  const { data, error } = await q.order("cuenta", { ascending: sentido > 0 }).limit(1);
  if (error) throw new Error(mensajeErrorConta(error));
  return (data?.[0] as { cuenta: string } | undefined)?.cuenta ?? null;
}
