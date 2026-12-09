/**
 * Facturas › Compras: UN buscador, selector Documentos · Productos ·
 * Proveedores con contador por modo, periodo, chips por modo, lista a todo el
 * ancho, ficha a pantalla completa con «Volver a la lista», proveedores en
 * acordeón y saltos entre fichas (producto → documento → producto).
 *
 * Con un doble de Supabase propio que sirve las RPC de la base
 * (`documentos_lista`, `documento_compras`, `buscar_documentos_compras`…; las
 * líneas de un producto por `producto_id`) y 3 proveedores, 4 facturas y
 * 3 productos sacados de la misma compra de espejo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";

const base = vi.hoisted(() => {
  type Filtro = { metodo: string; args: unknown[] };
  const rpcs: Record<string, (a: Record<string, unknown>) => unknown> = {};
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown> = {}) =>
    rpcs[fn] ? { data: rpcs[fn](args), error: null } : { data: null, error: { code: "PGRST202", message: `no function ${fn}` } },
  );
  let tablas: (tabla: string, f: Filtro[]) => unknown = () => [];
  const from = (tabla: string) => {
    const filtros: Filtro[] = [];
    const cadena: Record<string, unknown> = new Proxy(
      {},
      {
        get(_o, prop: string) {
          if (prop === "then") {
            const res = { data: tablas(tabla, filtros), error: null };
            return (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(res).then(ok, ko);
          }
          if (prop === "single" || prop === "maybeSingle") {
            return async () => {
              const d = tablas(tabla, filtros);
              return { data: Array.isArray(d) ? (d[0] ?? null) : d, error: null };
            };
          }
          return (...args: unknown[]) => {
            filtros.push({ metodo: prop, args });
            return cadena;
          };
        },
      },
    );
    return cadena;
  };
  return {
    supabase: { rpc, from, functions: { invoke: vi.fn() }, storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) } },
    rpc,
    rpcs,
    /** Permiso de edición de Facturas. */
    permiso: { editar: true },
    fijarTablas(f: typeof tablas) {
      tablas = f;
    },
    get tablas() {
      return tablas;
    },
  };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: base.supabase }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/useUserRole", () => ({
  useCanAccessSection: (_s: string, tipo?: string) => ({ canAccess: tipo === "edit" ? base.permiso.editar : true, loading: false }),
}));

import { TabCompras } from "../compras/TabCompras";

// ─── Datos ───────────────────────────────────────────────────────────────────
const linea = (id: number, nombre: string, productoId: number | null, canonico: string | null) => ({
  id, nombre, precio_unitario: "30.00", cantidad: "3.000", unidad: "m2", total: "90.00", producto_id: productoId,
  productos_catalogo: canonico ? { nombre: canonico, categoria_id: 4 } : null,
});
const documento = (id: number, numero: string, proveedor: string, fecha: string, extra: Record<string, unknown> = {}) => ({
  id, numero_documento: numero, proveedor, proveedor_normalizado: null, cif: null, fecha,
  subtotal: "90.00", iva: "9.00", total: "99.00", total_origen: "leido", observaciones: null, archivo_path: null,
  alertas_validacion: [], procesado_en: null, created_at: null, verificada: false, productos_factura: [], ...extra,
});

const DOCS = [
  documento(1, "F-100", "VIDRIOS MARTA, S.L.", "2026-09-01", {
    productos_factura: [linea(101, "ESPEJO PINCHO 3KG", 10, "Espejo de pincho")],
  }),
  // Sin verificar: un documento verificado ya no enseña avisos en la lista.
  documento(2, "F-101", "ALUMINIOS ELDA, S.L.", "2026-09-05", {
    verificada: false,
    alertas_validacion: [{ codigo: "iva_incoherente", severidad: "alta", mensaje: "El IVA no cuadra" }],
    productos_factura: [linea(102, "Perfil aluminio plata", 12, "Perfil aluminio plata")],
  }),
  documento(3, "F-102", "Vidrios Marta", "2026-10-01", {
    productos_factura: [linea(103, "Espejo del cantábrico", 11, "Espejo del Cantábrico")],
  }),
  documento(5, "F-103", "VIDRIOS MARTA, S.L.", "2026-08-30", {
    productos_factura: [linea(104, "Espejo", 10, "Espejo de pincho")],
  }),
];

const CATEGORIAS = [
  { id: 4, clave: "herrajes", nombre: "Herrajes", descripcion: null, padre_id: null, orden: 1, activa: true },
  { id: 5, clave: "vidrio", nombre: "Vidrio", descripcion: null, padre_id: null, orden: 2, activa: true },
];

const resumen = (id: number, nombre: string, cat: number, gasto: string, proveedores: string[]) => ({
  producto_id: id, nombre, categoria_id: cat, origen: "manual", unidad_habitual: "m2", compras: 2, documentos: 2,
  cantidades: { m2: "6.000" }, gasto, lineas_sin_importe: 0, ultimo_precio: "30.00", ultima_fecha: "2026-10-01", proveedores,
});
const RESUMEN = [
  resumen(10, "Espejo de pincho", 4, "180.00", ["VIDRIOS MARTA, S.L."]),
  resumen(11, "Espejo del Cantábrico", 4, "90.00", ["Vidrios Marta"]),
  resumen(12, "Perfil aluminio plata", 5, "60.00", ["ALUMINIOS ELDA, S.L."]),
];

const prov = (id: number, nombre: string, extra: Record<string, unknown> = {}) => ({
  id, nombre, nombre_comercial: null, cif: null, activo: true, origen: "carga_inicial", documentos: 2, total: "198.00",
  ultima_fecha: "2026-10-01", variantes: [nombre], alias: [], cifs_extra: [], ...extra,
});
const PROVEEDORES = [
  prov(1, "Vidrios Marta S.L.", { variantes: ["VIDRIOS MARTA, S.L.", "Vidrios Marta"], documentos: 3 }),
  prov(2, "Aluminios Elda", { variantes: ["ALUMINIOS ELDA, S.L."] }),
  prov(3, "Herrajes del Norte", { documentos: 0, total: "0", variantes: ["Herrajes del Norte"] }),
];

