import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  CONFIG_VENTAS_POR_DEFECTO, type Articulo, type ClienteVentas, type CobroVenta, type ConfigVentas, type DocumentoVenta, type Familia, type FormaPago,
  type LineaVenta, type ResumenVentas, type TipoDocumento,
} from "@/lib/ventas/tipos";
import type { EmpresaFactusol, ResultadoImportacion } from "@/lib/ventas/factusol";
import type { PrevistoQuitar, TandaQuitar } from "@/lib/ventas/quitarSeries";
import { errorDeEnvio, mensajeErrorImportacion } from "@/lib/importarPorTandas";
import { CLAVE_PROYECTOS } from "@/hooks/useProyectos";
import { filaDeFactura, tienePendiente, type FacturaConCobros, type FiltroExtracto, type FilaExtracto } from "@/lib/ventas/informes";
import { aplicarFiltrosColumnas, columnasOrden, ORDEN_POR_DEFECTO, type FiltrosColumnas, type Orden } from "@/lib/ventas/filtrosColumnas";

// ---------------------------------------------------------------------------
// Ventas (migración 20261210100000_ventas): artículos, clientes con sus datos fiscales, presupuestos, albaranes,
// facturas y cobros, con la RLS de la sección «ventas» («Ver» consulta; «Editar» cambia). Los documentos se guardan
// con funciones de la base (ventas_guardar_documento, ventas_emitir_factura, ventas_convertir, ventas_rectificar):
// el número, los totales y el bloqueo de lo emitido los pone ella.
// Sin tipos generados: las tablas son nuevas y la página tiene que decir «falta la migración» en vez de romper.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

export const CLAVE_VENTAS = ["ventas"] as const;
export const POR_PAGINA = 50;

type ErrorBase = { message?: string; code?: string } | null;

function sinMigracion(e: ErrorBase): boolean {
  if (!e) return false;
  if (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202") return true;
  return /ventas_/.test(e.message ?? "") && /does not exist|could not find|schema cache/i.test(e.message ?? "");
}

/** Mensaje legible de un error de la base. Los de Ventas llegan como «ventas_clave: frase para el usuario». */
export function mensajeErrorVentas(e: ErrorBase): string {
  const m = e?.message ?? "Error desconocido";
  const propio = m.match(/ventas_[a-z_]+: (.+)$/s);
  if (propio) return propio[1].charAt(0).toUpperCase() + propio[1].slice(1) + (/[.!?]$/.test(propio[1]) ? "" : ".");
  if (e?.code === "42501" || /row-level security|permission denied|ventas_sin_permiso/i.test(m)) return "No tienes permiso para cambiar Ventas (hace falta «Editar»).";
  if (/ventas_articulos_codigo_key/.test(m)) return "Ya hay un artículo con ese código.";
  if (/clientes_codigo_uidx/.test(m)) return "Ya hay un cliente con ese código.";
  if (/ventas_formas_pago_codigo_key/.test(m)) return "Ya hay una forma de pago con ese código.";
  if (/ventas_familias_codigo_key/.test(m)) return "Ya hay una familia con ese código.";
  if (/ventas_config_series_distintas/.test(m)) return "La serie de las rectificativas tiene que ser distinta de la de las facturas.";
  if (/ventas_documentos_cliente_id_fkey|ventas_documentos.*foreign key/i.test(m)) return "Tiene documentos de venta: no se puede borrar. Desactívalo.";
  if (/foreign key/i.test(m)) return "Está en uso: no se puede borrar.";
  if (/duplicate key|unique/i.test(m)) return "Ya existe.";
  if (/check/i.test(m)) return "Hay un valor no válido. Revisa los datos.";
  return m;
}

const lanzar = (error: ErrorBase) => {
  if (error) throw new Error(mensajeErrorVentas(error));
};

const num = <T extends object>(fila: T, campos: (keyof T)[]): T => {
  const r = { ...fila } as Record<string, unknown>;
  for (const c of campos) if (r[c as string] != null) r[c as string] = Number(r[c as string]);
  return r as T;
};

/** Texto de búsqueda sin los caracteres que rompen un filtro `or=(…)` de PostgREST. */
export const limpiarBusqueda = (t: string): string => t.replace(/[,()%*\\"':]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

// ─── Ajustes ────────────────────────────────────────────────────────────────
const NUM_CONFIG: (keyof ConfigVentas)[] = ["iva_general", "iva_reducido", "iva_superreducido", "recargo_general", "recargo_reducido", "recargo_superreducido", "validez_presupuesto_dias"];

/** null = falta aplicar la migración. */
export function useConfigVentas() {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "config"],
    queryFn: async (): Promise<ConfigVentas | null> => {
      const { data, error } = await sb.from("ventas_config").select("*").eq("id", 1).maybeSingle();
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      if (!data) return CONFIG_VENTAS_POR_DEFECTO;
      return num(data as ConfigVentas, NUM_CONFIG);
    },
    staleTime: 60_000,
  });
}

