import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

// La lista de presupuestos/albaranes/facturas contra hooks de mentira: filtros de los títulos, elegir arrastrando y
// la barra de totales de abajo.
const m = vi.hoisted(() => ({ filtros: [] as unknown[], abrir: vi.fn(), convertir: vi.fn() }));
const FILAS = [
  { id: "1", tipo: "factura", serie: "F", ejercicio: 2026, numero: 3, fecha: "2026-03-01", estado: "emitida", cliente_id: null, cliente_nombre: "Ana", cliente_codigo: "430", cliente_nif: "", total: 121, base_imponible: 100, cobrado: 0, estado_cobro: "pendiente", origen: "panel", referencia: null, rectifica_id: null },
  { id: "2", tipo: "factura", serie: "F", ejercicio: 2026, numero: 2, fecha: "2026-02-01", estado: "emitida", cliente_id: null, cliente_nombre: "Bea", cliente_nif: "", total: 242, base_imponible: 200, cobrado: 0, estado_cobro: "pendiente", origen: "panel", referencia: null, rectifica_id: null },
  { id: "3", tipo: "factura", serie: "F", ejercicio: 2026, numero: 1, fecha: "2026-01-01", estado: "emitida", cliente_id: null, cliente_nombre: "Carlos", cliente_nif: "", total: 60.5, base_imponible: 50, cobrado: 0, estado_cobro: "pendiente", origen: "panel", referencia: null, rectifica_id: null },
];
vi.mock("@/hooks/useVentas", () => ({
  useDocumentos: (f: unknown) => { m.filtros.push(f); return { data: { filas: FILAS, total: FILAS.length }, isLoading: false, isFetching: false, error: null }; },
  useTotalesDocumentos: () => ({ data: { documentos: 1520, total: 98765.43, base_imponible: 81624.32, anulados: 2 } }),
  useConvertir: () => ({ mutateAsync: m.convertir, isPending: false }),
  POR_PAGINA: 50,
}));
vi.mock("@/hooks/useContabilidad", () => ({ useTraspasados: () => ({ data: {} }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { DocumentosVentas } from "../DocumentosVentas";

const pintar = () => render(<DocumentosVentas tipo="factura" ejercicios={[2026]} puedeEditar onAbrir={m.abrir} onNuevo={() => {}} />);
const fila = (nombre: string) => screen.getByText(nombre).closest("tr")!;
const barra = () => screen.getByRole("status", { name: "Totales" });

describe("lista de documentos de venta", () => {
  beforeEach(() => { vi.clearAllMocks(); m.filtros = []; });

  it("abajo, el número de documentos y el total de todo lo filtrado (no solo de la página)", () => {
    pintar();
    const b = barra();
    expect(b).toHaveTextContent("1520 facturas");
    expect(b).toHaveTextContent(/Total: 98\.765,43/);
    expect(b).toHaveTextContent(/2 anuladas, sin sumar/);
  });

  it("muestra el código de cliente en su columna, y un guion si el cliente no tiene", () => {
    pintar();
    expect(screen.getByRole("columnheader", { name: "Cód. cliente" })).toBeInTheDocument();
    const celdas = within(fila("Ana")).getAllByRole("cell").map((c) => c.textContent);
    expect(celdas).toContain("430");
    expect(within(fila("Bea")).getAllByRole("cell").map((c) => c.textContent)).toContain("—");
  });

  /** Mueve el ratón (pulsado) hasta encima de una fila: la lista la busca por posición. */
  const pasarA = (tr: HTMLElement, y: number) => {
    document.elementFromPoint = () => tr;
    fireEvent.mouseMove(window, { clientX: 50, clientY: y });
  };

  it("arrastrar con el ratón elige el tramo de filas y suma lo elegido; un clic sin arrastrar abre", () => {
    pintar();
    fireEvent.mouseDown(fila("Ana"), { button: 0, clientX: 50, clientY: 10 });
    pasarA(fila("Bea"), 40);
    pasarA(fila("Carlos"), 80);
    fireEvent.mouseUp(window);
    fireEvent.click(fila("Carlos"));
    expect(m.abrir).not.toHaveBeenCalled();
    expect(fila("Ana")).toHaveAttribute("aria-selected", "true");
    expect(fila("Carlos")).toHaveAttribute("aria-selected", "true");
    expect(barra()).toHaveTextContent("3 facturas elegidas");
    expect(barra()).toHaveTextContent(/Suma: 423,50/);

    fireEvent.click(within(barra()).getByRole("button", { name: /Quitar selección/ }));
    fireEvent.mouseDown(fila("Bea"), { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.click(fila("Bea"));
    expect(m.abrir).toHaveBeenCalledWith("2");
  });

  it("también se arrastra empezando en las casillas, y Mayús+clic elige desde la última fila pulsada", () => {
    pintar();
    const casilla = (n: string) => within(fila(n)).getByRole("checkbox");
    fireEvent.mouseDown(casilla("Ana"), { button: 0, clientX: 10, clientY: 10 });
    pasarA(fila("Bea"), 40);
    fireEvent.mouseUp(window);
    fireEvent.click(casilla("Bea"));
    expect(barra()).toHaveTextContent("2 facturas elegidas");
    expect(casilla("Carlos")).not.toBeChecked();

    fireEvent.click(within(barra()).getByRole("button", { name: /Quitar selección/ }));
    fireEvent.click(casilla("Ana"));
    fireEvent.click(casilla("Carlos"), { shiftKey: true });
    expect(barra()).toHaveTextContent("3 facturas elegidas");
    expect(m.abrir).not.toHaveBeenCalled();
  });

  it("los títulos ordenan y filtran", () => {
    pintar();
    fireEvent.click(screen.getByRole("button", { name: /Ordenar y filtrar por total/ }));
    fireEvent.click(screen.getByRole("button", { name: "Total: de mayor a menor" }));
    expect(m.filtros.at(-1)).toMatchObject({ orden: { campo: "total", asc: false } });
    fireEvent.click(screen.getByRole("button", { name: /Ordenar y filtrar por estado/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Sin cobrar del todo" }));
    expect(m.filtros.at(-1)).toMatchObject({ estado: "sin_cobrar", pagina: 0 });
    expect(screen.getByText(/Filtrando por estado/)).toBeInTheDocument();
  });
});