// ─── La base: lista ligera, ficha y búsqueda en el servidor ──────────────────
// Las mismas 4 compras, servidas como lo hace la base: `documentos_lista()` (cabeceras
// compactas, sin líneas), `documento_compras(id)` y `buscar_documentos_compras(texto)`.
const PROVEEDOR_DE: Record<string, number> = { "VIDRIOS MARTA, S.L.": 1, "Vidrios Marta": 1, "ALUMINIOS ELDA, S.L.": 2 };
const sinTildes = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
type Doc = (typeof DOCS)[number];
const lineasDe = (d: Doc) => (d.productos_factura ?? []) as ReturnType<typeof linea>[];
const filaLista = (d: Doc) => [
  d.id, d.numero_documento, d.proveedor, PROVEEDOR_DE[d.proveedor] ?? null, d.cif, d.fecha, d.subtotal, d.total, d.total_origen,
  d.archivo_path, d.verificada, null, lineasDe(d).length,
  d.alertas_validacion.length ? (d.alertas_validacion as { codigo: string; severidad: string }[]).map((a) => [a.codigo, a.severidad]) : null,
  null,
  false,
  null,
];
const listaServidor = () => ({
  v: 1,
  proveedores: { 1: "Vidrios Marta S.L.", 2: "Aluminios Elda" },
  docs: [...DOCS].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id).map(filaLista),
});
const fichaServidor = ({ p_id }: Record<string, unknown>) => {
  const d = DOCS.find((x) => x.id === p_id);
  if (!d) return null;
  return {
    ...d,
    productos: lineasDe(d).map((l) => ({
      ...l,
      producto_canonico: l.productos_catalogo?.nombre ?? null,
      categoria: l.productos_catalogo ? { nombre: "Herrajes", ruta: "Herrajes" } : null,
      media_referencia: l.id === 101 ? 10 : null, // la espejo de F-100 (30 €) cuesta el triple que otras veces
    })),
  };
};
const buscarServidor = ({ p_texto }: Record<string, unknown>) => {
  const palabras = sinTildes(String(p_texto)).split(" ").filter(Boolean);
  return DOCS.filter((d) => {
    const pajar = sinTildes(
      [d.numero_documento, d.proveedor, d.cif, d.observaciones, ...lineasDe(d).flatMap((l) => [l.nombre, l.productos_catalogo?.nombre])]
        .filter(Boolean)
        .join(" "),
    );
    return palabras.every((w) => pajar.includes(w));
  }).map((d) => d.id);
};

function prepararBase() {
  for (const k of Object.keys(base.rpcs)) delete base.rpcs[k];
  base.rpc.mockClear();
  base.rpcs.productos_resumen = () => RESUMEN;
  base.rpcs.productos_gasto_por_categoria = () => [];
  base.rpcs.proveedores_listado = () => PROVEEDORES;
  base.rpcs.documentos_lista = listaServidor;
  base.rpcs.documento_compras = fichaServidor;
  base.rpcs.buscar_documentos_compras = buscarServidor;
  base.rpcs.productos_con_subida = () => [{ producto_id: 10, nombre: "Espejo de pincho", unidad: "m2", variacion_pct: 25 }];
  base.rpcs.ficha_proveedor = () => ({
    proveedor: "Vidrios Marta S.L.", docs: 3, primera: "2026-08-30", ultima: "2026-10-01", intervalo_medio_dias: 9, gasto: "600.5",
    top_productos: [{ producto: "Espejo de pincho", unidad: "m2", ultimo_precio: 30, ultima_fecha: "2026-10-01" }],
  });
  base.fijarTablas((tabla, f) => {
    const eq = (col: string) => f.find((x) => x.metodo === "eq" && x.args[0] === col)?.args[1];
    if (tabla === "categorias_producto") return CATEGORIAS;
    if (tabla === "configuracion_facturas") return [{ umbral_subida_precio_pct: 10, avisos_subida_precio: true }];
    if (tabla === "productos_factura" && eq("producto_id") === 10) {
      return [
        { id: 101, nombre: "ESPEJO PINCHO 3KG", cantidad: "3.000", unidad: "m2", precio_unitario: "30.00", total: "90.00", producto_id: 10, factura_id: 1,
          facturas: { fecha: "2026-09-01", proveedor: "VIDRIOS MARTA, S.L.", numero_documento: "F-100", proveedor_id: 1 } },
        { id: 104, nombre: "Espejo", cantidad: "3.000", unidad: "m2", precio_unitario: "28.00", total: "84.00", producto_id: 10, factura_id: 5,
          facturas: { fecha: "2026-08-30", proveedor: "VIDRIOS MARTA, S.L.", numero_documento: "F-103", proveedor_id: 1 } },
      ];
    }
    return [];
  });
}

/** El router de la prueba: URL actual y `navigate` (para el «Atrás» del navegador). */
const sonda: { nav: NavigateFunction | null; qc: QueryClient | null } = { nav: null, qc: null };
function Sonda() {
  const loc = useLocation();
  sonda.nav = useNavigate();
  return <output data-testid="url">{loc.search}</output>;
}
const urlActual = () => screen.getByTestId("url").textContent ?? "";
const atrasNavegador = () => act(() => sonda.nav?.(-1));