export function useGuardarConfigVentas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (cambios: Partial<ConfigVentas>) => {
      const { error } = await sb.from("ventas_config").update(cambios).eq("id", 1);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "config"] }),
  });
}

export function useResumenVentas() {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "resumen"],
    queryFn: async (): Promise<ResumenVentas | null> => {
      const { data, error } = await sb.rpc("ventas_resumen");
      if (error) {
        if (sinMigracion(error)) return null;
        throw new Error(error.message);
      }
      const r = (data ?? {}) as Partial<ResumenVentas>;
      return {
        presupuestos_pendientes: Number(r.presupuestos_pendientes ?? 0), albaranes_pendientes: Number(r.albaranes_pendientes ?? 0),
        facturas_borrador: Number(r.facturas_borrador ?? 0), pendiente_cobro: Number(r.pendiente_cobro ?? 0),
        facturas_pendientes_cobro: Number(r.facturas_pendientes_cobro ?? 0), ejercicios: (r.ejercicios ?? []).map(Number),
      };
    },
  });
}

// ─── Formas de pago y familias ──────────────────────────────────────────────
export function useFormasPago() {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "formas_pago"],
    queryFn: async (): Promise<FormaPago[]> => {
      const { data, error } = await sb.from("ventas_formas_pago").select("*").order("descripcion");
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return (data ?? []) as FormaPago[];
    },
    staleTime: 60_000,
  });
}

export function useGuardarFormaPago() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (f: Partial<FormaPago> & { codigo: string; descripcion: string }) => {
      const { id, origen: _o, ...datos } = f;
      void _o;
      const r = id ? await sb.from("ventas_formas_pago").update(datos).eq("id", id) : await sb.from("ventas_formas_pago").insert(datos);
      lanzar(r.error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "formas_pago"] }),
  });
}

export function useBorrarFormaPago() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("ventas_formas_pago").delete().eq("id", id);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "formas_pago"] }),
  });
}

export function useFamilias() {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "familias"],
    queryFn: async (): Promise<Familia[]> => {
      const { data, error } = await sb.from("ventas_familias").select("*").order("descripcion");
      if (error) {
        if (sinMigracion(error)) return [];
        throw new Error(error.message);
      }
      return (data ?? []) as Familia[];
    },
    staleTime: 60_000,
  });
}

export function useGuardarFamilia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (f: { id?: string; codigo: string; descripcion: string; cuenta_ventas?: string | null }): Promise<Familia> => {
      const { id, ...datos } = f;
      const r = id ? await sb.from("ventas_familias").update(datos).eq("id", id).select().single() : await sb.from("ventas_familias").insert(datos).select().single();
      lanzar(r.error);
      return r.data as Familia;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "familias"] }),
  });
}

// ─── Artículos ──────────────────────────────────────────────────────────────
const NUM_ARTICULO: (keyof Articulo)[] = ["coste", "precio", "stock"];

export interface FiltroArticulos { busqueda: string; familia: string; inactivos: boolean; pagina: number }

