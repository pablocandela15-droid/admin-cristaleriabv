import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  CONFIG_POR_DEFECTO, type Cliente, type ConfigProyectos, type FacturaBuscada, type FacturaProyecto, type HoraProyecto,
  type LineaProyecto, type PresupuestoProveedor, type Proyecto,
} from "@/lib/proyectos/tipos";

// ---------------------------------------------------------------------------
// Proyectos (migración 20261201100000_proyectos): lecturas y cambios directos con la RLS de la sección «proyectos»
// («Ver» consulta; «Editar» cambia). Las facturas se leen con funciones propias (proyecto_facturas_detalle,
// proyectos_buscar_facturas), que no piden además el permiso de Facturas.
// Sin tipos generados: las tablas son nuevas y la página tiene que decir «falta la migración» en vez de romper.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

export const CLAVE_PROYECTOS = ["proyectos"] as const;

function sinMigracion(e: { code?: string; message?: string } | null): boolean {
  if (!e) return false;
  if (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202") return true;
  return /proyect|clientes/.test(e.message ?? "") && /does not exist|could not find|schema cache/i.test(e.message ?? "");
}

/** Mensaje legible de un error de la base. */
export function mensajeError(e: { message?: string; code?: string } | null): string {
  const m = e?.message ?? "Error desconocido";
  if (e?.code === "42501" || /row-level security|permission denied/i.test(m)) return "No tienes permiso para cambiar Proyectos (hace falta «Editar»).";
  if (/proyecto_lineas_iva_cero_motivo/.test(m)) return "Una parte con IVA 0 % necesita el motivo (inversión del sujeto pasivo).";
  if (/clientes.*foreign key|proyectos_cliente_id_fkey/i.test(m)) return "Este cliente tiene proyectos: no se puede borrar. Desactívalo.";
  if (/duplicate key|unique/i.test(m)) return "Ya estaba apuntado.";
  if (/check/i.test(m)) return "Hay un valor no válido. Revisa los datos.";
  return m;
}

const lanzar = (error: { message?: string; code?: string } | null) => {
  if (error) throw new Error(mensajeError(error));
};

const num = <T extends object>(fila: T, campos: (keyof T)[]): T => {
  const r = { ...fila } as Record<string, unknown>;
  for (const c of campos) if (r[c as string] != null) r[c as string] = Number(r[c as string]);
  return r as T;
};

// ─── Ajustes ────────────────────────────────────────────────────────────────
export function useConfigProyectos() {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "config"],
    queryFn: async (): Promise<ConfigProyectos | null> => {
      const { data, error } = await sb.from("proyectos_config").select("*").eq("id", 1).maybeSingle();
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      if (!data) return CONFIG_POR_DEFECTO;
      return num(data as ConfigProyectos, ["euros_cada_10km", "multiplicador_minimo", "material_general_pct", "validez_dias"]);
    },
  });
}

export function useGuardarConfigProyectos() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (cambios: Partial<ConfigProyectos>) => {
      const { error } = await sb.from("proyectos_config").update(cambios).eq("id", 1);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "config"] }),
  });
}

// ─── Clientes ───────────────────────────────────────────────────────────────
export function useClientes() {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "clientes"],
    queryFn: async (): Promise<Cliente[]> => {
      // Solo los de Proyectos: los miles de clientes que Ventas importa de Factusol llevan en_proyectos = false
      // (migración 20261210100000_ventas). Si esa migración aún no está aplicada (42703), todos, como antes.
      let { data, error } = await sb.from("clientes").select("*").eq("en_proyectos", true).order("nombre");
      if (error?.code === "42703") ({ data, error } = await sb.from("clientes").select("*").order("nombre"));
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return (data ?? []) as Cliente[];
    },
  });
}

export function useGuardarCliente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: Partial<Cliente> & { nombre: string }): Promise<Cliente> => {
      const { id, creado_en: _c, ...datos } = c;
      void _c;
      const r = id ? await sb.from("clientes").update(datos).eq("id", id).select().single() : await sb.from("clientes").insert(datos).select().single();
      lanzar(r.error);
      return r.data as Cliente;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "clientes"] }),
  });
}

export function useBorrarCliente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("clientes").delete().eq("id", id);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "clientes"] }),
  });
}

// ─── Proyectos ──────────────────────────────────────────────────────────────
const NUM_PROYECTO: (keyof Proyecto)[] = ["distancia_km", "visita_cobrada", "visita_iva_pct", "viajes_reales", "validez_dias"];

