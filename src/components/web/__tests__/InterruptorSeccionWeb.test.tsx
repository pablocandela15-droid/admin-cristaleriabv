/**
 * Interruptor de una sección de la web: enseña si está encendida, al cambiarlo guarda el bloque 'secciones' entero
 * (sin tocar la otra sección) y sin «Editar» en Web · Contenido no se puede tocar.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({ guardar: vi.fn(), contenido: {} as Record<string, unknown> }));
vi.mock("@/hooks/useWebContenido", () => ({
  useContenidoWeb: () => ({ data: h.contenido, isLoading: false }),
  useGuardarContenido: () => ({ mutate: h.guardar, isPending: false }),
}));

import { InterruptorSeccionWeb } from "@/components/web/InterruptorSeccionWeb";

afterEach(() => {
  h.guardar.mockReset();
  h.contenido = {};
});

describe("InterruptorSeccionWeb", () => {
  it("sin bloque guardado sale encendido y apagarlo guarda las dos secciones", () => {
    render(<InterruptorSeccionWeb seccion="chat" puedeEditar />);
    const sw = screen.getByRole("switch", { name: "Botón del chat en la web" });
    expect(sw).toBeChecked();
    fireEvent.click(sw);
    expect(h.guardar).toHaveBeenCalledWith({ clave: "secciones", valor: { chat: false, presupuestos: true }, aviso: "Botón del chat apagado" });
  });

  it("respeta lo guardado y no toca la otra sección", () => {
    h.contenido = { secciones: { chat: false, presupuestos: false } };
    render(<InterruptorSeccionWeb seccion="presupuestos" puedeEditar />);
    const sw = screen.getByRole("switch", { name: "Sección de presupuestos en la web" });
    expect(sw).not.toBeChecked();
    expect(screen.getByText(/va a Contacto/)).toBeInTheDocument();
    fireEvent.click(sw);
    expect(h.guardar).toHaveBeenCalledWith({ clave: "secciones", valor: { chat: false, presupuestos: true }, aviso: "Sección de presupuestos encendida" });
  });

  it("sin «Editar» en Contenido no se puede cambiar", () => {
    render(<InterruptorSeccionWeb seccion="chat" puedeEditar={false} />);
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByText(/hace falta «Editar» en Web · Contenido/)).toBeInTheDocument();
  });
});
