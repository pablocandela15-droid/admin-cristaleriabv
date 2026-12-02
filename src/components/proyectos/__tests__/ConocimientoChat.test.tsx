import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({
  listar: vi.fn(),
  importar: vi.fn(),
  quitar: vi.fn(async () => {}),
  confirmar: vi.fn(async () => true),
}));
vi.mock("@/lib/proyectos/conocimiento", async () => ({
  agruparPorProveedor: (await vi.importActual<typeof import("@/lib/proyectos/conocimiento")>("@/lib/proyectos/conocimiento")).agruparPorProveedor,
  listarCatalogos: h.listar,
  importarTexto: h.importar,
  quitarCatalogo: h.quitar,
}));
vi.mock("@/components/ui/confirmar", () => ({ confirmar: h.confirmar }));

const cat = (catalogo_id: string, proveedor: string, titulo: string, paginas: number, uso_interno = false) =>
  ({ catalogo_id, proveedor, titulo, url: `https://x/${catalogo_id}.pdf`, uso_interno, paginas, actualizado: null });

import { ConocimientoChat } from "../ConocimientoChat";

describe("ConocimientoChat", () => {
  beforeEach(() => {
    h.listar.mockResolvedValue([
      cat("vbh--ventana", "VBH Iberia", "greenteQ ventana", 30),
      cat("aramar--tarifa", "Aramar", "Tarifa personalizada 2026", 80, true),
      cat("aramar--catalogo", "Aramar", "Catálogo 6.0", 76),
    ]);
  });

  it("lista los proveedores y al pulsar uno despliega sus catálogos", async () => {
    render(<ConocimientoChat puedeEditar={false} />);
    const proveedores = await screen.findByRole("list", { name: "Proveedores" });
    const botones = within(proveedores).getAllByRole("button");
    expect(botones.map((b) => b.textContent)).toEqual(["Aramar2 catálogos · 156 págs.", "VBH Iberia1 catálogo · 30 págs."]);
    expect(screen.queryByText("Catálogo 6.0")).toBeNull();
    fireEvent.click(botones[0]);
    const lista = screen.getByRole("list", { name: "Catálogos de Aramar" });
    expect(within(lista).getByRole("link", { name: "Catálogo 6.0" }).getAttribute("href")).toBe("https://x/aramar--catalogo.pdf");
    expect(within(lista).getByText("uso interno")).toBeTruthy();
    expect(screen.getByText(/2 proveedores · 3 catálogos y tarifas · 186 páginas/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Importar/ })).toBeNull();
  });

  it("quien edita importa textos .md y quita catálogos", async () => {
    h.importar.mockResolvedValue({ titulo: "Tarifa persianas", paginas: 20 });
    render(<ConocimientoChat puedeEditar />);
    await screen.findByRole("list", { name: "Proveedores" });
    const fichero = new File(["---\nid: x--y\n---\n"], "tarifa.md", { type: "text/markdown" });
    fireEvent.change(screen.getByLabelText("Textos de catálogo"), { target: { files: [fichero] } });
    expect(await screen.findByText("Importado: Tarifa persianas (20 págs.).")).toBeTruthy();
    expect(h.importar).toHaveBeenCalledWith("---\nid: x--y\n---\n");
    fireEvent.click(screen.getByRole("button", { name: /VBH Iberia/ }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar «greenteQ ventana»" }));
    await waitFor(() => expect(h.quitar).toHaveBeenCalledWith("vbh--ventana"));
  });
});