async function consultarArticulos(f: FiltroArticulos, porPagina = POR_PAGINA): Promise<{ filas: Articulo[]; total: number }> {
  let q = sb.from("ventas_articulos").select("*", { count: "exact" });
  const t = limpiarBusqueda(f.busqueda);
  if (t) q = q.or(`codigo.ilike.%${t}%,descripcion.ilike.%${t}%,referencia_proveedor.ilike.%${t}%,codigo_barras.ilike.%${t}%`);
  if (f.familia === "sin") q = q.is("familia_id", null);
  else if (f.familia) q = q.eq("familia_id", f.familia);
  if (!f.inactivos) q = q.eq("activo", true);
  const { data, error, count } = await q.order("descripcion").order("codigo").range(f.pagina * porPagina, f.pagina * porPagina + porPagina - 1);
  if (error) {
    if (sinMigracion(error)) return { filas: [], total: 0 };
    throw new Error(error.message);
  }
  return { filas: (data ?? []).map((a) => num(a as Articulo, NUM_ARTICULO)), total: count ?? 0 };
}

export function useArticulos(f: FiltroArticulos) {
  return useQuery({ queryKey: [...CLAVE_VENTAS, "articulos", f], queryFn: () => consultarArticulos(f), placeholderData: keepPreviousData });
}

/** Para el buscador del editor de documentos: los 12 primeros que coinciden. */
export const buscarArticulos = async (texto: string): Promise<Articulo[]> =>
  (await consultarArticulos({ busqueda: texto, familia: "", inactivos: false, pagina: 0 }, 12)).filas;

export function useGuardarArticulo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: Partial<Articulo> & { codigo: string; descripcion: string }) => {
      const { id, origen: _o, ...datos } = a;
      void _o;
      const r = id ? await sb.from("ventas_articulos").update(datos).eq("id", id) : await sb.from("ventas_articulos").insert(datos);
      lanzar(r.error);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "articulos"] });
      qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "siguiente-codigo"] });
    },
  });
}

export function useBorrarArticulo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("ventas_articulos").delete().eq("id", id);
      lanzar(error);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "articulos"] }),
  });
}

// ─── Clientes ───────────────────────────────────────────────────────────────
const NUM_CLIENTE: (keyof ClienteVentas)[] = ["retencion_pct", "descuento_pct"];

export interface FiltroClientes { busqueda: string; inactivos: boolean; pagina: number }

async function consultarClientes(f: FiltroClientes, porPagina = POR_PAGINA): Promise<{ filas: ClienteVentas[]; total: number }> {
  let q = sb.from("clientes").select("*", { count: "exact" });
  const t = limpiarBusqueda(f.busqueda);
  if (t) {
    const partes = [`nombre.ilike.%${t}%`, `nombre_comercial.ilike.%${t}%`, `nif.ilike.%${t}%`, `telefono.ilike.%${t}%`, `poblacion.ilike.%${t}%`];
    if (/^\d{1,9}$/.test(t)) partes.push(`codigo.eq.${t}`);
    q = q.or(partes.join(","));
  }
  if (!f.inactivos) q = q.eq("activo", true);
  const { data, error, count } = await q.order("nombre").order("id").range(f.pagina * porPagina, f.pagina * porPagina + porPagina - 1);
  if (error) {
    if (sinMigracion(error) || error.code === "42703") return { filas: [], total: 0 };
    throw new Error(error.message);
  }
  return { filas: (data ?? []).map((c) => num(c as ClienteVentas, NUM_CLIENTE)), total: count ?? 0 };
}

export function useClientesVentas(f: FiltroClientes) {
  return useQuery({ queryKey: [...CLAVE_VENTAS, "clientes", f], queryFn: () => consultarClientes(f), placeholderData: keepPreviousData });
}

export const buscarClientes = async (texto: string): Promise<ClienteVentas[]> =>
  (await consultarClientes({ busqueda: texto, inactivos: false, pagina: 0 }, 12)).filas;

export async function leerCliente(id: string): Promise<ClienteVentas | null> {
  const { data, error } = await sb.from("clientes").select("*").eq("id", id).maybeSingle();
  lanzar(error);
  return data ? num(data as ClienteVentas, NUM_CLIENTE) : null;
}

