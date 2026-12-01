import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { confirmar } from "@/components/ui/confirmar";

describe("confirmar (ventana de confirmación del panel)", () => {
  it("abre una ventana con título, texto y botones; «Eliminar» devuelve true", async () => {
    let respuesta: Promise<boolean>;
    act(() => { respuesta = confirmar({ titulo: "Quitar línea", descripcion: "¿Quitar «Mampara» del presupuesto?", accion: "Quitar" }); });
    const ventana = await screen.findByRole("alertdialog");
    expect(ventana).toHaveTextContent("Quitar línea");
    expect(ventana).toHaveTextContent("¿Quitar «Mampara» del presupuesto?");
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    await expect(respuesta!).resolves.toBe(true);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("«Cancelar» y Escape devuelven false", async () => {
    let r1: Promise<boolean>;
    act(() => { r1 = confirmar({ titulo: "Borrar proyecto" }); });
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    await expect(r1!).resolves.toBe(false);

    let r2: Promise<boolean>;
    act(() => { r2 = confirmar({ titulo: "Borrar proyecto" }); });
    fireEvent.keyDown(await screen.findByRole("alertdialog"), { key: "Escape" });
    await expect(r2!).resolves.toBe(false);
  });

  it("dos a la vez salen una detrás de otra y cada una recibe su respuesta", async () => {
    let a: Promise<boolean>, b: Promise<boolean>;
    act(() => { a = confirmar({ titulo: "Primera" }); b = confirmar({ titulo: "Segunda" }); });
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Primera");
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    await expect(a!).resolves.toBe(true);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Segunda");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await expect(b!).resolves.toBe(false);
  });
});
