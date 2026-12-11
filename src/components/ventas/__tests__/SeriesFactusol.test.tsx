import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// La sección «Series de Factusol» de los ajustes, contra una base de mentira: qué enseña, qué pide confirmar y qué borra.
const m = vi.hoisted(() => ({
  datos: { current: null as unknown }, previsto: vi.fn(), tanda: vi.fn(), readmitir: vi.fn(), refrescar: vi.fn(), confirmar: vi.fn(),
  exito: vi.fn(), error: vi.fn(), info: vi.fn(),
}));
vi.mock("@/hooks/useVentas", () => ({
  useSeriesFactusol: () => ({ data: m.datos.current }), previstoSeriesFactusol: m.previsto, quitarTandaSeriesFactusol: m.tanda,
  readmitirSeriesFactusol: m.readmitir, useRefrescarVentas: () => m.refrescar,
}));
vi.mock("@/components/ui/confirmar", () => ({ confirmar: m.confirmar }));
vi.mock("sonner", () => ({ toast: { success: m.exito, error: m.error, info: m.info } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { SeriesFactusol } from "../SeriesFactusol";

const SERIES = [
  { serie: "1", presupuestos: 1839, albaranes: 653, facturas: 1944, lineas: 34398, cobros: 2177 },
  { serie: "8", presupuestos: 1, albaranes: 0, facturas: 0, lineas: 1, cobros: 0 },
  { serie: "9", presupuestos: 334, albaranes: 791, facturas: 1560, lineas: 8566, cobros: 2312 },
];
const PREVISTO = { series: ["1", "8"], documentos: 4437, presupuestos: 1840, albaranes: 653, facturas: 1944, lineas: 34399, cobros: 2177, bloqueados: 0 };

describe("Series de Factusol", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.datos.current = { series: SERIES, excluidas: [], puede_quitar: true };
    m.previsto.mockResolvedValue(PREVISTO);
    m.confirmar.mockResolvedValue(true);
    m.readmitir.mockResolvedValue(undefined);
  });

  it("sin nada importado de Factusol no sale", () => {
    m.datos.current = { series: [], excluidas: [], puede_quitar: true };
    const { container } = render(<SeriesFactusol />);
    expect(container.innerHTML).toBe("");
  });

  it("quien no es super admin ve lo que hay, sin casillas ni botón de quitar", () => {
    m.datos.current = { series: SERIES, excluidas: ["7"], puede_quitar: false };
    render(<SeriesFactusol />);
    expect(screen.getByText("1.944")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/solo lo puede hacer un super admin/)).toBeTruthy();
    expect(screen.getByText("La importación de Factusol no trae la serie 7.")).toBeTruthy();
  });

  it("marca las series, enseña las cifras exactas y solo borra al confirmar", async () => {
    const respuestas = [{ borrados: 300, quedan: 4137, bloqueados: 0 }, { borrados: 4137, quedan: 0, bloqueados: 0 }];
    m.tanda.mockImplementation(async () => respuestas.shift());
    render(<SeriesFactusol />);
    expect((screen.getByRole("button", { name: /Marca las series/ }) as HTMLButtonElement).disabled, "sin marcar nada no se puede pulsar").toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Quitar la serie 8" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Quitar la serie 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar las series 1 y 8…" }));
    await waitFor(() => expect(m.exito).toHaveBeenCalled());
    expect(m.previsto).toHaveBeenCalledWith(["1", "8"]);
    const pedido = m.confirmar.mock.calls[0][0] as { titulo: string; descripcion: string; accion: string };
    expect(pedido.titulo).toBe("Quitar las series 1 y 8 de FactuGlass");
    expect(pedido.accion).toBe("Borrar 4.437 documentos");
    expect(pedido.descripcion).toContain("4.437 documentos importados de Factusol");
    expect(m.tanda).toHaveBeenCalledTimes(2);
    expect(m.tanda.mock.calls[0][0]).toEqual(["1", "8"]);
    expect(m.exito.mock.calls[0][0]).toBe("4.437 documentos borrados de las series 1 y 8.");
    expect(m.refrescar).toHaveBeenCalled();
  });

  it("si se cancela la confirmación no se borra nada", async () => {
    m.confirmar.mockResolvedValue(false);
    render(<SeriesFactusol />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Quitar la serie 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar la serie 1…" }));
    await waitFor(() => expect(m.confirmar).toHaveBeenCalled());
    await waitFor(() => expect(m.refrescar).toHaveBeenCalled());
    expect(m.tanda).not.toHaveBeenCalled();
    expect(m.exito).not.toHaveBeenCalled();
  });

  it("si no queda nada que quitar lo dice y no pregunta", async () => {
    m.previsto.mockResolvedValue({ ...PREVISTO, documentos: 0, bloqueados: 3 });
    render(<SeriesFactusol />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Quitar la serie 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar la serie 1…" }));
    await waitFor(() => expect(m.info).toHaveBeenCalled());
    expect(m.confirmar).not.toHaveBeenCalled();
    expect(m.tanda).not.toHaveBeenCalled();
  });

  it("un fallo a medias se enseña y dice que se puede seguir", async () => {
    m.tanda.mockRejectedValue(new Error("Solo un super admin puede quitar series importadas."));
    render(<SeriesFactusol />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Quitar la serie 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar la serie 1…" }));
    await waitFor(() => expect(m.error).toHaveBeenCalled());
    expect(m.error.mock.calls[0][0]).toMatch(/super admin.*vuelve a pulsar para seguir/s);
  });

  it("una serie quitada se puede volver a admitir, con confirmación", async () => {
    m.datos.current = { series: SERIES.slice(2), excluidas: ["1", "8"], puede_quitar: true };
    render(<SeriesFactusol />);
    expect(screen.getByText("La importación de Factusol no trae las series 1 y 8.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Volver a admitir la serie 8" }));
    await waitFor(() => expect(m.readmitir).toHaveBeenCalledWith(["8"]));
    expect((m.confirmar.mock.calls[0][0] as { destructiva?: boolean }).destructiva).toBe(false);
  });
});