export function useGuardarClienteVentas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: Partial<ClienteVentas> & { nombre: string }): Promise<ClienteVentas> => {
      // El código solo va si se pone (al crearlo o en uno que no lo tenía); el de Factusol no se toca desde aquí.
      const { id, creado_en: _c, importado_de: _i, ...datos } = c;
      void _c; void _i;
      const r = id ? await sb.from("clientes").update(datos).eq("id", id).select().single() : await sb.from("clientes").insert(datos).select().single();
      lanzar(r.error);
      return num(r.data as ClienteVentas, NUM_CLIENTE);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "clientes"] });
      qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "siguiente-codigo"] });
      qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "clientes"] });
    },
  });
}

// ─── Códigos automáticos ────────────────────────────────────────────────────
export type QueCodigo = "cliente" | "articulo";

/**
 * Siguiente código libre para dar de alta un cliente (serie 9XXXX: 90001…99999) o un artículo (mayor código solo de números + 1),
 * con la función de la migración 20261215160000. Sin ella, el de cliente se calcula aquí y el de artículo no hay.
 */
export async function siguienteCodigo(que: QueCodigo): Promise<string | null> {
  const { data, error } = await sb.rpc("ventas_siguiente_codigo", { p_que: que });
  if (!error) return data == null ? null : String(data);
  if (!sinMigracion(error)) throw new Error(mensajeErrorVentas(error));
  if (que === "articulo") return null;
  // Clientes: serie 9XXXX (90001…99999), como la función de la migración 20261215180000.
  const r = await sb.from("clientes").select("codigo").gte("codigo", 90000).lte("codigo", 99999).order("codigo", { ascending: false }).limit(1);
  lanzar(r.error);
  const siguiente = Number((r.data?.[0] as { codigo?: number } | undefined)?.codigo ?? 90000) + 1;
  if (siguiente > 99999) throw new Error("Ya están usados todos los códigos 9XXXX: pon el código a mano.");
  return String(siguiente);
}

export function useSiguienteCodigo(que: QueCodigo, activo = true) {
  return useQuery({ queryKey: [...CLAVE_VENTAS, "siguiente-codigo", que], queryFn: () => siguienteCodigo(que), enabled: activo, staleTime: 0 });
}

// ─── Documentos ─────────────────────────────────────────────────────────────
const NUM_DOCUMENTO: (keyof DocumentoVenta)[] = ["descuento_pct", "pronto_pago_pct", "retencion_pct", "neto", "base_imponible", "cuota_iva", "cuota_recargo",
  "retencion_importe", "total", "cobrado"];
const NUM_LINEA: (keyof LineaVenta)[] = ["cantidad", "alto", "ancho", "precio", "dto1", "dto2", "dto3", "iva_pct", "coste", "importe"];

const normalizarDocumento = (d: unknown): DocumentoVenta => {
  const doc = num(d as DocumentoVenta, NUM_DOCUMENTO);
  return {
    ...doc,
    desglose: (doc.desglose ?? []).map((g) => ({ iva_pct: Number(g.iva_pct), neto: Number(g.neto), descuento: Number(g.descuento), pronto_pago: Number(g.pronto_pago),
      base: Number(g.base), cuota: Number(g.cuota), recargo_pct: Number(g.recargo_pct), recargo: Number(g.recargo) })),
    vencimientos: (doc.vencimientos ?? []).map((v) => ({ fecha: String(v.fecha), importe: Number(v.importe) })),
  };
};

export interface FiltroDocumentos {
  tipo: TipoDocumento; ejercicio: number | null; busqueda: string; estado: string; pagina: number;
  /** Filtros de los títulos de la tabla (número, fecha, cliente y total). */
  columnas?: FiltrosColumnas;
  /** Orden elegido en un título; sin él, lo más reciente arriba. */
  orden?: Orden;
}

/** El código de la ficha del cliente, por la clave ajena cliente_id (los documentos solo guardan su nombre y NIF). */
const EMBEBER_CODIGO_CLIENTE = "cliente:clientes!cliente_id(codigo)";

/** Columnas de la lista (sin desglose ni textos largos). */
const COLUMNAS_LISTA = "id,tipo,serie,ejercicio,numero,fecha,estado,cliente_id,cliente_nombre,cliente_nif,total,base_imponible,cobrado,estado_cobro,origen,referencia,rectifica_id,"
  + EMBEBER_CODIGO_CLIENTE;
