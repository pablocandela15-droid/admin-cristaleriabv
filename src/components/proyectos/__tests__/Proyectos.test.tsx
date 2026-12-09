/**
 * Proyectos con los hooks simulados (sin Supabase): el tablero reparte por estados y avisa del material bajo ×2;
 * el presupuesto al cliente del ejemplo de Sant Antoni (descuento, IVA, lo cobrado en la visita); el coste y beneficio
 * con las facturas reales; y con solo «Ver» no salen los botones de cambiar.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Cliente, LineaProyecto, Proyecto } from "@/lib/proyectos/tipos";

const h = vi.hoisted(() => ({
  mut: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => ({})), isPending: false }),
  proyectos: [] as unknown[],
  clientes: [] as unknown[],
  lineas: [] as unknown[],
  horas: [] as unknown[],
  facturas: [] as unknown[],
  presupuestosProveedor: [] as unknown[],
  guardarProyecto: vi.fn(async () => ({})),
  invoke: vi.fn(),
  conv: {
    listar: vi.fn(async () => [] as unknown[]),
    cargar: vi.fn(async () => [] as unknown[]),
    guardar: vi.fn(async () => "conv-1"),
    borrar: vi.fn(async () => {}),
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock("@/hooks/useSuperAdmin", () => ({ useSuperAdmin: () => ({ isSuperAdmin: true, loading: false }) }));
vi.mock("@/lib/proyectos/conversaciones", async () => ({
  tituloConversacion: (await vi.importActual<typeof import("@/lib/proyectos/conversaciones")>("@/lib/proyectos/conversaciones")).tituloConversacion,
  grupoDeFecha: (await vi.importActual<typeof import("@/lib/proyectos/conversaciones")>("@/lib/proyectos/conversaciones")).grupoDeFecha,
  listarConversaciones: h.conv.listar,
  cargarConversacion: h.conv.cargar,
  guardarConversacion: h.conv.guardar,
  borrarConversacion: h.conv.borrar,
}));
vi.mock("@/lib/proyectos/fotoCatalogo", () => ({ fotoPagina: vi.fn(async () => "blob:foto-pagina") }));
vi.mock("@/hooks/useProyectos", async () => {
  const { CONFIG_POR_DEFECTO: config } = await vi.importActual<typeof import("@/lib/proyectos/tipos")>("@/lib/proyectos/tipos");
  const mut = h.mut;
  return {
  useConfigProyectos: () => ({ data: config, isLoading: false }),
  useListaProyectos: () => ({ data: h.proyectos, isLoading: false }),
  useClientes: () => ({ data: h.clientes, isLoading: false }),
  useLineasTodas: () => ({ data: h.lineas }),
  useLineas: () => ({ data: h.lineas, isLoading: false }),
  useHoras: () => ({ data: h.horas }),
  useFacturasProyecto: () => ({ data: h.facturas, isLoading: false }),
  useProveedoresProyectos: () => ({ data: [{ id: 7, nombre: "Sedatec" }] }),
  useBuscarFacturas: () => ({ data: [], isFetching: false }),
  useGuardarProyecto: () => ({ mutateAsync: h.guardarProyecto, isPending: false }), useBorrarProyecto: mut, useGuardarCliente: mut, useBorrarCliente: mut, useGuardarLinea: mut,
  useBorrarLinea: mut, useApuntarHoras: mut, useBorrarHoras: mut, useAsignarFactura: mut, useQuitarFactura: mut, useMarcarStock: mut,
  usePresupuestosProveedor: () => ({ data: h.presupuestosProveedor, isLoading: false }),
  useGuardarPresupuestoProveedor: mut, useBorrarPresupuestoProveedor: mut, useElegirPresupuestoProveedor: mut, useCrearProveedor: mut,
  };
});

import { TableroProyectos } from "../TableroProyectos";
import { PresupuestoProyecto } from "../PresupuestoProyecto";
import { CosteProyecto } from "../CosteProyecto";
import { PasosProyecto } from "../PasosProyecto";
import { ProveedoresProyecto } from "../ProveedoresProyecto";
import { FichaProyecto } from "../FichaProyecto";

const cliente: Cliente = {
  id: "c1", nombre: "Vaper Ilice", nif: null, telefono: null, email: null, direccion: null, poblacion: "Elche", tipo: "constructora",
  que_hace: null, condiciones_pago: null, origen: null, descuentos: { vidrio: 5, aluminio: 3 }, cobra_visita: true, notas: null, activo: true, creado_en: "",
};
const proyecto = (p: Partial<Proyecto>): Proyecto => ({
  id: "p1", numero: "PR-2026-0001", nombre: "Reforma Sant Antoni del Plà", cliente_id: "c1", tipo_trabajo: "vidrio", direccion: null,
  poblacion: "Elche", distancia_km: 20, estado: "presupuesto_pasado", estado_en: "", motivo_perdido: null, fecha_alta: "2026-11-24",
  fecha_visita: null, fecha_entrega: null, fecha_fin: null, responsable: null, notas: null, complejidad: "medio", visita_cobrada: 70,
  visita_iva_pct: 21, viajes_reales: 3, validez_dias: 30, creado_en: "", actualizado_en: "", ...p,
});
const linea = (l: Partial<LineaProyecto>): LineaProyecto => ({
  id: Math.random().toString(), proyecto_id: "p1", orden: 0, tipo: "material", partida: "vidrio", categoria_mo: null, descripcion: "x",
  proveedor_id: null, cantidad: 1, unidad: "ud", coste_unitario: 0, precio_unitario: 0, descuento_pct: 0, iva_pct: 21, motivo_iva: null,
  pendiente: false, ...l,
});
const SANT_ANTONI = [
  linea({ descripcion: "Doble acristalamiento, 17 piezas", proveedor_id: 7, coste_unitario: 1068.63, precio_unitario: 2250, descuento_pct: 5 }),
  linea({ tipo: "mano_obra", partida: "mano_obra", categoria_mo: "oficial", descripcion: "Oficial", cantidad: 8, unidad: "h", coste_unitario: 22, precio_unitario: 30 }),
  linea({ tipo: "mano_obra", partida: "mano_obra", categoria_mo: "peon", descripcion: "Peón", cantidad: 8, unidad: "h", coste_unitario: 15, precio_unitario: 20 }),
  linea({ tipo: "desplazamiento", partida: "desplazamiento", descripcion: "Viajes a la obra", cantidad: 2, unidad: "viaje", coste_unitario: 20, precio_unitario: 20 }),
];

beforeEach(() => {
  h.clientes = [cliente];
  h.lineas = SANT_ANTONI;
  h.horas = [];
  h.facturas = [];
  h.presupuestosProveedor = [];
  h.guardarProyecto.mockClear();
  h.proyectos = [
    proyecto({}),
    proyecto({ id: "p2", numero: "PR-2026-0002", nombre: "Cerramiento terraza", estado: "esperando_material", fecha_entrega: "2026-12-04" }),
    proyecto({ id: "p3", numero: "PR-2026-0003", nombre: "Mampara ducha", estado: "cobrado" }),
    proyecto({ id: "p4", numero: "PR-2026-0004", nombre: "Espejo perdido", estado: "perdido", motivo_perdido: "Precio" }),
  ];
});

describe("tablero", () => {
  it("reparte en futuros, en curso y hechos, y los perdidos solo si se piden", () => {
    const onAbrir = vi.fn();
    render(<TableroProyectos puedeEditar onAbrir={onAbrir} />);
    expect(within(screen.getByRole("region", { name: "Futuros" })).getByText("Reforma Sant Antoni del Plà")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "En curso" })).getByText("Material para el 4/12")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Hechos" })).getByText("Mampara ducha")).toBeTruthy();
    expect(screen.queryByText("Espejo perdido")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Ver perdidos/));
    expect(within(screen.getByRole("region", { name: "Perdidos" })).getByText("Precio")).toBeTruthy();
    fireEvent.click(screen.getByText("Reforma Sant Antoni del Plà"));
    expect(onAbrir).toHaveBeenCalledWith("p1");
  });

  it("con solo «Ver» no hay «Nuevo proyecto»", () => {
    render(<TableroProyectos puedeEditar={false} onAbrir={() => undefined} />);
    expect(screen.queryByRole("button", { name: /Nuevo proyecto/ })).toBeNull();
  });
});

describe("presupuesto al cliente", () => {
  it("el ejemplo de Sant Antoni: total, lo cobrado en la visita y el ×2 cumplido", () => {
    render(<PresupuestoProyecto proyecto={proyecto({})} cliente={cliente} puedeEditar />);
    expect(screen.getByText("2.137,50 €")).toBeTruthy();
    expect(screen.getByText("3.118,78 €")).toBeTruthy();
    expect(screen.getByText("−84,70 €")).toBeTruthy();
    expect(screen.getByText("3.034,08 €")).toBeTruthy();
    expect(screen.getByText(/Beneficio previsto 1.140,81 € \(44,3 %\)/)).toBeTruthy();
    expect(screen.getByText(/cumple tu mínimo ×2/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Con IVA" }));
    expect(screen.getByText("2.586,38 €")).toBeTruthy();
  });

  it("avisa si el material no llega a ×2", () => {
    h.lineas = [linea({ descripcion: "Espejo barato", coste_unitario: 100, precio_unitario: 150 })];
    render(<PresupuestoProyecto proyecto={proyecto({ visita_cobrada: 0 })} cliente={cliente} puedeEditar />);
    expect(screen.getByText(/Material por debajo de ×2: Espejo barato/)).toBeTruthy();
  });

  it("con solo «Ver» no se añaden ni cambian partes", () => {
    render(<PresupuestoProyecto proyecto={proyecto({})} cliente={cliente} puedeEditar={false} />);
    expect(screen.queryByRole("button", { name: /Material/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cambiar/ })).toBeNull();
  });
});

describe("coste y beneficio", () => {
  it("con las facturas reales el vidrio baja a ×1,93", () => {
    h.horas = [
      { id: "h1", proyecto_id: "p1", categoria_mo: "oficial", horas: 10, fecha: "2026-12-01", nota: null },
      { id: "h2", proyecto_id: "p1", categoria_mo: "peon", horas: 9, fecha: "2026-12-01", nota: null },
    ];
    h.facturas = [{ asignacion_id: "a", factura_id: 1, numero_documento: "F-1", fecha: "2026-11-28", proveedor: "Sedatec", subtotal: 1108.63, total: 1341.44, importe: null, importe_proyecto: 1108.63, nota: null, compartida: false }];
    render(<CosteProyecto proyecto={proyecto({})} puedeEditar />);
    expect(screen.getByText("1.555,69 €")).toBeTruthy();
    expect(screen.getByText("1.021,81 € (39,6 %)")).toBeTruthy();
    expect(screen.getByText(/a ×1,93 del coste real/)).toBeTruthy();
    expect(screen.getByText(/habría que cobrar 79,76 € más/)).toBeTruthy();
  });
});

describe("lo que falta, marcado en la ficha", () => {
  it("pulsar en «Falta» lleva al campo resaltado; el contacto del cliente se apunta ahí mismo", async () => {
    h.proyectos = [proyecto({ estado: "cliente" })];
    render(<FichaProyecto id="p1" puedeEditar onCerrar={() => {}} />);
    const tel = screen.getByLabelText("Teléfono del cliente");
    expect(screen.getByLabelText("Email del cliente")).toBeTruthy();
    expect(tel.closest("div.rounded-md")?.className).toContain("ring-amber-300");
    fireEvent.click(screen.getByRole("button", { name: "Teléfono o email del cliente" }));
    await waitFor(() => expect(document.activeElement).toBe(tel));
  });

  it("al pasar de paso abre lo que hay que rellenar o elegir", async () => {
    h.proyectos = [proyecto({ estado: "medicion", distancia_km: 20 })];
    const { rerender } = render(<FichaProyecto id="p1" puedeEditar onCerrar={() => {}} />);
    expect(screen.getByLabelText(/Visita técnica/).className).toContain("ring-amber-300");
    expect(screen.getByLabelText(/Km desde el taller/).className).not.toContain("ring-amber-300");
    h.proyectos = [proyecto({ estado: "eleccion_proveedor" })];
    rerender(<FichaProyecto id="p1" puedeEditar onCerrar={() => {}} />);
    expect(screen.getByRole("tab", { name: /Proveedores/ }).getAttribute("aria-selected")).toBe("true");
    h.lineas = [linea({ descripcion: "Vidrio sin proveedor", coste_unitario: 10, precio_unitario: 20 })];
    h.proyectos = [proyecto({ estado: "presupuestos_proveedor" })];
    rerender(<FichaProyecto id="p1" puedeEditar onCerrar={() => {}} />);
    h.proyectos = [proyecto({ estado: "eleccion_proveedor" })];
    rerender(<FichaProyecto id="p1" puedeEditar onCerrar={() => {}} />);
    expect(screen.getByRole("tab", { name: /Presupuesto al cliente/ }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("pasos del proyecto", () => {
  it("dice qué hacer y qué falta, y «Siguiente» pasa al paso siguiente", async () => {
    render(<PasosProyecto proyecto={proyecto({ estado: "eleccion_proveedor" })} cliente={cliente} puedeEditar />);
    expect(screen.getByText("Paso 5 de 13: Elegir proveedor")).toBeTruthy();
    expect(screen.getByText(/Elige el proveedor de cada línea/)).toBeTruthy();
    expect(screen.getByText(/Todo listo para pasar/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Siguiente: Presupuesto/ }));
    expect(h.guardarProyecto).toHaveBeenCalledWith({ id: "p1", estado: "presupuesto", motivo_perdido: null });
  });

  it("avisa de lo que falta y para darlo por perdido pide el motivo", async () => {
    h.lineas = [linea({ descripcion: "Vidrio sin proveedor", coste_unitario: 10, precio_unitario: 20 })];
    render(<PasosProyecto proyecto={proyecto({ estado: "eleccion_proveedor" })} cliente={cliente} puedeEditar />);
    expect(screen.getByText("Proveedor en 1 línea de material")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Perdido" }));
    fireEvent.change(screen.getByLabelText("Por qué se ha perdido"), { target: { value: "Precio" } });
    fireEvent.click(screen.getByRole("button", { name: "Marcar como perdido" }));
    expect(h.guardarProyecto).toHaveBeenCalledWith({ id: "p1", estado: "perdido", motivo_perdido: "Precio" });
  });

  it("con solo «Ver» no hay botones para cambiar de paso", () => {
    render(<PasosProyecto proyecto={proyecto({ estado: "presupuesto" })} cliente={cliente} puedeEditar={false} />);
    expect(screen.queryByRole("button", { name: /Siguiente/ })).toBeNull();
  });
});

describe("presupuestos de proveedores", () => {
  it("compara Sedatec y F. Sola: el más barato, la diferencia y línea a línea", () => {
    const pp = (x: Record<string, unknown>) => ({ proyecto_id: "p1", partida: "vidrio", fecha: "2026-11-26", validez_dias: 15, condiciones: null, iva_pct: 21, total: null, elegido: false, notas: null, creado_en: "", ...x });
    h.presupuestosProveedor = [
      pp({ id: "a", proveedor_id: 8, numero: "267054", base: 1194.7, lineas: [{ ref: "V1", descripcion: "FSConfort", importe: 84.47 }, { ref: null, descripcion: "R.E. Kilos", importe: 107.37 }] }),
      pp({ id: "b", proveedor_id: 7, numero: "PR-2612626", base: 1068.63, elegido: true, lineas: [{ ref: "V1", descripcion: "Guardian", importe: 87.02 }] }),
    ];
    render(<ProveedoresProyecto proyecto={proyecto({})} puedeEditar />);
    const sedatec = screen.getByRole("article", { name: "Sedatec" });
    expect(within(sedatec).getByText("Más barato")).toBeTruthy();
    expect(within(sedatec).getByText("Elegido")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Proveedor 8" })).getByText(/126,07 € más caro \(11,8 %\)/)).toBeTruthy();
    const tabla = screen.getByRole("region", { name: "Comparativa línea a línea" });
    expect(within(tabla).getByText("V1")).toBeTruthy();
    expect(within(tabla).getByText("R.E. Kilos")).toBeTruthy();
  });
});

describe("chat", () => {
  it("manda la conversación a proyectos-chat y enseña la respuesta con sus fuentes", async () => {
    const invoke = h.invoke.mockResolvedValue({
      data: { respuesta: "En VBH greenteQ ventana, pág. 3.", fuentes: [{ titulo: "greenteQ ventana", proveedor: "VBH Iberia", pagina: 3, url: "https://vbh/v.pdf", uso_interno: false }] },
      error: null,
    } as never);
    const { ChatProyectos } = await import("../ChatProyectos");
    render(<ChatProyectos />);
    fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: "¿Manillas con llave?" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(await screen.findByText("En VBH greenteQ ventana, pág. 3.")).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith("proyectos-chat", { body: { mensajes: [{ rol: "usuario", texto: "¿Manillas con llave?" }] } });
    expect(screen.getByRole("link", { name: /VBH Iberia · greenteQ ventana, pág. 3/ }).getAttribute("href")).toBe("https://vbh/v.pdf#page=3");
  });

  it("los enlaces y la foto salen debajo de cada punto, no al final", async () => {
    const fuente = (ref: string, pagina: number, extra = {}) => ({ ref, catalogo_id: "vbh--ventana", titulo: "greenteQ ventana", proveedor: "VBH Iberia", pagina, url: "https://vbh/v.pdf", uso_interno: false, ...extra });
    h.invoke.mockResolvedValue({
      data: { respuesta: "- **Secustik** con llave [c1]\n  Para ventana.\n- **Cremona** [c2]", fuentes: [fuente("c1", 12, { foto: { marcar: ["Secustik"] } }), fuente("c2", 14)] },
      error: null,
    } as never);
    const { ChatProyectos } = await import("../ChatProyectos");
    render(<ChatProyectos />);
    fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: "Foto de la Secustik" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    const primero = (await screen.findByText("Secustik")).closest("li")!;
    expect(within(primero).getByRole("link", { name: /pág\. 12/ }).getAttribute("href")).toBe("https://vbh/v.pdf#page=12");
    expect(await within(primero).findByAltText("greenteQ ventana, página 12")).toBeTruthy();
    expect(primero.textContent).not.toContain("[c1]");
    const segundo = screen.getByText("Cremona").closest("li")!;
    expect(within(segundo).getByRole("link", { name: /pág\. 14/ })).toBeTruthy();
    expect(screen.queryByLabelText("Fuentes")).toBeNull();
  });

  it("guarda la conversación en el historial y la sigue guardando en la misma", async () => {
    h.conv.guardar.mockClear();
    h.invoke.mockResolvedValue({ data: { respuesta: "Hola.", fuentes: [] }, error: null } as never);
    const { ChatProyectos } = await import("../ChatProyectos");
    render(<ChatProyectos />);
    fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: "¿Manillas   VBH?" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(h.conv.guardar).toHaveBeenCalledTimes(1));
    // Cada mensaje se guarda con su hora (la que se enseña debajo de la burbuja).
    const hora = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);
    expect(h.conv.guardar).toHaveBeenLastCalledWith(null, [{ rol: "usuario", texto: "¿Manillas   VBH?", hora }, { rol: "asistente", texto: "Hola.", fuentes: [], hora }], "¿Manillas VBH?");
    fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: "¿Y con llave?" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(h.conv.guardar).toHaveBeenCalledTimes(2));
    expect((h.conv.guardar.mock.calls[1] as unknown[])[0]).toBe("conv-1");
    expect(((h.conv.guardar.mock.calls[1] as unknown[])[1] as unknown[]).length).toBe(4);
  });

  it("el historial abre una conversación anterior, la borra, y «Nueva conversación» no borra nada", async () => {
    h.conv.borrar.mockClear();
    h.conv.listar.mockResolvedValue([
      { id: "a", titulo: "Manillas VBH", actualizado_en: "2026-12-01T10:00:00Z" },
      { id: "b", titulo: "Laminado 4+4", actualizado_en: "2026-11-30T10:00:00Z" },
    ]);
    h.conv.cargar.mockResolvedValue([{ rol: "usuario", texto: "¿Manillas?" }, { rol: "asistente", texto: "Las Secustik.", fuentes: [] }]);
    const { ChatProyectos } = await import("../ChatProyectos");
    render(<ChatProyectos />);
    fireEvent.click(await screen.findByRole("button", { name: /Historial \(2\)/ }));
    fireEvent.click(screen.getByText("Manillas VBH"));
    expect(await screen.findByText("Las Secustik.")).toBeTruthy();
    expect(h.conv.cargar).toHaveBeenCalledWith("a");
    fireEvent.click(screen.getByRole("button", { name: "Nueva conversación" }));
    expect(screen.queryByText("Las Secustik.")).toBeNull();
    expect(h.conv.borrar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Historial/ }));
    fireEvent.click(screen.getByRole("button", { name: "Borrar «Laminado 4+4»" }));
    await waitFor(() => expect(h.conv.borrar).toHaveBeenCalledWith("b"));
    await waitFor(() => expect(screen.queryByText("Laminado 4+4")).toBeNull());
    h.conv.listar.mockResolvedValue([]);
  });

  it("no se rompe en navegadores donde scrollIntoView devuelve una promesa (Chrome reciente)", async () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as never;
    try {
      h.invoke.mockResolvedValue({ data: { respuesta: "Hola.", fuentes: [] }, error: null } as never);
      const { ChatProyectos } = await import("../ChatProyectos");
      render(<ChatProyectos />);
      fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: "¿Algo?" } });
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
      expect(await screen.findByText("Hola.")).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: "¿Otra?" } });
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
      await waitFor(() => expect(screen.getAllByText("Hola.")).toHaveLength(2));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
