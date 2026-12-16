// ============================================================================
//  propuestas.ts · Cuentas contables propuestas por la IA (sin Deno)
// ----------------------------------------------------------------------------
//  Lo usa index.ts (desplegado) y los tests (vitest). Recibe el cliente de
//  Supabase (service role) y la llamada al modelo por parámetro.
//
//  Flujo (una tanda de hasta MAX_FACTURAS):
//    1. Las facturas pedidas que siguen sin asiento: las recibidas (módulo
//       Facturas) con su proveedor y sus líneas, o las emitidas (FactuGlass)
//       con su cliente y sus líneas.
//    2. El plan de cuentas que sirve: grupos 6 y 2 (gastos e inmovilizado)
//       para las recibidas, grupo 7 para las emitidas, con las auxiliares que
//       ya existen (las de ContaSOL incluidas) para que la IA elija una de
//       ellas antes que inventar.
//    3. UNA llamada con Structured Outputs: por factura, la cuenta, si el
//       tercero es proveedor (400) o acreedor (410) y el motivo en una frase.
//    4. Se valida (facturas pedidas, cuentas del grupo que toca y que existen
//       en el plan o cuyo grupo de 3 dígitos existe) y se guarda en
//       conta_propuestas_cuentas. Lo que no pase la validación se descarta: la
//       lista sigue con la cuenta de Ajustes.
// ============================================================================

export const FUNCION = "conta-cuentas-ia";
export const MODELO_POR_DEFECTO = "gpt-5.4-mini";
export const MAX_FACTURAS = 40;
const MAX_CUENTAS_PLAN = 400;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = any;

export type TipoFactura = "recibida" | "emitida";

export interface FacturaIA {
  id: string;
  fecha: string;
  numero: string;
  tercero: string;
  nif: string | null;
  base: number;
  iva: number;
  total: number;
  retencion: number;
  lineas: string[];
  notas: string | null;
}

export interface CuentaPlan {
  codigo: string;
  descripcion: string;
}

export interface Propuesta {
  id: string;
  cuenta: string;
  raiz_tercero: string | null;
  motivo: string;
}

export interface ConfigCompras {
  raiz_proveedores: string;
  raiz_acreedores: string;
}