export type DocumentoLista = Pick<DocumentoVenta, "id" | "tipo" | "serie" | "ejercicio" | "numero" | "fecha" | "estado" | "cliente_id" | "cliente_nombre" | "cliente_nif"
  | "total" | "base_imponible" | "cobrado" | "estado_cobro" | "origen" | "referencia" | "rectifica_id"> & {
  /** Código de la ficha del cliente (no se copia al documento: si cambia en la ficha, cambia aquí). */
  cliente_codigo?: string | null;
};

/** Pasa el código de la ficha del cliente («cliente: { codigo }») a «cliente_codigo», como texto. */
const conCodigoCliente = <T extends object>(x: T): Omit<T, "cliente"> & { cliente_codigo: string | null } => {
  const { cliente, ...resto } = x as T & { cliente?: { codigo?: string | number | null } | null };
  const c = cliente?.codigo;
  return { ...(resto as Omit<T, "cliente">), cliente_codigo: c == null || c === "" ? null : String(c) };
};
const filaLista = (x: unknown): DocumentoLista => num(conCodigoCliente(x as object) as unknown as DocumentoLista, ["total", "base_imponible", "cobrado"]);

/** Los filtros de la lista (año, estado, buscador y títulos) sobre una consulta de ventas_documentos. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function filtrarDocumentos(q: any, f: Omit<FiltroDocumentos, "pagina" | "orden">) {
  q = q.eq("tipo", f.tipo);
  if (f.ejercicio) q = q.eq("ejercicio", f.ejercicio);
  if (f.estado === "sin_cobrar") q = q.in("estado_cobro", ["pendiente", "parcial"]).neq("estado", "borrador").neq("estado", "anulada");
  else if (f.estado) q = q.eq("estado", f.estado);
  const t = limpiarBusqueda(f.busqueda);
  if (t) {
    const partes = [`cliente_nombre.ilike.%${t}%`, `cliente_nif.ilike.%${t}%`, `referencia.ilike.%${t}%`];
    if (/^\d{1,9}$/.test(t)) partes.push(`numero.eq.${t}`);
    q = q.or(partes.join(","));
  }
  if (f.columnas) q = aplicarFiltrosColumnas(q, f.columnas);
  return q;
}

export function useDocumentos(f: FiltroDocumentos) {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "documentos", f],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<{ filas: DocumentoLista[]; total: number }> => {
      let q = filtrarDocumentos(sb.from("ventas_documentos").select(COLUMNAS_LISTA, { count: "exact" }), f);
      for (const o of columnasOrden(f.orden ?? ORDEN_POR_DEFECTO)) q = q.order(o.columna, { ascending: o.asc, ...(o.nullsFirst != null ? { nullsFirst: o.nullsFirst } : {}) });
      const { data, error, count } = await q
        .range(f.pagina * POR_PAGINA, f.pagina * POR_PAGINA + POR_PAGINA - 1);
      if (error) {
        if (sinMigracion(error)) return { filas: [], total: 0 };
        throw new Error(error.message);
      }
      return { filas: ((data ?? []) as unknown[]).map(filaLista), total: count ?? 0 };
    },
  });
}

/** Totales de todo lo que cumple los filtros (no solo de la página): como el pie de las listas de Factusol. */
export interface TotalesLista { documentos: number; total: number; base_imponible: number; anulados: number }
const TANDA_TOTALES = 1000;