export function useListaProyectos() {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "lista"],
    queryFn: async (): Promise<Proyecto[]> => {
      const { data, error } = await sb.from("proyectos").select("*").order("actualizado_en", { ascending: false });
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return (data ?? []).map((p) => num(p as Proyecto, NUM_PROYECTO));
    },
  });
}

/** Totales de todas las líneas (para las tarjetas del tablero), agrupados por proyecto. */
export function useLineasTodas() {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "lineas-todas"],
    queryFn: async (): Promise<LineaProyecto[]> => {
      const { data, error } = await sb.from("proyecto_lineas").select("*");
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return (data ?? []).map((l) => num(l as LineaProyecto, NUM_LINEA));
    },
  });
}

export function useGuardarProyecto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: Partial<Proyecto> & { id?: string }): Promise<Proyecto> => {
      const { id, numero: _n, creado_en: _c, actualizado_en: _a, estado_en: _e, ...datos } = p;
      void _n; void _c; void _a; void _e;
      const r = id ? await sb.from("proyectos").update(datos).eq("id", id).select().single() : await sb.from("proyectos").insert(datos).select().single();
      lanzar(r.error);
      return num(r.data as Proyecto, NUM_PROYECTO);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_PROYECTOS }),
  });
}

export function useBorrarProyecto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("proyectos").delete().eq("id", id);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_PROYECTOS }),
  });
}

// ─── Presupuesto al cliente (líneas) ────────────────────────────────────────
const NUM_LINEA: (keyof LineaProyecto)[] = ["orden", "cantidad", "coste_unitario", "precio_unitario", "descuento_pct", "iva_pct", "proveedor_id"];

export function useLineas(proyectoId: string | null) {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "lineas", proyectoId],
    enabled: !!proyectoId,
    queryFn: async (): Promise<LineaProyecto[]> => {
      const { data, error } = await sb.from("proyecto_lineas").select("*").eq("proyecto_id", proyectoId).order("orden").order("creado_en");
      lanzar(error);
      return (data ?? []).map((l) => num(l as LineaProyecto, NUM_LINEA));
    },
  });
}

export function useGuardarLinea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (l: Partial<LineaProyecto> & { proyecto_id: string }) => {
      const { id, ...datos } = l;
      const r = id ? await sb.from("proyecto_lineas").update(datos).eq("id", id) : await sb.from("proyecto_lineas").insert(datos);
      lanzar(r.error);
    },
    onSuccess: (_d, l) => {
      qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "lineas", l.proyecto_id] });
      qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "lineas-todas"] });
    },
  });
}

export function useBorrarLinea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (l: { id: string; proyecto_id: string }) => {
      const { error } = await sb.from("proyecto_lineas").delete().eq("id", l.id);
      lanzar(error);
    },
    onSuccess: (_d, l) => {
      qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "lineas", l.proyecto_id] });
      qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "lineas-todas"] });
    },
  });
}

// ─── Horas ──────────────────────────────────────────────────────────────────
export function useHoras(proyectoId: string | null) {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "horas", proyectoId],
    enabled: !!proyectoId,
    queryFn: async (): Promise<HoraProyecto[]> => {
      const { data, error } = await sb.from("proyecto_horas").select("*").eq("proyecto_id", proyectoId).order("fecha", { ascending: false });
      lanzar(error);
      return (data ?? []).map((h) => num(h as HoraProyecto, ["horas"]));
    },
  });
}

export function useApuntarHoras() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (h: Omit<HoraProyecto, "id">) => {
      const { error } = await sb.from("proyecto_horas").insert(h);
      lanzar(error);
    },
    onSuccess: (_d, h) => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "horas", h.proyecto_id] }),
  });
}

export function useBorrarHoras() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (h: { id: string; proyecto_id: string }) => {
      const { error } = await sb.from("proyecto_horas").delete().eq("id", h.id);
      lanzar(error);
    },
    onSuccess: (_d, h) => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "horas", h.proyecto_id] }),
  });
}

// ─── Facturas ───────────────────────────────────────────────────────────────
export function useFacturasProyecto(proyectoId: string | null) {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "facturas", proyectoId],
    enabled: !!proyectoId,
    queryFn: async (): Promise<FacturaProyecto[]> => {
      const { data, error } = await sb.rpc("proyecto_facturas_detalle", { p_proyecto: proyectoId });
      lanzar(error);
      return ((data ?? []) as FacturaProyecto[]).map((f) => num(f, ["subtotal", "total", "importe", "importe_proyecto"]));
    },
  });
}