export const ESQUEMA_PROPUESTAS = {
  name: "cuentas_contables",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["propuestas"],
    properties: {
      propuestas: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "cuenta", "tercero", "motivo"],
          properties: {
            id: { type: "string", description: "El id EXACTO de la factura" },
            cuenta: { type: "string", description: "Código de la cuenta (solo dígitos)" },
            tercero: { type: "string", enum: ["proveedor", "acreedor", "ninguno"], description: "Facturas recibidas: proveedor o acreedor. Emitidas: ninguno" },
            motivo: { type: "string", description: "Por qué esa cuenta, en una frase corta" },
          },
        },
      },
    },
  },
} as const;

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
};
const texto = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function construirMensajes(
  tipo: TipoFactura,
  facturas: FacturaIA[],
  plan: CuentaPlan[],
  cfg: ConfigCompras,
  negocio = "una cristalería de Crevillent (Alicante): vidrio plano, mamparas, espejos, ventanas, aluminio y cerramientos, con venta e instalación",
): { role: "system" | "user"; content: string }[] {
  const comun =
    `Eres el contable de ${negocio}. Llevas su contabilidad con el Plan General Contable de PYMES español (PGC 2008) ` +
    "y contabilizas sus facturas como lo haría un programa de contabilidad moderno: eliges para cada factura la cuenta " +
    "que le toca según lo que se ha comprado o vendido.\n" +
    "Reglas:\n" +
    "- Si en el plan de la empresa ya hay una subcuenta (8 dígitos o más) que encaje, usa ESA subcuenta. Si no, usa la " +
    "cuenta de 3 dígitos del PGC (se creará la subcuenta). No inventes cuentas que no estén en el plan.\n" +
    "- La cuenta va solo con dígitos, sin puntos.\n" +
    "- motivo: una frase corta en español para el usuario (qué es la factura y por qué esa cuenta).\n";
  const especifico = tipo === "recibida"
    ? "Son facturas RECIBIDAS de proveedores. La cuenta es la de gasto (grupo 6) o, si es un bien que dura más de un año " +
      "(maquinaria, herramientas caras, vehículos, equipos informáticos, mobiliario), la de inmovilizado (grupo 2).\n" +
      "Orientación: 600 compras de mercaderías (vidrio, perfiles, herrajes y material que se revende o se instala en " +
      "las obras), 602 otros aprovisionamientos (consumibles: siliconas, tornillería, embalaje), 607 trabajos hechos " +
      "por otras empresas (instaladores subcontratados), 621 alquileres, 622 reparaciones y conservación, 623 servicios " +
      "profesionales (gestoría, abogados, asesoría), 624 transportes y portes, 625 seguros, 626 servicios bancarios, " +
      "627 publicidad, 628 suministros (luz, agua, gas, teléfono, internet, combustible), 629 otros servicios, 631 " +
      "tributos, 213 maquinaria, 214 utillaje, 216 mobiliario, 217 equipos informáticos, 218 elementos de transporte.\n" +
      `tercero: «proveedor» (cuenta ${cfg.raiz_proveedores}) si vende mercaderías o aprovisionamientos (grupo 60); ` +
      `«acreedor» (cuenta ${cfg.raiz_acreedores}) si presta servicios o vende inmovilizado (resto).\n`
    : "Son facturas EMITIDAS a clientes. La cuenta es la de ingresos (grupo 7): 700 venta de mercaderías (vidrio, " +
      "espejos, mamparas, ventanas suministradas), 705 prestación de servicios (instalación, mano de obra, reparaciones, " +
      "medición), 759 ingresos por servicios diversos. Si la factura mezcla suministro e instalación, la cuenta de lo " +
      "que pese más. tercero: «ninguno».\n";
  const listaPlan = plan.length ? plan.map((c) => `${c.codigo} ${c.descripcion}`).join("\n") : "(sin cuentas)";
  const usuario =
    `Plan de cuentas de la empresa (código descripción):\n${listaPlan}\n\n` +
    "Facturas (id, fecha, número, tercero, NIF, base, IVA, retención, total, líneas, notas del proveedor):\n" +
    facturas.map((f) => JSON.stringify({
      id: f.id, fecha: f.fecha, numero: f.numero, tercero: f.tercero, nif: f.nif, base: f.base, iva: f.iva, retencion: f.retencion,
      total: f.total, lineas: f.lineas, ...(f.notas ? { notas: f.notas } : {}),
    })).join("\n") +
    "\n\nDevuelve una propuesta por cada factura, con su id exacto.";
  return [
    { role: "system", content: comun + especifico },
    { role: "user", content: usuario },
  ];
}

/** Se queda con las propuestas válidas: facturas pedidas, cuenta del grupo que toca y que existe (ella o su grupo de 3). */
export function validarPropuestas(tipo: TipoFactura, respuesta: unknown, ids: string[], plan: CuentaPlan[], cfg: ConfigCompras): Propuesta[] {
  const pedidas = new Set(ids);
  const codigos = new Set(plan.map((c) => c.codigo));
  const grupos = tipo === "recibida" ? ["6", "2"] : ["7"];
  const lista = (respuesta as { propuestas?: unknown })?.propuestas;
  if (!Array.isArray(lista)) return [];
  const vistas = new Set<string>();
  const salida: Propuesta[] = [];
  for (const p of lista as Array<Record<string, unknown>>) {
    const id = String(p?.id ?? "").trim();
    const cuenta = String(p?.cuenta ?? "").replace(/[\s.]/g, "");
    if (!pedidas.has(id) || vistas.has(id)) continue;
    if (!/^[0-9]{3,12}$/.test(cuenta) || !grupos.includes(cuenta[0])) continue;
    if (!codigos.has(cuenta) && !codigos.has(cuenta.slice(0, 3))) continue;
    vistas.add(id);
    const raiz = tipo === "recibida"
      ? p?.tercero === "acreedor" ? cfg.raiz_acreedores : p?.tercero === "proveedor" ? cfg.raiz_proveedores : null
      : null;
    salida.push({ id, cuenta, raiz_tercero: raiz, motivo: texto(p?.motivo, 300) || "Propuesta de la IA." });
  }
  return salida;
}

