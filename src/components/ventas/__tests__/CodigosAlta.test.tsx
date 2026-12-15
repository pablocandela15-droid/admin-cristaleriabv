import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// Código de cliente y de artículo al darlos de alta: puesto a mano o, si se deja vacío, el siguiente libre.
const m = vi.hoisted(() => ({
  guardarCliente: vi.fn(), guardarArticulo: vi.fn(), siguiente: vi.fn(), exito: vi.fn(), error: vi.fn(),
}));
vi.mock("@/hooks/useVentas", () => ({
  useGuardarClienteVentas: () => ({ mutateAsync: m.guardarCliente, isPending: false }),
  useGuardarArticulo: () => ({ mutateAsync: m.guardarArticulo, isPending: false }),
  useBorrarArticulo: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFormasPago: () => ({ data: [] }),
  useConfigVentas: () => ({ data: undefined }),
  useSiguienteCodigo: (que: string) => ({ data: que === "cliente" ? "1235" : "901" }),
  siguienteCodigo: m.siguiente,
  useClientesVentas: () => ({ data: { filas: [], total: 0 } }),
  useArticulos: () => ({ data: { filas: [], total: 0 } }),
  useFamilias: () => ({ data: [] }),
  useGuardarFamilia: () => ({ mutateAsync: vi.fn(), isPending: false }),
  POR_PAGINA: 50,
}));
vi.mock("@/hooks/useContabilidad", () => ({ useConfigConta: () => ({ data: null }) }));
vi.mock("sonner", () => ({ toast: { success: m.exito, error: m.error } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { DialogoClienteVentas } from "../ClientesVentas";
import { ArticulosVentas } from "../ArticulosVentas";

const nada = () => {};

describe("Códigos al dar de alta", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.guardarCliente.mockImplementation(async (c) => ({ id: "c1", ...c }));
    m.guardarArticulo.mockResolvedValue(undefined);
  });

  it("un cliente nuevo con el código vacío se guarda con el siguiente libre", async () => {
    m.siguiente.mockResolvedValue("1235");
    const guardado = vi.fn();
    render(<DialogoClienteVentas nombreInicial="Cristales Pérez" puedeEditar onCerrar={nada} onGuardado={guardado} />);
    expect((screen.getByLabelText("Código") as HTMLInputElement).placeholder).toBe("1235");
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(guardado).toHaveBeenCalled());
    expect(m.siguiente).toHaveBeenCalledWith("cliente");
    expect(m.guardarCliente.mock.calls[0][0]).toMatchObject({ codigo: 1235, nombre: "Cristales Pérez" });
    expect(m.exito).toHaveBeenCalledWith("Cliente guardado con el código 1235.");
  });

  it("si se pone el código, va ese (y solo números)", async () => {
    render(<DialogoClienteVentas nombreInicial="Ana" puedeEditar onCerrar={nada} onGuardado={nada} />);
    fireEvent.change(screen.getByLabelText("Código"), { target: { value: "7a7" } });
    expect((screen.getByLabelText("Código") as HTMLInputElement).value).toBe("77");
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(m.guardarCliente).toHaveBeenCalled());
    expect(m.siguiente).not.toHaveBeenCalled();
    expect(m.guardarCliente.mock.calls[0][0].codigo).toBe(77);
  });

  it("si otro coge el código a la vez, se pide el siguiente", async () => {
    m.siguiente.mockResolvedValueOnce("10").mockResolvedValueOnce("11");
    m.guardarCliente.mockRejectedValueOnce(new Error("Ya hay un cliente con ese código."));
    const guardado = vi.fn();
    render(<DialogoClienteVentas nombreInicial="Ana" puedeEditar onCerrar={nada} onGuardado={guardado} />);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(guardado).toHaveBeenCalled());
    expect(m.guardarCliente.mock.calls.map((c) => c[0].codigo)).toEqual([10, 11]);
  });

  it("el código que trajo Factusol no se cambia ni se vuelve a mandar", async () => {
    const cliente = { id: "c9", codigo: 43, importado_de: "factusol", nombre: "De Factusol", regimen_iva: "general", activo: true, en_proyectos: false,
      recargo_equivalencia: false, retencion_pct: 0, descuento_pct: 0 } as unknown as Parameters<typeof DialogoClienteVentas>[0]["cliente"];
    render(<DialogoClienteVentas cliente={cliente} puedeEditar onCerrar={nada} onGuardado={nada} />);
    expect((screen.getByLabelText("Código") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(m.guardarCliente).toHaveBeenCalled());
    expect("codigo" in m.guardarCliente.mock.calls[0][0]).toBe(false);
  });

  it("un artículo nuevo con el código vacío se guarda con el siguiente libre", async () => {
    m.siguiente.mockResolvedValue("901");
    render(<ArticulosVentas puedeEditar />);
    fireEvent.click(screen.getByRole("button", { name: /Nuevo artículo/ }));
    expect((screen.getByLabelText("Código") as HTMLInputElement).placeholder).toBe("901");
    fireEvent.change(screen.getByLabelText("Descripción"), { target: { value: "Vidrio 6 mm" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(m.guardarArticulo).toHaveBeenCalled());
    expect(m.siguiente).toHaveBeenCalledWith("articulo");
    expect(m.guardarArticulo.mock.calls[0][0]).toMatchObject({ codigo: "901", descripcion: "Vidrio 6 mm" });
  });
});