export function useTotalesDocumentos(f: Omit<FiltroDocumentos, "pagina" | "orden">) {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "documentos-totales", f],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<TotalesLista> => {
      const r: TotalesLista = { documentos: 0, total: 0, base_imponible: 0, anulados: 0 };
      // Solo dos importes y el estado por fila, en tandas de 1.000 (el máximo que devuelve la API por consulta).
      for (let desde = 0; ; desde += TANDA_TOTALES) {
        const { data, error } = await filtrarDocumentos(sb.from("ventas_documentos").select("estado,total,base_imponible"), f)
          .order("id").range(desde, desde + TANDA_TOTALES - 1);
        if (error) {
          if (sinMigracion(error)) return r;
          throw new Error(error.message);
        }
        const filas = (data ?? []) as { estado: string; total: number | string; base_imponible: number | string }[];
        r.documentos += filas.length;
        for (const x of filas) {
          if (x.estado === "anulada") { r.anulados += 1; continue; }
          r.total += Number(x.total);
          r.base_imponible += Number(x.base_imponible);
        }
        if (filas.length < TANDA_TOTALES) break;
      }
      r.total = Math.round(r.total * 100) / 100;
      r.base_imponible = Math.round(r.base_imponible * 100) / 100;
      return r;
    },
  });
}

export interface DocumentoCompleto {
  documento: DocumentoVenta;
  lineas: LineaVenta[];
  cobros: CobroVenta[];
  /** De qué documentos sale este y cuáles salieron de él. */
  origenes: DocumentoLista[];
  destinos: DocumentoLista[];
  /** Rectificativas de esta factura. */
  rectificativas: DocumentoLista[];
  /** La factura que rectifica (si es una rectificativa). */
  rectificada: DocumentoLista | null;
  /** Código de la ficha del cliente (para el PDF), si tiene. */
  clienteCodigo: string | null;
}

export async function leerDocumento(id: string): Promise<DocumentoCompleto | null> {
  const [d, l, c, ro, rd, rect] = await Promise.all([
    sb.from("ventas_documentos").select(`*,${EMBEBER_CODIGO_CLIENTE}`).eq("id", id).maybeSingle(),
    sb.from("ventas_lineas").select("*").eq("documento_id", id).order("posicion").order("id"),
    sb.from("ventas_cobros").select("*").eq("documento_id", id).order("fecha").order("creado_en"),
    sb.from("ventas_relaciones").select("origen_id").eq("destino_id", id),
    sb.from("ventas_relaciones").select("destino_id").eq("origen_id", id),
    sb.from("ventas_documentos").select(COLUMNAS_LISTA).eq("rectifica_id", id).order("creado_en"),
  ]);
  for (const r of [d, l, c, ro, rd, rect]) if (r.error) throw new Error(r.error.message);
  if (!d.data) return null;
  const { cliente_codigo: clienteCodigo, ...sinCodigo } = conCodigoCliente(d.data as object);
  const documento = normalizarDocumento(sinCodigo);
  const ids = [...(ro.data ?? []).map((r) => r.origen_id as string), ...(rd.data ?? []).map((r) => r.destino_id as string), ...(documento.rectifica_id ? [documento.rectifica_id] : [])];
  let otros: DocumentoLista[] = [];
  if (ids.length) {
    const r = await sb.from("ventas_documentos").select(COLUMNAS_LISTA).in("id", ids);
    if (r.error) throw new Error(r.error.message);
    otros = (r.data ?? []).map(filaLista);
  }
  const por = (lista: string[]) => otros.filter((o) => lista.includes(o.id));
  return {
    documento,
    lineas: (l.data ?? []).map((x) => num(x as LineaVenta, NUM_LINEA)),
    cobros: (c.data ?? []).map((x) => num(x as CobroVenta, ["importe"])),
    origenes: por((ro.data ?? []).map((r) => r.origen_id as string)),
    destinos: por((rd.data ?? []).map((r) => r.destino_id as string)),
    rectificativas: (rect.data ?? []).map(filaLista),
    rectificada: documento.rectifica_id ? otros.find((o) => o.id === documento.rectifica_id) ?? null : null,
    clienteCodigo,
  };
}

export function useDocumento(id: string | null) {
  return useQuery({ queryKey: [...CLAVE_VENTAS, "documento", id], queryFn: () => leerDocumento(id!), enabled: !!id });
}

/** Lo que cambia al tocar un documento: su ficha, las listas y el resumen. */
function refrescarDocumentos(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "documentos"] });
  qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "documento"] });
  qc.invalidateQueries({ queryKey: [...CLAVE_VENTAS, "resumen"] });
}