export interface DepsProponer {
  supabase: Supa;
  modelo: string;
  llamarModelo: (mensajes: { role: "system" | "user"; content: string }[], esquema: typeof ESQUEMA_PROPUESTAS) => Promise<unknown>;
}

const lanzar = (error: { message?: string } | null, que: string) => {
  if (error) throw new Error(`No se pudo leer ${que}: ${error.message ?? "error"}`);
};

/** Las facturas pedidas que siguen sin asiento, con lo que la IA necesita ver. */
export async function leerFacturas(supabase: Supa, tipo: TipoFactura, ids: string[]): Promise<FacturaIA[]> {
  if (tipo === "recibida") {
    const numeros = ids.map((i) => Number(i)).filter((i) => Number.isSafeInteger(i) && i > 0);
    if (!numeros.length) return [];
    const [f, hechas, lineas] = await Promise.all([
      supabase.from("facturas").select("id, fecha, numero_documento, proveedor, cif, subtotal, iva, total, retencion_irpf, proveedor_id").in("id", numeros),
      supabase.from("conta_asientos").select("factura_id").in("factura_id", numeros),
      supabase.from("productos_factura").select("factura_id, nombre, orden").in("factura_id", numeros).order("orden", { ascending: true, nullsFirst: false }).limit(2000),
    ]);
    lanzar(f.error, "las facturas");
    lanzar(hechas.error, "los asientos");
    const ya = new Set(((hechas.data ?? []) as Array<{ factura_id: number }>).map((h) => h.factura_id));
    const filas = ((f.data ?? []) as Array<Record<string, unknown>>).filter((x) => !ya.has(x.id as number));
    const provIds = [...new Set(filas.map((x) => x.proveedor_id).filter((x) => x != null))];
    const prov = provIds.length ? await supabase.from("proveedores").select("id, categoria, notas_ia").in("id", provIds) : { data: [], error: null };
    lanzar(prov.error, "los proveedores");
    const notas = new Map(((prov.data ?? []) as Array<{ id: number; categoria: string | null; notas_ia: string | null }>)
      .map((p) => [p.id, [p.categoria, p.notas_ia].filter(Boolean).join(". ") || null]));
    const porFactura = new Map<number, string[]>();
    for (const l of (lineas.data ?? []) as Array<{ factura_id: number; nombre: string }>) {
      const v = porFactura.get(l.factura_id) ?? [];
      if (v.length < 8) v.push(texto(l.nombre, 100));
      porFactura.set(l.factura_id, v);
    }
    return filas.map((x) => {
      const total = n(x.total);
      const iva = n(x.iva);
      const ret = Math.abs(n(x.retencion_irpf)) * Math.sign(total);
      return {
        id: String(x.id), fecha: String(x.fecha), numero: texto(x.numero_documento, 60), tercero: texto(x.proveedor, 120), nif: (x.cif as string) ?? null,
        base: x.subtotal != null ? n(x.subtotal) : n(total - iva + ret), iva, total, retencion: ret,
        lineas: porFactura.get(x.id as number) ?? [], notas: x.proveedor_id != null ? texto(notas.get(x.proveedor_id as number), 300) || null : null,
      };
    });
  }
  const uuids = ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i));
  if (!uuids.length) return [];
  const [d, hechas, lineas] = await Promise.all([
    supabase.from("ventas_documentos").select("id, fecha, serie, numero, ejercicio, cliente_nombre, cliente_nif, base_imponible, cuota_iva, cuota_recargo, retencion_importe, total, tipo, estado")
      .in("id", uuids),
    supabase.from("conta_asientos").select("ventas_documento_id").in("ventas_documento_id", uuids),
    supabase.from("ventas_lineas").select("documento_id, descripcion, posicion").in("documento_id", uuids).order("posicion").limit(2000),
  ]);
  lanzar(d.error, "las facturas");
  lanzar(hechas.error, "los asientos");
  const ya = new Set(((hechas.data ?? []) as Array<{ ventas_documento_id: string }>).map((h) => h.ventas_documento_id));
  const porDoc = new Map<string, string[]>();
  for (const l of (lineas.data ?? []) as Array<{ documento_id: string; descripcion: string }>) {
    const v = porDoc.get(l.documento_id) ?? [];
    if (v.length < 8 && l.descripcion?.trim()) v.push(texto(l.descripcion, 100));
    porDoc.set(l.documento_id, v);
  }
  return ((d.data ?? []) as Array<Record<string, unknown>>)
    .filter((x) => x.tipo === "factura" && x.estado === "emitida" && !ya.has(x.id as string))
    .map((x) => ({
      id: String(x.id), fecha: String(x.fecha), numero: `${x.serie}-${x.ejercicio}-${x.numero}`, tercero: texto(x.cliente_nombre, 120), nif: (x.cliente_nif as string) ?? null,
      base: n(x.base_imponible), iva: n(n(x.cuota_iva) + n(x.cuota_recargo)), total: n(x.total), retencion: n(x.retencion_importe),
      lineas: porDoc.get(x.id as string) ?? [], notas: null,
    }));
}

