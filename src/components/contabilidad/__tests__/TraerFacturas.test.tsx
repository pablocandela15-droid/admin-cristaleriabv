import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FacturaPendiente } from "@/lib/contabilidad/tipos";

const h = vi.hoisted(() => ({
  filas: [] as unknown[],
  pendientes: vi.fn(),
  proponer: vi.fn(),
  contabilizar: vi.fn(),
  cobros: vi.fn(),
}));

vi.mock("@/hooks/useContabilidad", () => ({
  useFacturasPendientes: (f: unknown) => { h.pendientes(f); return { data: h.filas, isLoading: false, isFetching: false, error: null }; },
  useProponerCuentasIA: () => ({ mutateAsync: h.proponer, isPending: false }),
  useContabilizarFacturas: () => ({ mutateAsync: h.contabilizar, isPending: false }),
  useTraspasarVentas: () => ({ mutateAsync: h.cobros, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { TraerFacturas } from "../TraerFacturas";

const fila = (x: Partial<FacturaPendiente>): FacturaPendiente => ({
  id: "1", fecha: "2026-03-01", numero: "V-100", tercero: "Vidrios del Sur SL", nif: "B11111111", base: 1000, iva: 210, retencion: 0, total: 1210, verificada: true,
  ya_contabilizada: false, cuenta_tercero: null, cuenta_tercero_nombre: null, tercero_nuevo: true, raiz_tercero: "400", cuenta_gasto: "600", cuenta_gasto_nombre: "Compras de mercaderías",
  origen_propuesta: "ajustes", motivo: "La de compras de Ajustes.", resumen: null, ...x,
});

describe("TraerFacturas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.filas = [
      fila({ resumen: "Vidrio laminar 3+3" }),
      fila({ id: "2", numero: "L-7", tercero: "Eléctrica Levante SA", cuenta_tercero: "41000077", cuenta_tercero_nombre: "Eléctrica Levante SA", tercero_nuevo: false,
        cuenta_gasto: "62800001", cuenta_gasto_nombre: "Electricidad", origen_propuesta: "historial", motivo: "La más usada con este proveedor en la contabilidad." }),
      fila({ id: "3", numero: "L-6", ya_contabilizada: true }),
    ];
    h.contabilizar.mockResolvedValue({ facturas: 1, omitidos: [] });
    h.proponer.mockResolvedValue(1);
  });

  it("lista las facturas por contabilizar con sus cuentas y de dónde salen; las ya contabilizadas, escondidas", () => {
    render(<TraerFacturas ejercicio={2026} onCerrar={() => {}} />);
    expect(screen.getByText("V-100")).toBeInTheDocument();
    expect(screen.getByText("Vidrio laminar 3+3")).toBeInTheDocument();
    expect(screen.getByLabelText("Cuenta de gasto de la factura L-7")).toHaveValue("62800001");
    expect(screen.getByText("Historial")).toBeInTheDocument();
    expect(screen.getByText("Ajustes")).toBeInTheDocument();
    expect(screen.queryByText("L-6")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Enseñar las 1 que ya están/));
    expect(screen.getByText("L-6")).toBeInTheDocument();
    expect(h.pendientes).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: "recibidas" }));
  });

  it("sin marcar ninguna, la IA va a las que solo tienen la cuenta de Ajustes", async () => {
    render(<TraerFacturas ejercicio={2026} onCerrar={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Proponer con IA las que van con Ajustes \(1\)/ }));
    await waitFor(() => expect(h.proponer).toHaveBeenCalledWith({ tipo: "recibida", ids: ["1"] }));
  });

  it("contabiliza las marcadas con las cuentas de la lista o las cambiadas a mano", async () => {
    render(<TraerFacturas ejercicio={2026} onCerrar={() => {}} />);
    fireEvent.click(screen.getByLabelText("Marcar la factura V-100"));
    fireEvent.click(screen.getByLabelText("Marcar la factura L-7"));
    fireEvent.change(screen.getByLabelText("Cuenta de gasto de la factura V-100"), { target: { value: "602" } });
    expect(screen.getByText("A mano")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Contabilizar 2/ }));
    await waitFor(() => expect(h.contabilizar).toHaveBeenCalledWith([
      { tipo: "recibida", id: "1", cuenta_tercero: "400", cuenta_gasto: "602" },
      { tipo: "recibida", id: "2", cuenta_tercero: "41000077", cuenta_gasto: "62800001" },
    ]));
  });

  it("no deja contabilizar con una cuenta de gasto que no toca", async () => {
    render(<TraerFacturas ejercicio={2026} onCerrar={() => {}} />);
    fireEvent.click(screen.getByLabelText("Marcar la factura V-100"));
    fireEvent.change(screen.getByLabelText("Cuenta de gasto de la factura V-100"), { target: { value: "477" } });
    fireEvent.click(screen.getByRole("button", { name: /Contabilizar 1/ }));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.contabilizar).not.toHaveBeenCalled();
  });

  it("en las emitidas, la cuenta de ventas vacía es la de Ajustes y se pueden pasar los cobros", async () => {
    h.filas = [fila({ id: "u-1", numero: "A-2026-0001", tercero: "Carpintería Sol SL", cuenta_gasto: undefined, cuenta_ventas: null, raiz_tercero: "430" })];
    render(<TraerFacturas ejercicio={2026} onCerrar={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Emitidas (FactuGlass)" }));
    expect(h.pendientes).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: "emitidas" }));
    fireEvent.click(screen.getByLabelText("Marcar la factura A-2026-0001"));
    fireEvent.click(screen.getByRole("button", { name: /Contabilizar 1/ }));
    await waitFor(() => expect(h.contabilizar).toHaveBeenCalledWith([{ tipo: "emitida", id: "u-1", cuenta_ventas: null }]));
    h.cobros.mockResolvedValue({ facturas: 0, cobros: 2, omitidos: [] });
    fireEvent.click(screen.getByRole("button", { name: "Pasar también los cobros de estas fechas" }));
    await waitFor(() => expect(h.cobros).toHaveBeenCalledWith(expect.objectContaining({ facturas: false, cobros: true })));
  });
});
