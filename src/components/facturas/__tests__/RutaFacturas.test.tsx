import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const h = vi.hoisted(() => ({ proyectos: true, apagados: [] as string[] }));
vi.mock("@/hooks/useUserRole", () => ({ useCanAccessSection: () => ({ canAccess: h.proyectos, loading: false }) }));
vi.mock("@/hooks/useAdminFeatureToggles", () => ({ useAdminFeatureToggles: () => ({ isEnabled: (k: string) => !h.apagados.includes(k), loading: false }) }));
vi.mock("@/components/PanelLayout", () => ({ CargandoContenido: () => <p>Cargando</p> }));

import { RutaFacturas } from "../RutaFacturas";

function Donde() {
  const l = useLocation();
  return <output data-testid="donde">{l.pathname + l.search}</output>;
}

const abrir = (ruta: string) =>
  render(
    <MemoryRouter initialEntries={[ruta]}>
      <Donde />
      <Routes>
        <Route path="/facturas" element={<RutaFacturas><p>Página de Facturas</p></RutaFacturas>} />
        <Route path="/proyectos" element={<p>Proyectos</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe("RutaFacturas", () => {
  beforeEach(() => {
    h.proyectos = true;
    h.apagados = [];
  });

  it("quien ve Proyectos va a su pestaña Facturas, conservando el enlace", () => {
    abrir("/facturas?tab=compras&doc=7");
    expect(screen.getByTestId("donde").textContent).toBe("/proyectos?tab=compras&doc=7&pestana=facturas");
  });

  it("quien solo tiene Facturas, o con Proyectos apagado, sigue en /facturas", () => {
    h.proyectos = false;
    abrir("/facturas?tab=cargar");
    expect(screen.getByText("Página de Facturas")).toBeTruthy();
    h.proyectos = true;
    h.apagados = ["proyectos"];
    abrir("/facturas");
    expect(screen.getAllByText("Página de Facturas").length).toBeGreaterThan(0);
  });
});