/** Plan de cuentas que puede usar la IA: grupos de 3 dígitos y auxiliares de los grupos que tocan. */
export async function leerPlan(supabase: Supa, tipo: TipoFactura): Promise<CuentaPlan[]> {
  const filtro = tipo === "recibida" ? "codigo.like.6%,codigo.like.2%" : "codigo.like.7%";
  const { data, error } = await supabase.from("conta_cuentas").select("codigo, descripcion").or(filtro).order("codigo").limit(3000);
  lanzar(error, "el plan de cuentas");
  const todas = ((data ?? []) as CuentaPlan[]).map((c) => ({ codigo: c.codigo, descripcion: texto(c.descripcion, 80) }));
  // Grupos de 3 dígitos siempre; auxiliares hasta llenar el tope (las de menos dígitos, los subgrupos, no aportan).
  const grupos = todas.filter((c) => c.codigo.length === 3);
  const auxiliares = todas.filter((c) => c.codigo.length > 4).slice(0, Math.max(0, MAX_CUENTAS_PLAN - grupos.length));
  return [...grupos, ...auxiliares].sort((a, b) => a.codigo.localeCompare(b.codigo));
}

/** Una tanda: lee, pregunta a la IA, valida y guarda. Devuelve lo guardado. */
export async function proponerCuentas(deps: DepsProponer, tipo: TipoFactura, ids: string[]): Promise<{ pedidas: number; propuestas: Propuesta[] }> {
  const unicos = [...new Set(ids.map((i) => String(i).trim()).filter(Boolean))].slice(0, MAX_FACTURAS);
  const facturas = await leerFacturas(deps.supabase, tipo, unicos);
  if (!facturas.length) return { pedidas: 0, propuestas: [] };
  const [plan, cfgRes] = await Promise.all([
    leerPlan(deps.supabase, tipo),
    deps.supabase.from("conta_config").select("raiz_proveedores, raiz_acreedores").eq("id", 1).maybeSingle(),
  ]);
  lanzar(cfgRes.error, "los ajustes");
  const cfg: ConfigCompras = { raiz_proveedores: cfgRes.data?.raiz_proveedores ?? "400", raiz_acreedores: cfgRes.data?.raiz_acreedores ?? "410" };
  const respuesta = await deps.llamarModelo(construirMensajes(tipo, facturas, plan, cfg), ESQUEMA_PROPUESTAS);
  const propuestas = validarPropuestas(tipo, respuesta, facturas.map((f) => f.id), plan, cfg);
  if (propuestas.length) {
    const { error } = await deps.supabase.from("conta_propuestas_cuentas").upsert(
      propuestas.map((p) => ({ tipo, documento: p.id, cuenta: p.cuenta, raiz_tercero: p.raiz_tercero, motivo: p.motivo, modelo: deps.modelo.slice(0, 80), creado_en: new Date().toISOString() })),
      { onConflict: "tipo,documento" },
    );
    if (error) throw new Error(`No se pudieron guardar las propuestas: ${error.message}`);
  }
  return { pedidas: facturas.length, propuestas };
}
