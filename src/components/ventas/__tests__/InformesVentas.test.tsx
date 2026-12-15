import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

// La pestaña Informes contra hooks de mentira: agrupado por cliente con sus totales, lista por facturas y abrir una.
const m = vi.hoisted(() => ({ filtros: [] as unknown[], abrir: vi.fn() }));
vi.mock("@/hooks/useVentas", async () => {
  const { filaDeFactura } = await import("@/lib/ventas/informes");
  const f = (id: string, numero: number, codigo: number | null, nombre: string, total: number, cobrado: number) =>
    filaDeFactura({ id, serie: "A", ejercicio: 2026, numero, fecha: "2026-11-0" + numero, origen: "panel", cliente_id: codigo ? `c${codigo}` : null,
      cliente_nombre: nombre, total, cobrado, cliente: codigo ? { codigo } : null, cobros: cobrado ? [{ fecha: "2026-12-02" }] : [] });
  const FILAS = [f("1", 1, 2, "HIERROS JATIVA", 1000, 400), f("2", 2, 43, "SUMIGLASS", 465.97, 0), f("3", 3, 2, "HIERROS JATIVA", 200, 0)];
  return {
    useExtracto: (filtro: unknown) => { m.filtros.push(filtro); return { data: FILAS, isLoading: false, isFetching: false, error: null }; },
    useConfigVentas: () => ({ data: { razon_social: "CRISTALERIA BAIX VINALOPO S.L." } }),
    buscarClientes: async () => [],
  };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { InformesVentas } from "../InformesVentas";

describe("FactuGlass › Informes", () => {
  beforeEach(() => { vi.clearAllMocks(); m.filtros = []; });

  it("por cliente: cada cliente con su código, sus facturas y sus totales; y los generales", () => {
    render(<InformesVentas onAbrir={m.abrir} />);
    expect(screen.getByText("Cliente: 2 - HIERROS JATIVA")).toBeInTheDocument();
    expect(screen.getByText("Cliente: 43 - SUMIGLASS")).toBeInTheDocument();
    expect(screen.getByText(/3 facturas de 2 clientes/)).toHaveTextContent(/Pendiente 1\.265,97/);
    const totalesJativa = screen.getAllByText("Totales del cliente")[0].closest("tr")!;
    expect(totalesJativa).toHaveTextContent(/1\.200,00/);
    expect(totalesJativa).toHaveTextContent(/800,00/);
    fireEvent.click(screen.getByText("A-2026-0002"));
    expect(m.abrir).toHaveBeenCalledWith("2");
    expect(m.abrir).toHaveBeenCalledTimes(1);
  });

  it("por facturas: una sola lista con el cliente en cada fila; el filtro pide solo lo pendiente del año", () => {
    render(<InformesVentas onAbrir={m.abrir} />);
    fireEvent.change(screen.getByLabelText("Extracto"), { target: { value: "factura" } });
    expect(screen.queryByText(/^Cliente: /)).not.toBeInTheDocument();
    expect(screen.getAllByText("2 - HIERROS JATIVA")).toHaveLength(2);
    expect(m.filtros.at(-1)).toMatchObject({ cliente_id: null, soloPendientes: true });
  });
});