export function useBuscarFacturas(texto: string, soloSinAsignar: boolean, activo: boolean) {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "buscar-facturas", texto, soloSinAsignar],
    enabled: activo,
    queryFn: async (): Promise<FacturaBuscada[]> => {
      const { data, error } = await sb.rpc("proyectos_buscar_facturas", { p_texto: texto || null, p_solo_sin_asignar: soloSinAsignar, p_limite: 40 });
      lanzar(error);
      return ((data ?? []) as FacturaBuscada[]).map((f) => num(f, ["subtotal", "total", "asignada"]));
    },
  });
}

export function useAsignarFactura() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { proyecto_id: string; factura_id: number; importe: number | null }) => {
      const { error } = await sb.from("proyecto_facturas").insert(a);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_PROYECTOS }),
  });
}

export function useQuitarFactura() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (asignacionId: string) => {
      const { error } = await sb.from("proyecto_facturas").delete().eq("id", asignacionId);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVE_PROYECTOS }),
  });
}

export function useMarcarStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (f: { factura_id: number; stock: boolean }) => {
      const r = f.stock
        ? await sb.from("facturas_stock").insert({ factura_id: f.factura_id })
        : await sb.from("facturas_stock").delete().eq("factura_id", f.factura_id);
      lanzar(r.error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "buscar-facturas"] }),
  });
}

// ─── Proveedores (para las líneas de material) ──────────────────────────────
export function useProveedoresProyectos() {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "proveedores"],
    queryFn: async (): Promise<{ id: number; nombre: string }[]> => {
      const { data, error } = await sb.rpc("proyectos_proveedores");
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return ((data ?? []) as { id: number; nombre: string }[]).map((p) => ({ ...p, id: Number(p.id) }));
    },
    staleTime: 5 * 60_000,
  });
}

// ─── Presupuestos de proveedores (migración 20261201120000) ─────────────────
export function usePresupuestosProveedor(proyectoId: string | null) {
  return useQuery({
    queryKey: [...CLAVE_PROYECTOS, "presupuestos-proveedor", proyectoId],
    enabled: !!proyectoId,
    queryFn: async (): Promise<PresupuestoProveedor[] | null> => {
      const { data, error } = await sb.from("proyecto_presupuestos_proveedor").select("*").eq("proyecto_id", proyectoId).order("base");
      if (error) {
        if (sinMigracion(error) || /proyecto_presupuestos_proveedor/.test(error.message ?? "")) return null;
        throw new Error(error.message);
      }
      return (data ?? []).map((x) => {
        const r = num(x as PresupuestoProveedor, ["proveedor_id", "base", "iva_pct", "total"]);
        return { ...r, lineas: Array.isArray(r.lineas) ? r.lineas : [] };
      });
    },
  });
}

export function useGuardarPresupuestoProveedor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (x: Partial<PresupuestoProveedor> & { proyecto_id: string }) => {
      const { id, creado_en: _c, ...datos } = x;
      void _c;
      const r = id ? await sb.from("proyecto_presupuestos_proveedor").update(datos).eq("id", id) : await sb.from("proyecto_presupuestos_proveedor").insert(datos);
      lanzar(r.error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "presupuestos-proveedor"] }),
  });
}

export function useBorrarPresupuestoProveedor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => lanzar((await sb.from("proyecto_presupuestos_proveedor").delete().eq("id", id)).error),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "presupuestos-proveedor"] }),
  });
}

/** Marca un presupuesto como el elegido de su partida (quita la marca a los demás); con elegir=false la quita. */
export function useElegirPresupuestoProveedor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ p, elegir }: { p: PresupuestoProveedor; elegir: boolean }) => {
      lanzar((await sb.from("proyecto_presupuestos_proveedor").update({ elegido: false }).eq("proyecto_id", p.proyecto_id).eq("partida", p.partida).eq("elegido", true)).error);
      if (elegir) lanzar((await sb.from("proyecto_presupuestos_proveedor").update({ elegido: true }).eq("id", p.id)).error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "presupuestos-proveedor"] }),
  });
}

/** Da de alta un proveedor por su nombre (o devuelve el que ya existe con ese nombre). */
export function useCrearProveedor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (nombre: string): Promise<number> => {
      const { data, error } = await sb.rpc("proyectos_crear_proveedor", { p_nombre: nombre });
      lanzar(error);
      return Number(data);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "proveedores"] }),
  });
}