export type LineaGuardar = Pick<LineaVenta, "articulo_id" | "codigo" | "descripcion" | "cantidad" | "alto" | "ancho" | "precio" | "dto1" | "dto2" | "dto3" | "iva_pct" | "coste">;
export type DocumentoGuardar = Pick<DocumentoVenta, "tipo" | "fecha" | "cliente_id" | "cliente_nombre" | "cliente_nif" | "cliente_direccion" | "cliente_cp" | "cliente_poblacion"
  | "cliente_provincia" | "cliente_pais" | "cliente_telefono" | "cliente_email" | "regimen_iva" | "recargo_equivalencia" | "descuento_pct" | "pronto_pago_pct" | "retencion_pct"
  | "forma_pago_id" | "vencimientos" | "referencia" | "observaciones" | "notas_privadas" | "validez_dias" | "motivo_rectificacion" | "proyecto_id">
  & { serie?: string; estado?: string; lineas: LineaGuardar[] };

export function useGuardarDocumento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, documento }: { id: string | null; documento: DocumentoGuardar }): Promise<string> => {
      const { data, error } = await sb.rpc("ventas_guardar_documento", { p_id: id, p: documento });
      lanzar(error);
      return data as string;
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

export function useBorrarDocumento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("ventas_documentos").delete().eq("id", id);
      lanzar(error);
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

/** Cambios sueltos que admite cualquier documento: estado (presupuestos), notas privadas y proyecto. */
export function useCambiarDocumento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, cambios }: { id: string; cambios: Partial<Pick<DocumentoVenta, "estado" | "notas_privadas" | "proyecto_id">> }) => {
      const { error } = await sb.from("ventas_documentos").update(cambios).eq("id", id);
      lanzar(error);
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

export function useEmitirFactura() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, fecha }: { id: string; fecha: string }): Promise<DocumentoVenta> => {
      const { data, error } = await sb.rpc("ventas_emitir_factura", { p_id: id, p_fecha: fecha });
      lanzar(error);
      return normalizarDocumento(data);
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

export function useConvertir() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ origenes, tipo }: { origenes: string[]; tipo: "albaran" | "factura" }): Promise<string> => {
      const { data, error } = await sb.rpc("ventas_convertir", { p_origenes: origenes, p_tipo: tipo });
      lanzar(error);
      return data as string;
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

export function useRectificar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, motivo }: { id: string; motivo: string }): Promise<string> => {
      const { data, error } = await sb.rpc("ventas_rectificar", { p_id: id, p_motivo: motivo });
      lanzar(error);
      return data as string;
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

// ─── Cobros ─────────────────────────────────────────────────────────────────
export function useGuardarCobro() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: Pick<CobroVenta, "documento_id" | "fecha" | "importe" | "concepto" | "forma_pago_id">) => {
      const { error } = await sb.from("ventas_cobros").insert(c);
      lanzar(error);
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

export function useBorrarCobro() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await sb.from("ventas_cobros").delete().eq("id", id);
      lanzar(error);
    },
    onSuccess: () => refrescarDocumentos(qc),
  });
}

// ─── Importar de Factusol ───────────────────────────────────────────────────
export async function importarLoteFactusol(carga: Record<string, unknown>): Promise<Partial<ResultadoImportacion>> {
  const { data, error, status } = await sb.rpc("ventas_importar_factusol", { p: carga });
  // Con el código del error: el envío por tandas repite solo lo que se corta por tiempo o por la conexión.
  if (error) throw errorDeEnvio({ ...error, status }, mensajeErrorImportacion(error, mensajeErrorVentas(error)));
  return (data ?? {}) as Partial<ResultadoImportacion>;
}

// ─── Series importadas de Factusol (migración 20261211300000_ventas_series_factusol) ──
export interface SerieFactusol { serie: string; presupuestos: number; albaranes: number; facturas: number; lineas: number; cobros: number }
export interface SeriesFactusol { series: SerieFactusol[]; excluidas: string[]; puede_quitar: boolean }
const SIN_SERIES: SeriesFactusol = { series: [], excluidas: [], puede_quitar: false };

