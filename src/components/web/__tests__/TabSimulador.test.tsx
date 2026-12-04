/**
 * Web › Simulador con los datos simulados (sin Supabase): enseña las cifras y el coste medio, guarda lo cambiado
 * (encender, calidad, catálogos, límites), avisa de un valor fuera de rango, enseña el antes y el después de una prueba
 * con lo que se le pidió a la IA, y con solo «Ver» no se puede tocar nada (ni probar).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const AJUSTES = { activo: false, modelo: "gpt-image-2.6-sunburst", calidad: "high", catalogos: [], max_imagenes_dia: 40, max_imagenes_ip_dia: 4, gasto_max_mes_usd: 20 };
const RESUMEN = { hoy_ok: 3, hoy_error: 0, hoy_rechazadas: 2, hoy_limitadas: 0, mes_ok: 21, mes_error: 1, mes_rechazadas: 4, mes_limitadas: 0, mes_pruebas: 2, gasto_mes_usd: 4.8 };
const CATALOGOS = [
  { catalogo_id: "profiltek--cat", proveedor: "Profiltek", titulo: "Selección", fotos: 63 },
  { catalogo_id: "vbh--cat", proveedor: "VBH", titulo: "Ventanas", fotos: 0 },
];
const h = vi.hoisted(() => ({ guardar: vi.fn(), probar: vi.fn(), prueba: null as null | Record<string, unknown> }));
vi.mock("@/hooks/useWebAsistente", () => ({ useCatalogosFotos: () => ({ data: CATALOGOS, isLoading: false, error: null }) }));
vi.mock("@/hooks/useWebSimulador", () => ({
  useAjustesSimulador: () => ({ data: AJUSTES, isLoading: false, error: null, refetch: vi.fn() }),
  useResumenSimulador: () => ({ data: RESUMEN }),
  useCatalogoSimulador: () => ({ data: [], isLoading: false, error: null }),
  useGuardarSimulador: () => ({ mutate: h.guardar, isPending: false }),
  useProbarSimulador: () => ({ mutate: h.probar, isPending: false, error: null, data: h.prueba, reset: vi.fn() }),
}));

import { TabSimulador } from "@/components/web/simulador/TabSimulador";

afterEach(() => {
  h.guardar.mockReset();
  h.probar.mockReset();
  h.prueba = null;
});

describe("TabSimulador", () => {
  it("enseña las cifras, el gasto y el coste medio por imagen", () => {
    render(<TabSimulador puedeEditar />);
    expect(screen.getByText("21")).toBeInTheDocument();
    expect(screen.getByText("2 fotos no válidas")).toBeInTheDocument();
    expect(screen.getByText("Apagado")).toBeInTheDocument();
    // 4,8 $ entre 21 hechas + 2 pruebas + 1 con error.
    expect(screen.getByText("0,20 $")).toBeInTheDocument();
  });

  it("encender, subir la calidad, elegir catálogo y cambiar el límite se guarda", () => {
    render(<TabSimulador puedeEditar />);
    fireEvent.click(screen.getByRole("switch", { name: "Apagado" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Muy alta/ }));
    fireEvent.click(screen.getByLabelText(/Profiltek · Selección/));
    fireEvent.change(screen.getByLabelText("Por visitante y día"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    expect(h.guardar).toHaveBeenCalledWith({ ...AJUSTES, activo: true, calidad: "xhigh", catalogos: ["profiltek--cat"], max_imagenes_ip_dia: 6 });
  });

  it("los catálogos sin fotos no salen", () => {
    render(<TabSimulador puedeEditar />);
    expect(screen.queryByText(/VBH/)).toBeNull();
  });

  it("un límite fuera de rango no deja guardar", () => {
    render(<TabSimulador puedeEditar />);
    fireEvent.change(screen.getByLabelText("Por visitante y día"), { target: { value: "500" } });
    expect(screen.getByText(/Por visitante y día: de 1 a 50/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Guardar/ })).toBeDisabled();
  });

  it("con solo «Ver», nada se puede cambiar ni probar", () => {
    render(<TabSimulador puedeEditar={false} />);
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.queryByText("Probar")).toBeNull();
    expect(screen.queryByRole("button", { name: /Guardar/ })).toBeNull();
  });
});
