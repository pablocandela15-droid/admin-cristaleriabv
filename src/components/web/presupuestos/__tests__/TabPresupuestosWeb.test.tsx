/**
 * Web › Presupuestos: solo las solicitudes de la web (sin estados), con sus datos, y «Pasar a proyecto» (con «Editar» en
 * Proyectos): propone el nombre, dice si el cliente ya estaba, crea el proyecto y lo abre. Las ya pasadas enlazan a él.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { PresupuestoLista } from "@/hooks/usePresupuestos";
import { deLista, presupuestoDePrueba } from "@/hooks/__tests__/doblesPresupuestos";

const h = vi.hoisted(() => ({
  permisos: {} as Record<string, { view?: boolean; edit?: boolean }>,
  lista: [] as PresupuestoLista[],
  pasados: {} as Record<string, { id: string; numero: string; presupuesto_id: string }>,
  clientes: [] as { id: string; nombre: string; telefono: string | null; email: string | null }[],
  pasar: vi.fn(),
}));
vi.mock("@/hooks/useUserRole", () => ({
  useCanAccessSection: (s: string, t: "view" | "edit" = "view") => ({ canAccess: !!h.permisos[s]?.[t], loading: false }),
}));
vi.mock("@/hooks/usePresupuestos", () => ({
  usePresupuestos: () => ({ data: h.lista, isLoading: false, error: null, refetch: () => undefined }),
}));
vi.mock("@/hooks/usePasarAProyecto", () => ({
  useProyectosDeSolicitudes: () => ({ data: h.pasados }),
  usePasarAProyecto: () => ({ mutate: h.pasar, isPending: false }),
}));
vi.mock("@/hooks/useProyectos", () => ({ useClientes: () => ({ data: h.clientes, isLoading: false }) }));
vi.mock("@/components/ayuda/BotonAyuda", () => ({ BotonAyuda: () => null }));
vi.mock("@/components/web/InterruptorSeccionWeb", () => ({ InterruptorSeccionWeb: () => null }));

import { TabPresupuestosWeb } from "@/components/web/presupuestos/TabPresupuestosWeb";

function Donde() {
  const l = useLocation();
  return <p data-testid="donde">{l.pathname + l.search}</p>;
}
const montar = () =>
  render(
    <MemoryRouter initialEntries={["/web?tab=presupuestos"]}>
      <Routes>
        <Route path="/web" element={<TabPresupuestosWeb />} />
        <Route path="/proyectos" element={<Donde />} />
      </Routes>
    </MemoryRouter>,
  );

const ana = deLista(presupuestoDePrueba({ id: "p1", numero: "P-2026-0001", estado: "solicitud", origen: "web", cliente_nombre: "Ana López", cliente_telefono: "650066323", cliente_email: "ana@example.com" }), {
  precioWeb: 560,
  pedido: { descripcion: "Mampara a medida", detalle: "120 × 190 cm", categoria: "mamparas" },
});
const juan = deLista(presupuestoDePrueba({ id: "p2", numero: "P-2026-0002", estado: "borrador", origen: "web", cliente_nombre: "Juan Pérez", cliente_telefono: null }));

afterEach(() => {
  h.permisos = {};
  h.pasados = {};
  h.clientes = [];
  h.pasar.mockReset();
});

describe("Web › Presupuestos", () => {
  it("enseña todas las de la web sin filtros de estado, con lo pedido y el precio web; sin «Editar» en Proyectos no hay botón", () => {
    h.lista = [ana, juan];
    montar();
    expect(screen.getAllByTestId("presupuesto")).toHaveLength(2);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText(/Borradores|Enviados|Solicitudes/)).toBeNull();
    expect(screen.getByText("Ha pedido: Mampara a medida")).toBeInTheDocument();
    expect(screen.getByText(/560,00/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pasar a proyecto/ })).toBeNull();
  });

  it("busca por número, cliente o teléfono", () => {
    h.lista = [ana, juan];
    montar();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "juan" } });
    expect(screen.getAllByTestId("presupuesto")).toHaveLength(1);
    expect(screen.getByText("1 de 2 presupuestos")).toBeInTheDocument();
  });

  it("las ya pasadas enlazan a su proyecto en vez de dejar pasarlas otra vez", () => {
    h.lista = [ana];
    h.permisos = { proyectos: { view: true, edit: true } };
    h.pasados = { p1: { id: "proy-1", numero: "PR-2026-0004", presupuesto_id: "p1" } };
    montar();
    expect(screen.getByTestId("ver-proyecto")).toHaveTextContent("Ver proyecto PR-2026-0004");
    expect(screen.getByTestId("ver-proyecto")).toHaveAttribute("href", "/proyectos?id=proy-1");
    expect(screen.queryByRole("button", { name: /Pasar a proyecto/ })).toBeNull();
  });

  it("«Pasar a proyecto»: propone el nombre, usa el cliente que ya estaba, crea el proyecto y lo abre", () => {
    h.lista = [ana];
    h.permisos = { proyectos: { view: true, edit: true } };
    h.clientes = [{ id: "c9", nombre: "Ana (ya dada de alta)", telefono: "+34 650 06 63 23", email: null }];
    h.pasar.mockImplementation((_a, o: { onSuccess: (p: { id: string; numero: string }) => void }) => o.onSuccess({ id: "proy-9", numero: "PR-2026-0009" }));
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Pasar a proyecto/ }));
    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByLabelText("Nombre del proyecto")).toHaveValue("Mampara a medida · Ana López");
    expect(within(dialogo).getByTestId("cliente-del-proyecto")).toHaveTextContent("Ana (ya dada de alta)");
    fireEvent.click(within(dialogo).getByRole("button", { name: /Crear proyecto/ }));
    expect(h.pasar).toHaveBeenCalledWith(
      expect.objectContaining({ solicitud: ana, nombre: "Mampara a medida · Ana López", cliente: expect.objectContaining({ id: "c9" }) }),
      expect.anything(),
    );
    expect(screen.getByTestId("donde")).toHaveTextContent("/proyectos?id=proy-9");
  });

  it("si el cliente no estaba, avisa de que se da de alta", () => {
    h.lista = [juan];
    h.permisos = { proyectos: { view: true, edit: true } };
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Pasar a proyecto/ }));
    expect(screen.getByTestId("cliente-del-proyecto")).toHaveTextContent("Se da de alta el cliente Juan Pérez");
  });

  it("sin ninguna, lo dice", () => {
    h.lista = [];
    montar();
    expect(screen.getByTestId("sin-presupuestos")).toHaveTextContent("Aún no ha llegado ningún presupuesto desde la web.");
  });
});