/** Las series de Factusol que hay en el panel y las que la importación ya no trae. Sin la migración: nada. */
export async function leerSeriesFactusol(): Promise<SeriesFactusol> {
  const { data, error } = await sb.rpc("ventas_series_factusol");
  if (error) {
    if (sinMigracion(error)) return SIN_SERIES;
    throw new Error(mensajeErrorVentas(error));
  }
  const r = (data ?? {}) as Partial<SeriesFactusol>;
  return { series: r.series ?? [], excluidas: r.excluidas ?? [], puede_quitar: r.puede_quitar === true };
}

export function useSeriesFactusol() {
  return useQuery({ queryKey: [...CLAVE_VENTAS, "series_factusol"], queryFn: leerSeriesFactusol });
}

export async function previstoSeriesFactusol(series: string[]): Promise<PrevistoQuitar> {
  const { data, error } = await sb.rpc("ventas_series_previsto", { p_series: series });
  lanzar(error);
  return data as PrevistoQuitar;
}

/** Borra una tanda de documentos de esas series. Se llama hasta que `quedan` es 0. */
export async function quitarTandaSeriesFactusol(series: string[], limite: number): Promise<TandaQuitar> {
  const { data, error, status } = await sb.rpc("ventas_quitar_series_factusol", { p_series: series, p_limite: limite });
  if (error) throw errorDeEnvio({ ...error, status }, mensajeErrorImportacion(error, mensajeErrorVentas(error)));
  return data as TandaQuitar;
}

export async function readmitirSeriesFactusol(series: string[]): Promise<void> {
  const { error } = await sb.rpc("ventas_readmitir_series_factusol", { p_series: series });
  lanzar(error);
}

export async function importarEmpresaFactusol(empresa: EmpresaFactusol): Promise<void> {
  const { error } = await sb.rpc("ventas_importar_config_factusol", { p: empresa });
  lanzar(error);
}

/** Tras importar: todo lo de Ventas (y los clientes de Proyectos) se vuelve a leer. */
export function useRefrescarVentas() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: CLAVE_VENTAS });
    qc.invalidateQueries({ queryKey: [...CLAVE_PROYECTOS, "clientes"] });
  };
}

// ─── Informes ───────────────────────────────────────────────────────────────
/** Columnas del extracto: la factura, el código de su cliente y las fechas de sus cobros (para el último). */
const COLUMNAS_EXTRACTO = "id,serie,ejercicio,numero,fecha,origen,cliente_id,cliente_nombre,total,cobrado,cliente:clientes(codigo),cobros:ventas_cobros(fecha)";

/**
 * Extracto de cobros: las facturas emitidas (sin borradores ni anuladas) entre dos fechas, de un cliente o de todos,
 * con lo cobrado y lo pendiente. Se lee en tandas de 1.000 (el máximo que devuelve la API por consulta).
 */
export async function leerExtracto(f: FiltroExtracto): Promise<FilaExtracto[]> {
  const filas: FilaExtracto[] = [];
  for (let desde = 0; ; desde += TANDA_TOTALES) {
    let q = sb.from("ventas_documentos").select(COLUMNAS_EXTRACTO).eq("tipo", "factura").eq("estado", "emitida")
      .gte("fecha", f.desde).lte("fecha", f.hasta);
    if (f.cliente_id) q = q.eq("cliente_id", f.cliente_id);
    if (f.soloPendientes) q = q.neq("estado_cobro", "cobrada");
    const { data, error } = await q.order("fecha").order("id").range(desde, desde + TANDA_TOTALES - 1);
    if (error) {
      if (sinMigracion(error)) return [];
      throw new Error(mensajeErrorVentas(error));
    }
    const tanda = (data ?? []) as unknown as FacturaConCobros[];
    for (const d of tanda) {
      const fila = filaDeFactura(d);
      if (!f.soloPendientes || tienePendiente(fila)) filas.push(fila);
    }
    if (tanda.length < TANDA_TOTALES) break;
  }
  return filas;
}

export function useExtracto(f: FiltroExtracto | null) {
  return useQuery({
    queryKey: [...CLAVE_VENTAS, "extracto", f],
    queryFn: () => leerExtracto(f!),
    enabled: !!f,
    placeholderData: keepPreviousData,
  });
}
