/**
 * «Seguridad de Ventas» en los Ajustes de FactuGlass y ContaGlass (10/12/2026): solo el super admin; poner, cambiar y
 * quitar la contraseña extra, los minutos del cierre automático y el registro de accesos. Contraseñas inventadas.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  base: { hay_clave: false, abierto: true, minutos: 15, caduca: null as string | null, puede_configurar: true },
  accesos: [] as Record<string, unknown>[],
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
  confirmar: vi.fn(async () => true),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: h.rpc, auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } },
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/components/ui/confirmar", () => ({ confirmar: h.confirmar }));

import { SeguridadVentas } from "@/components/candado/SeguridadVentas";
import { reiniciarCandadoParaPruebas } from "@/lib/candadoVentas";

const NUEVA = "clave-de-prueba-1";
const llamadas = (nombre: string) => h.rpc.mock.calls.filter(([n]) => n === nombre).map(([, a]) => a);
const escribir = (etiqueta: string, valor: string) => fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: valor } });

beforeEach(() => {
  h.base = { hay_clave: false, abierto: true, minutos: 15, caduca: null, puede_configurar: true };
  h.accesos = [];
  h.rpc.mockReset();
  h.rpc.mockImplementation(async (nombre: string, args?: Record<string, unknown>) => {
    if (nombre === "candado_estado") return { data: { ...h.base }, error: null };
    if (nombre === "candado_poner_clave") {
      if (h.base.hay_clave && args?.p_actual !== NUEVA) return { data: { ok: false, motivo: "clave", quedan: 3 }, error: null };
      h.base.hay_clave = args?.p_nueva !== "";
      return { data: { ok: true }, error: null };
    }
    if (nombre === "candado_ajustar") {
      h.base.minutos = Number(args?.p_minutos);
      return { data: null, error: null };
    }
    if (nombre === "candado_accesos") return { data: h.accesos, error: null };
    return { data: null, error: null };
  });
  Object.values(h.toast).forEach((f) => f.mockClear());
  h.confirmar.mockClear();
  reiniciarCandadoParaPruebas();
});

describe("Seguridad de Ventas", () => {
  it("quien no es super admin no ve el apartado (ni pide el registro)", async () => {
    h.base.puede_configurar = false;
    const { container } = render(<SeguridadVentas />);
    await waitFor(() => expect(llamadas("candado_estado").length).toBe(1));
    expect(container).toBeEmptyDOMElement();
    expect(llamadas("candado_accesos")).toEqual([]);
  });

  it("sin contraseña: la pone, comprobando antes que las dos coincidan; vale cualquiera, también corta o con símbolos", async () => {
    render(<SeguridadVentas />);
    expect(await screen.findByRole("heading", { name: "Poner la contraseña" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Contraseña actual")).toBeNull();
    expect(screen.queryByLabelText("Cierre automático")).toBeNull();
    expect(screen.queryByText(/Al menos 8 caracteres/)).toBeNull();

    const CORTA = "ñ1 €";
    escribir("Contraseña nueva", CORTA);
    escribir("Repetir la nueva", `${CORTA}x`);
    fireEvent.click(screen.getByRole("button", { name: "Poner la contraseña" }));
    expect(h.toast.error).toHaveBeenLastCalledWith("Las dos contraseñas nuevas no coinciden.");
    expect(llamadas("candado_poner_clave")).toEqual([]);

    escribir("Repetir la nueva", CORTA);
    fireEvent.click(screen.getByRole("button", { name: "Poner la contraseña" }));
    expect(await screen.findByRole("heading", { name: "Cambiar la contraseña" })).toBeInTheDocument();
    // Tal cual se escribe: ni se recorta ni se le quitan los espacios.
    expect(llamadas("candado_poner_clave")).toEqual([{ p_nueva: CORTA, p_actual: null }]);
    expect(screen.getByLabelText("Contraseña nueva")).toHaveValue("");
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(h.toast.success).toHaveBeenCalledTimes(1);
  });

  it("si la base no deja guardarla, enseña el motivo y no da la contraseña por puesta", async () => {
    h.rpc.mockImplementation(async (nombre: string) =>
      nombre === "candado_estado" ? { data: { ...h.base }, error: null }
      : nombre === "candado_poner_clave" ? { data: null, error: { code: "21000", message: "DELETE requires a WHERE clause" } }
      : { data: [], error: null });
    render(<SeguridadVentas />);
    await screen.findByRole("heading", { name: "Poner la contraseña" });
    escribir("Contraseña nueva", NUEVA);
    escribir("Repetir la nueva", NUEVA);
    fireEvent.click(screen.getByRole("button", { name: "Poner la contraseña" }));
    await waitFor(() => expect(h.toast.error).toHaveBeenLastCalledWith("DELETE requires a WHERE clause"));
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Poner la contraseña" })).toBeInTheDocument();
  });

  it("con contraseña: para cambiarla o quitarla pide la actual, y deja elegir los minutos del cierre automático", async () => {
    h.base.hay_clave = true;
    render(<SeguridadVentas />);
    await screen.findByRole("heading", { name: "Cambiar la contraseña" });

    escribir("Contraseña actual", "no-es-esta");
    escribir("Contraseña nueva", "otra-clave-de-prueba");
    escribir("Repetir la nueva", "otra-clave-de-prueba");
    fireEvent.click(screen.getByRole("button", { name: "Cambiar la contraseña" }));
    await waitFor(() => expect(h.toast.error).toHaveBeenLastCalledWith("Contraseña incorrecta. Quedan 3 intentos."));

    fireEvent.change(screen.getByLabelText("Cierre automático"), { target: { value: "30" } });
    await waitFor(() => expect(llamadas("candado_ajustar")).toEqual([{ p_minutos: 30 }]));
    await waitFor(() => expect(screen.getByLabelText("Cierre automático")).toHaveValue("30"));

    escribir("Contraseña actual", NUEVA);
    fireEvent.click(screen.getByRole("button", { name: "Quitar la contraseña" }));
    expect(await screen.findByRole("heading", { name: "Poner la contraseña" })).toBeInTheDocument();
    expect(h.confirmar).toHaveBeenCalledTimes(1);
    expect(llamadas("candado_poner_clave").at(-1)).toEqual({ p_nueva: "", p_actual: NUEVA });
  });

  it("enseña el registro de accesos, con los fallos destacados y lo exportado", async () => {
    h.base.hay_clave = true;
    h.accesos = [
      { id: 3, en: "2026-12-10T19:05:00Z", email: "ana@cristaleria.test", evento: "exportacion", detalle: { que: "FactuGlass: Factura-A-12.pdf (descargado)" }, ip: "203.0.113.7", user_agent: "Navegador" },
      { id: 2, en: "2026-12-10T19:00:00Z", email: "ana@cristaleria.test", evento: "desbloqueo", detalle: {}, ip: "203.0.113.7", user_agent: "Navegador" },
      { id: 1, en: "2026-12-10T18:59:00Z", email: "ana@cristaleria.test", evento: "intento_fallido", detalle: {}, ip: null, user_agent: null },
    ];
    render(<SeguridadVentas />);
    const filas = within(await screen.findByRole("table")).getAllByRole("row").slice(1);
    expect(filas.map((f) => within(f).getAllByRole("cell")[2].textContent)).toEqual(["Exporta", "Abre Ventas", "Contraseña incorrecta"]);
    expect(within(filas[0]).getByText("FactuGlass: Factura-A-12.pdf (descargado)")).toBeInTheDocument();
    expect(within(filas[2]).getByText("Contraseña incorrecta")).toHaveClass("text-destructive");
    expect(llamadas("candado_accesos")).toEqual([{ p_limite: 50, p_antes: null }]);
    expect(screen.queryByRole("button", { name: "Ver más antiguos" })).toBeNull();
  });
});