function montar(
  modoPedido?: {
    modo: "documentos" | "productos" | "proveedores";
    clave: string;
    doc?: number;
    mes?: string;
    prov?: number;
  },
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  sonda.qc = qc;
  render(
    <MemoryRouter initialEntries={["/super-admin/facturas?tab=compras"]}>
      <Sonda />
      <QueryClientProvider client={qc}>
        <div style={{ height: 800 }}>
          <TabCompras modoPedido={modoPedido} />
        </div>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const buscador = () => screen.getByLabelText("Buscar en compras");
const selector = () => screen.getByRole("group", { name: "Qué mirar" });
const modo = (nombre: RegExp) => within(selector()).getByRole("button", { name: nombre });
const cuenta = (nombre: RegExp) => modo(nombre).querySelector("span")?.textContent;
// La lista de Documentos va agrupada por mes y proveedor: las filas son los botones dentro de los <li>.
const listaDocs = () => screen.getByTestId("documentos-agrupados");
const filasDocs = () => within(listaDocs()).getAllByRole("listitem").map((li) => li.querySelector("button") as HTMLElement);
const numerosVisibles = () => filasDocs().map((b) => b.querySelector("[data-numero]")?.textContent);

beforeEach(() => {
  prepararBase();
  base.permiso.editar = true;
  // Qué meses salen desplegados depende de «hoy»: se fija para que el dato de prueba no caduque.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 10, 12, 0, 0));
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Compras · buscador único y selector con contadores", () => {
  it("«espejo»: 3 documentos · 2 productos · 1 proveedor, y el modo no cambia", async () => {
    montar();
    await screen.findByText("F-100");
    expect(modo(/^Documentos/)).toHaveAttribute("aria-pressed", "true");
    expect(cuenta(/^Documentos/)).toBe("4"); // sin texto: el total de cada modo
    fireEvent.change(buscador(), { target: { value: "espejo" } });
    await waitFor(() => expect(cuenta(/^Documentos/)).toBe("3"));
    expect(cuenta(/^Productos/)).toBe("2");
    expect(cuenta(/^Proveedores/)).toBe("1");
    expect(modo(/^Documentos/)).toHaveAttribute("aria-pressed", "true");
    // Los botones del selector miden 44 px de alto como mínimo.
    expect(modo(/^Productos/).className).toContain("min-h-11");
  });

  it("el mismo texto filtra la lista del modo que estés mirando", async () => {
    montar();
    await screen.findByText("F-100");
    fireEvent.change(buscador(), { target: { value: "espejo" } });
    await waitFor(() => expect(filasDocs()).toHaveLength(3));
    expect(within(listaDocs()).queryByText("F-101")).not.toBeInTheDocument();

    fireEvent.click(modo(/^Productos/));
    const lista = await screen.findByTestId("lista-productos");
    expect(within(lista).getByText("Espejo de pincho")).toBeInTheDocument();
    expect(within(lista).getByText("Espejo del Cantábrico")).toBeInTheDocument();
    expect(within(lista).queryByText("Perfil aluminio plata")).not.toBeInTheDocument();
    // No hay un segundo buscador dentro de Productos.
    expect(screen.queryByLabelText("Buscar producto")).not.toBeInTheDocument();

    fireEvent.click(modo(/^Proveedores/));
    const provs = await screen.findByTestId("lista-proveedores-compras");
    expect(within(provs).getAllByRole("button")).toHaveLength(1);
    expect(within(provs).getByText("Vidrios Marta S.L.")).toBeInTheDocument();
  });

  it("el botón de borrar la búsqueda la vacía", async () => {
    montar();
    await screen.findByText("F-100");
    fireEvent.change(buscador(), { target: { value: "zzz" } });
    expect(await screen.findByText("Ningún documento coincide")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Borrar la búsqueda" }));
    expect(await screen.findByText("F-100")).toBeInTheDocument();
    expect(buscador()).toHaveValue("");
  });
});

describe("Compras · chips por modo", () => {
  const chips = (nombre: string) => screen.getByRole("toolbar", { name: nombre });

  it("Documentos: Todo · Abonos · Con avisos · Sin revisar", async () => {
    montar();
    await screen.findByText("F-100");
    const barra = chips("Filtrar documentos");
    expect(within(barra).getAllByRole("button").map((b) => b.textContent?.replace(/\d+$/, "").trim())).toEqual([
      "Todo", "Abonos", "Con avisos", "Sin revisar",
    ]);
    // Chips compactos (32 px) con zona táctil de 44: contenedor h-11 y toque ampliado.
    expect(barra.className).toContain("h-11");
    for (const b of within(barra).getAllByRole("button")) {
      expect(b.className).toContain("h-8");
      expect(b.className).toContain("before:-inset-y-1.5");
    }

    fireEvent.click(within(barra).getByRole("button", { name: /^Con avisos/ }));
    expect(filasDocs()).toHaveLength(1);
    expect(within(listaDocs()).getByText("F-101")).toBeInTheDocument();

    fireEvent.click(within(barra).getByRole("button", { name: /^Sin revisar/ }));
    expect(within(listaDocs()).getByText("F-100")).toBeInTheDocument();

    fireEvent.click(within(barra).getByRole("button", { name: /^Todo/ }));
    expect(filasDocs()).toHaveLength(3); // agosto sale plegado
  });

  it("los chips cuentan lo que hay para el texto buscado", async () => {
    montar();
    await screen.findByText("F-100");
    fireEvent.change(buscador(), { target: { value: "espejo" } });
    const barra = chips("Filtrar documentos");
    await waitFor(() => expect(within(barra).getByRole("button", { name: /^Todo/ }).textContent).toMatch(/3$/));
    expect(within(barra).getByRole("button", { name: /^Con avisos/ }).textContent).toMatch(/0$/);
  });

  it("Productos: las categorías de siempre y «Subieron de precio»", async () => {
    montar();
    fireEvent.click(modo(/^Productos/));
    const lista = await screen.findByTestId("lista-productos");
    await within(lista).findByText("Espejo de pincho");
    const subieron = await screen.findByRole("button", { name: /Subieron de precio/ });
    expect(subieron.className).toContain("before:-inset-y-1.5"); // zona táctil de 44 px
    expect(subieron.className).toContain("h-8"); // una sola línea
    expect(subieron.textContent).toMatch(/1 producto/);
    fireEvent.click(subieron);
    await waitFor(() => expect(within(lista).queryByText("Perfil aluminio plata")).not.toBeInTheDocument());
    expect(within(lista).getByText("Espejo de pincho")).toBeInTheDocument();
    expect(within(lista).queryByText("Espejo del Cantábrico")).not.toBeInTheDocument();
    expect(base.rpc.mock.calls.some((c) => c[0] === "productos_con_subida")).toBe(true);
    fireEvent.click(subieron);
    await within(lista).findByText("Perfil aluminio plata");
  });

  it("Productos conserva sus herramientas: filtros, categorías, avisos de precio", async () => {
    montar();
    fireEvent.click(modo(/^Productos/));
    await screen.findByTestId("lista-productos");
    expect(screen.getByRole("button", { name: /Filtros/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Categorías/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Avisos de subida de precio" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Filtros/ }));
    expect(await screen.findByLabelText("Periodo")).toBeInTheDocument();
    expect(screen.getByLabelText("Ordenar por")).toBeInTheDocument();
  });

  it("Proveedores: la lista y «Gestionar» abre el diálogo de siempre", async () => {
    montar();
    fireEvent.click(modo(/^Proveedores/));
    const provs = await screen.findByTestId("lista-proveedores-compras");
    expect(within(provs).getAllByRole("button")).toHaveLength(3);
    const barra = chips("Proveedores");
    fireEvent.click(within(barra).getByRole("button", { name: /Gestionar/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByLabelText("Buscar proveedor")).toBeInTheDocument();
  });
});

const vistaLista = () => screen.getByTestId("vista-lista");
const listaVisible = () => !vistaLista().className.split(/\s+/).includes("hidden");
const volverALista = () => screen.getByRole("button", { name: "Volver a la lista" });

describe("Compras · ficha a pantalla completa", () => {
  it("al tocar un documento su ficha ocupa la pestaña; «Volver a la lista» la deja como estaba", async () => {
    montar();
    await screen.findByText("F-100");
    fireEvent.change(buscador(), { target: { value: "espejo" } });
    await waitFor(() => expect(filasDocs()).toHaveLength(3));
    const scroller = screen.getByTestId("lista-documentos");
    Object.defineProperty(scroller, "scrollTop", { value: 300, writable: true, configurable: true });

    fireEvent.click(within(listaDocs()).getByText("F-100"));
    const ficha = await screen.findByTestId("ficha-compras");
    expect(await within(ficha).findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();
    expect(listaVisible()).toBe(false);
    // El foco va a «Volver a la lista».
    expect(volverALista()).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Volver a «/ })).not.toBeInTheDocument();

    // Al ocultarse, el navegador pierde el scroll: se devuelve al volver.
    scroller.scrollTop = 0;
    fireEvent.click(volverALista());
    expect(screen.queryByTestId("ficha-compras")).not.toBeInTheDocument();
    expect(listaVisible()).toBe(true);
    expect(scroller.scrollTop).toBe(300);
    expect(buscador()).toHaveValue("espejo");
    expect(filasDocs()).toHaveLength(3);
    // La fila que se abrió queda marcada y con el foco.
    const fila = within(listaDocs()).getByText("F-100").closest("button");
    expect(fila).toHaveAttribute("aria-current", "true");
    expect(fila).toHaveFocus();
  });

  it("documento: sus datos, los botones de siempre con texto y sus líneas con enlace al producto", async () => {
    montar();
    fireEvent.click(await screen.findByText("F-100"));
    const ficha = await screen.findByTestId("ficha-compras");
    expect(await within(ficha).findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();
    expect(within(ficha).getByRole("button", { name: "Editar" })).toHaveTextContent("Editar");
    // El original solo se ve en el visor de la ficha: sin botón en la cabecera y, sin escaneo guardado, un aviso discreto.
    expect(within(ficha).queryByRole("button", { name: /original/i })).not.toBeInTheDocument();
    expect(within(ficha).getByTestId("sin-original")).toHaveTextContent(/No se guardó el original/);
    expect(within(ficha).getByRole("button", { name: /Sin revisar/ })).toBeInTheDocument();
    expect(within(ficha).queryByRole("button", { name: /Preguntar a la IA/ })).not.toBeInTheDocument();
    expect(within(ficha).getByRole("button", { name: "Ver el producto Espejo de pincho" })).toBeInTheDocument();

    fireEvent.click(within(ficha).getByRole("button", { name: "Editar" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("producto → documento → «Volver a» el producto, y la lista de Productos sigue debajo", async () => {
    montar();
    fireEvent.click(modo(/^Productos/));
    const lista = await screen.findByTestId("lista-productos");
    fireEvent.click(await within(lista).findByText("Espejo de pincho"));

    const ficha = await screen.findByTestId("ficha-compras");
    expect(await within(ficha).findByRole("heading", { name: /Espejo de pincho/ })).toBeInTheDocument();
    expect(await within(ficha).findByRole("figure", { name: /evolución del precio de espejo de pincho/i })).toBeInTheDocument();
    // La gráfica sale de las líneas de ESTE producto (no de una búsqueda por texto, que mezclaría parecidos).
    expect(within(ficha).getByRole("button", { name: /Editar producto/ })).toBeInTheDocument();

    fireEvent.click(await within(ficha).findByRole("button", { name: "Abrir la factura F-100" }));
    expect(await screen.findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Volver a «Espejo de pincho»" }));
    expect(await screen.findByRole("heading", { name: /Espejo de pincho/ })).toBeInTheDocument();

    fireEvent.click(volverALista());
    expect(modo(/^Productos/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("lista-productos")).toBeInTheDocument();
  });

  it("de la línea de un documento al producto", async () => {
    montar();
    fireEvent.click(await screen.findByText("F-100"));
    fireEvent.click(await screen.findByRole("button", { name: "Ver el producto Espejo de pincho" }));
    expect(await screen.findByRole("figure", { name: /evolución del precio de espejo de pincho/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver a «factura F-100»" })).toBeInTheDocument();
  });
});

describe("Compras · enlace profundo a un documento (?doc=)", () => {
  it("abre la ficha del documento pedido a pantalla completa, sin «Volver a …»", async () => {
    montar({ modo: "documentos", clave: "k1", doc: 2 });
    expect(await screen.findByRole("heading", { name: "Factura F-101" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Volver a «/ })).not.toBeInTheDocument();
    expect(listaVisible()).toBe(false);
    fireEvent.click(volverALista());
    expect(modo(/^Documentos/)).toHaveAttribute("aria-pressed", "true");
    expect(within(listaDocs()).getByText("F-101").closest("button")).toHaveAttribute("aria-current", "true");
  });

  it("también un documento de un mes plegado (agosto)", async () => {
    montar({ modo: "documentos", clave: "k-ago", doc: 5 });
    expect(await screen.findByRole("heading", { name: "Factura F-103" })).toBeInTheDocument();
  });

  it("un documento que no existe no rompe nada", async () => {
    montar({ modo: "documentos", clave: "k2", doc: 999 });
    expect(await screen.findByText("F-100")).toBeInTheDocument();
    expect(screen.queryByTestId("ficha-compras")).not.toBeInTheDocument();
  });
});

describe("Compras · enlaces (?mes= y ?prov=)", () => {
  it("?mes=2026-08 abre Documentos con solo agosto", async () => {
    montar({ modo: "documentos", clave: "k-mes", mes: "2026-08" });
    await waitFor(() => expect(cuenta(/^Documentos/)).toBe("1"));
    expect(screen.getByRole("button", { name: "Solo Agosto 2026: quitar" })).toHaveAttribute("aria-pressed", "true");
    expect(within(listaDocs()).getByRole("button", { name: /^Agosto 2026/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("?prov=2 abre Proveedores con ese proveedor desplegado", async () => {
    montar({ modo: "proveedores", clave: "k-prov", prov: 2 });
    const provs = await screen.findByTestId("lista-proveedores-compras");
    expect(modo(/^Proveedores/)).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(within(provs).getByRole("button", { name: /^Aluminios Elda/ })).toHaveAttribute("aria-expanded", "true"),
    );
  });

  it("un proveedor que no existe deja la lista como estaba", async () => {
    montar({ modo: "proveedores", clave: "k-prov-x", prov: 999 });
    const provs = await screen.findByTestId("lista-proveedores-compras");
    expect(within(provs).getByRole("button", { name: /^Aluminios Elda/ })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("Compras · filas a todo el ancho", () => {
  it("todas las marcas a la vista (sin tooltip) y «Factura» no se repite", async () => {
    montar();
    await screen.findByText("F-100");
    const fila = (num: string) => within(listaDocs()).getByText(num).closest("button") as HTMLElement;
    expect(fila("F-101")).toHaveTextContent("1 aviso");
    expect(fila("F-101")).toHaveTextContent("Sin revisar");
    expect(fila("F-101")).not.toHaveAttribute("title");
    expect(fila("F-100")).not.toHaveTextContent("Factura");
    // El proveedor, con su nombre canónico (viene en la propia lista).
    await waitFor(() => expect(fila("F-100")).toHaveTextContent("Vidrios Marta S.L."));
  });
});

describe("Compras · periodo, abonos y errores", () => {
  const grupo = (nombre: string) => screen.getByRole("group", { name: nombre });

  it("Periodo «Mes anterior» (septiembre) filtra documentos y proveedores; el mes único sale abierto", async () => {
    montar();
    await screen.findByText("F-100");
    fireEvent.click(within(grupo("Periodo")).getByRole("button", { name: "Mes anterior" }));
    await waitFor(() => expect(cuenta(/^Documentos/)).toBe("2"));
    expect(within(listaDocs()).getByRole("button", { name: /^Septiembre 2026/ })).toHaveAttribute("aria-expanded", "true");
    expect(within(listaDocs()).queryByText("F-102")).not.toBeInTheDocument();
    expect(cuenta(/^Proveedores/)).toBe("2"); // Herrajes del Norte no tiene nada en septiembre
  });

  it("abonos: chip «Abonos», signo menos y título «Abono» en la ficha", async () => {
    const original = DOCS.slice();
    DOCS.push(documento(6, "AB-9", "ALUMINIOS ELDA, S.L.", "2026-10-02", { total: "-25.50", subtotal: "-23.18", iva: "-2.32" }));
    try {
      montar();
      await screen.findByText("AB-9");
      const barra = screen.getByRole("toolbar", { name: "Filtrar documentos" });
      fireEvent.click(within(barra).getByRole("button", { name: /^Abonos/ }));
      expect(numerosVisibles()).toEqual(["AB-9"]);
      const fila = within(listaDocs()).getByText("AB-9").closest("button") as HTMLElement;
      expect(fila).toHaveTextContent("Abono");
      expect(fila).toHaveTextContent("−25,50");
      fireEvent.click(fila);
      expect(await screen.findByRole("heading", { name: "Abono AB-9" })).toBeInTheDocument();
    } finally {
      DOCS.splice(0, DOCS.length, ...original);
    }
  });

  it("si falla la carga, «Reintentar» vuelve a pedir los documentos", async () => {
    let fallar = true;
    base.rpcs.documentos_lista = () => {
      if (fallar) throw new Error("sin conexión");
      return listaServidor();
    };
    montar();
    const boton = await screen.findByRole("button", { name: "Reintentar" });
    expect(screen.getByRole("alert")).toHaveTextContent("sin conexión");
    fallar = false;
    fireEvent.click(boton);
    expect(await screen.findByText("F-100")).toBeInTheDocument();
  });
});

describe("Compras · proveedores en acordeón", () => {
  it("por gasto; al tocar uno se despliega con sus datos, qué le compras y sus documentos por meses", async () => {
    montar();
    fireEvent.click(modo(/^Proveedores/));
    const provs = await screen.findByTestId("lista-proveedores-compras");
    const cabeceras = () => within(provs).getAllByRole("heading", { level: 3 }).map((h) => h.textContent ?? "");
    await waitFor(() => expect(cabeceras()[0]).toMatch(/^Vidrios Marta S\.L\./));
    expect(cabeceras().map((t) => t.split(/\d/)[0].trim())).toEqual(["Vidrios Marta S.L.", "Aluminios Elda", "Herrajes del Norte"]);
    // 99 (F-100) + 99 (F-102) + 99 (F-103).
    expect(cabeceras()[0]).toMatch(/297,00\s€/);

    const boton = within(provs).getByRole("button", { name: /^Vidrios Marta S\.L\./ });
    expect(boton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(boton);
    expect(boton).toHaveAttribute("aria-expanded", "true");
    const despliegue = await screen.findByTestId("despliegue-proveedor");
    expect(await within(despliegue).findByText("cada semana")).toBeInTheDocument();
    expect(base.rpc).toHaveBeenCalledWith("ficha_proveedor", { p_proveedor_id: 1 });
    expect(within(despliegue).getByText("01/10/2026")).toBeInTheDocument();
    expect(within(despliegue).getByRole("button", { name: "Ver el producto Espejo de pincho" })).toBeInTheDocument();
    expect(within(despliegue).getByText(/Llega como/)).toHaveTextContent("VIDRIOS MARTA, S.L.");
    // Sus documentos por meses, con su total.
    const meses = within(despliegue).getAllByRole("heading", { level: 4 }).map((h) => h.textContent);
    expect(meses).toEqual([
      expect.stringMatching(/^Octubre 2026 · 1 documento · 99,00\s€/),
      expect.stringMatching(/^Septiembre 2026 · 1 documento · 99,00\s€/),
      expect.stringMatching(/^Agosto 2026 · 1 documento · 99,00\s€/),
    ]);

    // Las acciones de siempre sobre proveedores.
    expect(within(despliegue).getByRole("button", { name: /Editar datos/ })).toBeInTheDocument();
    fireEvent.click(within(despliegue).getByRole("button", { name: /Fusionar con otro proveedor/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByRole("checkbox", { name: "Seleccionar Vidrios Marta S.L." })).toBeChecked();
  });

  it("otro toque lo pliega; tocar otro proveedor pliega el anterior", async () => {
    montar();
    fireEvent.click(modo(/^Proveedores/));
    const provs = await screen.findByTestId("lista-proveedores-compras");
    const marta = within(provs).getByRole("button", { name: /^Vidrios Marta/ });
    const bodega = within(provs).getByRole("button", { name: /^Aluminios Elda/ });
    fireEvent.click(marta);
    fireEvent.click(bodega);
    expect(marta).toHaveAttribute("aria-expanded", "false");
    expect(bodega).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(bodega);
    expect(bodega).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("despliegue-proveedor")).not.toBeInTheDocument();
  });

  it("documento → su proveedor (desplegado) → otra vez el documento, y al volver sigue desplegado", async () => {
    montar();
    fireEvent.click(await screen.findByText("F-100"));
    fireEvent.click(await within(screen.getByTestId("ficha-compras")).findByRole("button", { name: "Ver el proveedor VIDRIOS MARTA, S.L." }));
    expect(modo(/^Proveedores/)).toHaveAttribute("aria-pressed", "true");
    const despliegue = await screen.findByTestId("despliegue-proveedor");
    fireEvent.click(within(despliegue).getByText("F-100"));
    expect(await screen.findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();
    fireEvent.click(volverALista());
    expect(screen.getByTestId("despliegue-proveedor")).toBeInTheDocument();
  });
});

describe("Compras · lista ligera (documentos_lista, documento_compras, buscar_documentos_compras)", () => {
  let tablasPedidas: string[];
  beforeEach(() => {
    base.rpcs.documentos_lista = listaServidor;
    base.rpcs.documento_compras = fichaServidor;
    base.rpcs.buscar_documentos_compras = buscarServidor;
    tablasPedidas = [];
    const normal = base.tablas;
    base.fijarTablas((tabla, f) => {
      tablasPedidas.push(tabla);
      return normal(tabla, f);
    });
  });
  const llamadas = (fn: string) => base.rpc.mock.calls.filter((c) => c[0] === fn);

  it("una sola petición con las cabeceras: ni la tabla de facturas ni sus líneas", async () => {
    montar();
    await screen.findByText("F-100");
    expect(cuenta(/^Documentos/)).toBe("4");
    expect(llamadas("documentos_lista")).toHaveLength(1);
    expect(tablasPedidas).not.toContain("facturas");
    expect(tablasPedidas).not.toContain("productos_factura");
    // El nombre unificado del proveedor viene en la propia lista (sin esperar a proveedores_listado).
    const fila = within(listaDocs()).getByText("F-100").closest("button") as HTMLElement;
    expect(fila).toHaveTextContent("Vidrios Marta S.L.");
    expect(within(listaDocs()).getByText("F-101").closest("button")).toHaveTextContent("1 aviso");
  });

  it("productos y proveedores se piden cuando la lista ya ha llegado (no compiten con ella)", async () => {
    let soltar: (v: unknown) => void = () => {};
    const pendiente = new Promise((r) => (soltar = r));
    const original = base.rpc.getMockImplementation();
    base.rpc.mockImplementation(async (fn: string, args: Record<string, unknown> = {}) => {
      if (fn === "documentos_lista") {
        await pendiente;
        return { data: listaServidor(), error: null };
      }
      return original!(fn, args);
    });
    try {
      montar();
      await screen.findByTestId("esqueleto-documentos");
      expect(llamadas("productos_resumen")).toHaveLength(0);
      expect(llamadas("proveedores_listado")).toHaveLength(0);
      expect(cuenta(/^Productos/)).toBe("…");
      soltar(null);
      await screen.findByText("F-100");
      await waitFor(() => expect(cuenta(/^Productos/)).toBe("3"));
      expect(cuenta(/^Proveedores/)).toBe("3");
      expect(llamadas("productos_resumen")).toHaveLength(1);
      expect(llamadas("proveedores_listado")).toHaveLength(1);
    } finally {
      base.rpc.mockImplementation(original!);
    }
  });

  it("buscar «espejo» pregunta al servidor por las líneas: 3 documentos y los mismos contadores", async () => {
    montar();
    await screen.findByText("F-100");
    fireEvent.change(buscador(), { target: { value: "Espejo" } });
    await waitFor(() => expect(cuenta(/^Documentos/)).toBe("3"));
    expect(filasDocs()).toHaveLength(3);
    expect(within(listaDocs()).queryByText("F-101")).not.toBeInTheDocument();
    await waitFor(() => expect(cuenta(/^Proveedores/)).toBe("1"));
    expect(cuenta(/^Productos/)).toBe("2");
    expect(llamadas("buscar_documentos_compras").map((c) => c[1])).toEqual([{ p_texto: "espejo" }]);
    // Lo que casa en la cabecera sale sin esperar al servidor: el número de documento.
    fireEvent.change(buscador(), { target: { value: "F-101" } });
    await waitFor(() => expect(numerosVisibles()).toEqual(["F-101"]));
  });

  it("la ficha pide sus líneas al abrirla y marca la línea con precio atípico", async () => {
    montar();
    fireEvent.click(await screen.findByText("F-100"));
    const ficha = await screen.findByTestId("ficha-compras");
    expect(await within(ficha).findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();
    expect(within(ficha).getByText("ESPEJO PINCHO 3KG")).toBeInTheDocument();
    expect(within(ficha).getByRole("button", { name: "Ver el producto Espejo de pincho" })).toBeInTheDocument();
    expect(llamadas("documento_compras").map((c) => c[1])).toEqual([{ p_id: 1 }]);
    // La media de referencia viene con la ficha: la insignia del documento lo dice.
    expect(within(ficha).getByRole("button", { name: "Precio atípico: ver el aviso completo" })).toBeInTheDocument();
  });

  it("pulsar la fila ya pide la ficha (antes de soltar el dedo)", async () => {
    montar();
    const fila = (await screen.findByText("F-101")).closest("button") as HTMLElement;
    fireEvent.pointerDown(fila);
    await waitFor(() => expect(llamadas("documento_compras")).toHaveLength(1));
    fireEvent.click(fila);
    expect(await screen.findByRole("heading", { name: "Factura F-101" })).toBeInTheDocument();
    expect(llamadas("documento_compras")).toHaveLength(1);
  });
});

describe("Compras · historial, permisos y errores", () => {
  it("cada ficha es una entrada del historial; «Atrás» del navegador retrocede una ficha y luego a la lista", async () => {
    montar();
    fireEvent.click(modo(/^Productos/));
    fireEvent.click(await within(await screen.findByTestId("lista-productos")).findByText("Espejo de pincho"));
    await screen.findByRole("heading", { name: /Espejo de pincho/ });
    expect(urlActual()).toBe("?tab=compras&producto=10");
    fireEvent.click(await screen.findByRole("button", { name: "Abrir la factura F-100" }));
    expect(await screen.findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();
    expect(urlActual()).toBe("?tab=compras&doc=1");
    // Tercer nivel: de la línea al producto otra vez → «Volver a» la factura y la pila sigue.
    fireEvent.click(await screen.findByRole("button", { name: "Ver el producto Espejo de pincho" }));
    expect(await screen.findByRole("button", { name: "Volver a «factura F-100»" })).toBeInTheDocument();

    await atrasNavegador();
    expect(await screen.findByRole("heading", { name: "Factura F-100" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver a «Espejo de pincho»" })).toBeInTheDocument();
    await atrasNavegador();
    expect(await screen.findByRole("heading", { name: /Espejo de pincho/ })).toBeInTheDocument();
    await atrasNavegador();
    expect(screen.queryByTestId("ficha-compras")).not.toBeInTheDocument();
    expect(listaVisible()).toBe(true);
    expect(urlActual()).toBe("?tab=compras");
    expect(modo(/^Productos/)).toHaveAttribute("aria-pressed", "true");
  });

  it("«Volver a la lista» desde el tercer nivel vuelve de una vez a la lista", async () => {
    montar();
    fireEvent.click(await screen.findByText("F-100"));
    fireEvent.click(await screen.findByRole("button", { name: "Ver el producto Espejo de pincho" }));
    fireEvent.click(await screen.findByRole("button", { name: "Abrir la factura F-103" }));
    await screen.findByRole("heading", { name: "Factura F-103" });
    fireEvent.click(volverALista());
    expect(screen.queryByTestId("ficha-compras")).not.toBeInTheDocument();
    expect(urlActual()).toBe("?tab=compras");
  });

  it("«Qué le compras» con el nombre de la LÍNEA abre la ficha de su producto del catálogo", async () => {
    base.rpcs.ficha_proveedor = () => ({
      proveedor: "Vidrios Marta S.L.", docs: 3, top_productos: [
        { producto: "ESPEJO PINCHO 3KG", unidad: "m2", ultimo_precio: 30, ultima_fecha: "2026-10-01" },
        { producto: "Cosa rara", unidad: "ud", ultimo_precio: 1, ultima_fecha: "2026-10-01" },
      ],
    });
    const normal = base.tablas;
    base.fijarTablas((tabla, f) => {
      const eq = (col: string) => f.find((x) => x.metodo === "eq" && x.args[0] === col)?.args[1];
      if (tabla === "productos_factura" && eq("nombre") === "ESPEJO PINCHO 3KG") return [{ producto_id: 10 }];
      if (tabla === "productos_factura" && (eq("nombre") !== undefined || f.some((x) => x.metodo === "ilike"))) return [];
      return normal(tabla, f);
    });
    montar();
    fireEvent.click(modo(/^Proveedores/));
    const provs = await screen.findByTestId("lista-proveedores-compras");
    fireEvent.click(within(provs).getByRole("button", { name: /^Vidrios Marta S\.L\./ }));
    fireEvent.click(await screen.findByRole("button", { name: "Ver el producto ESPEJO PINCHO 3KG" }));
    expect(await screen.findByRole("heading", { name: /Espejo de pincho/ })).toBeInTheDocument();

    // Sin producto con ese nombre: Documentos con ese texto (la búsqueda mira en las líneas).
    fireEvent.click(volverALista());
    fireEvent.click(await screen.findByRole("button", { name: "Ver el producto Cosa rara" }));
    await waitFor(() => expect(modo(/^Documentos/)).toHaveAttribute("aria-pressed", "true"));
    expect(buscador()).toHaveValue("Cosa rara");
  });

  it("sin permiso de edición no hay «Editar» y «Sin revisar» no es un botón", async () => {
    base.permiso.editar = false;
    montar();
    fireEvent.click(await screen.findByText("F-100"));
    const ficha = await screen.findByTestId("ficha-compras");
    await within(ficha).findByRole("heading", { name: "Factura F-100" });
    expect(within(ficha).queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(within(ficha).getByText("Sin revisar")).toBeInTheDocument();
    expect(within(ficha).queryByRole("button", { name: /Sin revisar/ })).not.toBeInTheDocument();
    expect(within(ficha).queryByRole("button", { name: /Añadir línea/ })).not.toBeInTheDocument();
  });

  it("si fallan las líneas del producto no dice «0 documentos»", async () => {
    const normal = base.tablas;
    base.fijarTablas((tabla, f) => {
      if (tabla === "productos_factura") throw new Error("sin conexión");
      return normal(tabla, f);
    });
    montar();
    fireEvent.click(modo(/^Productos/));
    fireEvent.click(await within(await screen.findByTestId("lista-productos")).findByText("Espejo de pincho"));
    const ficha = await screen.findByTestId("ficha-compras");
    expect(await within(ficha).findByText("No se han podido leer los documentos de este producto")).toBeInTheDocument();
    expect(within(ficha).queryByText(/Aparece en 0/)).not.toBeInTheDocument();
    expect(within(ficha).getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  });

  it("con la lista de documentos caída, Proveedores no enseña 0 € sino el error con Reintentar", async () => {
    base.rpcs.documentos_lista = () => {
      throw new Error("sin conexión");
    };
    montar();
    fireEvent.click(modo(/^Proveedores/));
    expect(await screen.findByText("No se han podido cargar los importes de los proveedores")).toBeInTheDocument();
    expect(screen.queryByText(/0,00/)).not.toBeInTheDocument();
    expect(cuenta(/^Proveedores/)).toBe("…");
  });

  it("contadores de los chips", async () => {
    montar();
    await screen.findByText("F-100");
    const barra = screen.getByRole("toolbar", { name: "Filtrar documentos" });
    expect(within(barra).getByRole("button", { name: /^Todo/ }).textContent).toMatch(/4$/);
  });

  it("tocar en cualquier punto del hueco de 44 px de la casilla la marca", async () => {
    montar();
    fireEvent.click(modo(/^Productos/));
    const lista = await screen.findByTestId("lista-productos");
    await within(lista).findByText("Espejo de pincho");
    const hueco = within(lista).getAllByTestId("hueco-casilla")[0];
    expect(hueco.tagName).toBe("LABEL");
    expect(hueco.className).toContain("h-11");
    expect(hueco.className).toContain("w-11");
    fireEvent.click(hueco);
    expect(await screen.findByText("1 seleccionado")).toBeInTheDocument();
  });

  it("Productos no pierde sus filtros al cambiar de modo y volver", async () => {
    montar();
    fireEvent.click(modo(/^Productos/));
    await screen.findByTestId("lista-productos");
    fireEvent.click(await screen.findByRole("button", { name: /Subieron de precio/ }));
    expect(screen.getByRole("button", { name: /Subieron de precio/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(modo(/^Documentos/));
    fireEvent.click(modo(/^Productos/));
    expect(screen.getByRole("button", { name: /Subieron de precio/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Compras · avisos de la lista ligera", () => {
  beforeEach(() => {
    base.rpcs.documentos_lista = listaServidor;
    base.rpcs.documento_compras = fichaServidor;
    base.rpcs.buscar_documentos_compras = buscarServidor;
  });

  it("si falla el refresco con la lista a la vista, franja de aviso y la lista sigue", async () => {
    montar();
    await screen.findByText("F-100");
    base.rpcs.documentos_lista = () => {
      throw new Error("sin conexión");
    };
    await act(async () => {
      await sonda.qc?.refetchQueries({ queryKey: ["facturas", "lista"] });
    });
    const aviso = await screen.findByTestId("aviso-refresco");
    expect(aviso).toHaveTextContent("No se ha podido actualizar la lista");
    expect(screen.getByText("F-100")).toBeInTheDocument();
    expect(screen.queryByText("No se han podido cargar los documentos")).not.toBeInTheDocument();
    base.rpcs.documentos_lista = listaServidor;
    fireEvent.click(within(aviso).getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(screen.queryByTestId("aviso-refresco")).not.toBeInTheDocument());
  });

  it("si falla la búsqueda en las líneas se avisa (con Reintentar) y queda lo que casa en la cabecera", async () => {
    montar();
    await screen.findByText("F-100");
    base.rpcs.buscar_documentos_compras = () => {
      throw new Error("timeout");
    };
    fireEvent.change(buscador(), { target: { value: "elda" } });
    const aviso = await screen.findByTestId("aviso-busqueda");
    expect(aviso).toHaveTextContent("No se ha podido buscar dentro de las líneas");
    expect(numerosVisibles()).toEqual(["F-101"]);
    base.rpcs.buscar_documentos_compras = buscarServidor;
    fireEvent.click(within(aviso).getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(screen.queryByTestId("aviso-busqueda")).not.toBeInTheDocument());
  });

  it("mientras se busca en las líneas no dice «Ningún documento coincide» y los contadores esperan", async () => {
    let soltar: (v: unknown) => void = () => {};
    const pendiente = new Promise((r) => (soltar = r));
    const original = base.rpc.getMockImplementation();
    base.rpc.mockImplementation(async (fn: string, args: Record<string, unknown> = {}) => {
      if (fn === "buscar_documentos_compras") {
        await pendiente;
        return { data: buscarServidor(args), error: null };
      }
      return original!(fn, args);
    });
    try {
      montar();
      await screen.findByText("F-100");
      fireEvent.change(buscador(), { target: { value: "espejo" } });
      expect(await screen.findByTestId("buscando-en-lineas")).toHaveTextContent("Buscando en las líneas");
      expect(screen.queryByText("Ningún documento coincide")).not.toBeInTheDocument();
      expect(cuenta(/^Documentos/)).toBe("…");
      soltar(null);
      await waitFor(() => expect(cuenta(/^Documentos/)).toBe("3"));
      expect(screen.queryByTestId("buscando-en-lineas")).not.toBeInTheDocument();
    } finally {
      base.rpc.mockImplementation(original!);
    }
  });
});
