/**
 * Candado de «Ventas» (10/12/2026): el desplegable del menú que pide la contraseña extra y despliega FactuGlass y
 * ContaGlass, la puerta de sus páginas, el cierre automático por inactividad y los textos del registro de accesos.
 * La base de datos (quién abre de verdad) se prueba en scripts/test-candado-ventas.mjs. Las contraseñas son inventadas.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  /** Lo que guarda «la base» de mentira. */
  base: { hay_clave: true, abierto: false, minutos: 15, caduca: null as string | null, puede_configurar: false },
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: h.rpc, auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } },
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ signOut: vi.fn(), user: { id: "u-1", email: "laura@cristaleria.test" } }) }));
vi.mock("@/hooks/useUserRole", async (original) => ({
  ...(await original<typeof import("@/hooks/useUserRole")>()),
  useUserRole: () => ({ isAdmin: true, role: "admin", loading: false, permissions: [] }),
}));
vi.mock("@/hooks/useSuperAdmin", () => ({ useSuperAdmin: () => ({ isSuperAdmin: true, loading: false }) }));
vi.mock("@/hooks/useAdminFeatureToggles", () => ({ useAdminFeatureToggles: () => ({ isEnabled: () => true, loading: false }) }));
vi.mock("@/components/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="marco">{children}</div> }));

import { AppSidebar } from "@/components/AppSidebar";
import { CandadoVentas } from "@/components/candado/CandadoVentas";
import {
  ESTADO_ABIERTO_SIN_CLAVE, detalleAcceso, leerEstadoCandado, mensajeErrorCandado, mensajeResultado, reiniciarCandadoParaPruebas,
} from "@/lib/candadoVentas";

const BUENA = "clave-de-prueba-1";

function menu(ruta = "/dashboard") {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    </MemoryRouter>,
  );
}
const enlaces = () => screen.queryAllByRole("link").map((a) => a.getAttribute("href"));
const llamadas = (nombre: string) => h.rpc.mock.calls.filter(([n]) => n === nombre);

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  h.base = { hay_clave: true, abierto: false, minutos: 15, caduca: null, puede_configurar: false };
  h.rpc.mockReset();
  h.rpc.mockImplementation(async (nombre: string, args?: Record<string, unknown>) => {
    if (nombre === "candado_estado") return { data: { ...h.base }, error: null };
    if (nombre === "candado_desbloquear") {
      if (args?.p_clave !== BUENA) return { data: { ok: false, motivo: "clave", quedan: 4 }, error: null };
      h.base.abierto = true;
      h.base.caduca = new Date(Date.now() + 15 * 60_000).toISOString();
      return { data: { ok: true }, error: null };
    }
    if (nombre === "candado_bloquear") {
      h.base.abierto = false;
      h.base.caduca = null;
      return { data: null, error: null };
    }
    if (nombre === "candado_latido") return { data: h.base.abierto, error: null };
    return { data: null, error: null };
  });
  Object.values(h.toast).forEach((f) => f.mockClear());
  reiniciarCandadoParaPruebas();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("«Ventas» en el menú lateral", () => {
  it("cerrado: no enseña FactuGlass ni ContaGlass y, al pulsarlo, pide la contraseña", async () => {
    menu();
    const ventas = await screen.findByRole("button", { name: "Ventas (pide contraseña)" });
    expect(ventas).toHaveAttribute("aria-expanded", "false");
    expect(enlaces()).not.toContain("/ventas");
    expect(enlaces()).not.toContain("/contabilidad");
    fireEvent.click(ventas);
    expect(await screen.findByLabelText("Contraseña de Ventas")).toHaveAttribute("type", "password");
    expect(screen.getByRole("dialog")).toHaveTextContent("Pide una contraseña extra. Se cierra solo al rato de no usarse.");
    expect(screen.getByRole("dialog").textContent).not.toMatch(/FactuGlass|ContaGlass/);
    expect(enlaces()).not.toContain("/ventas");
  });

  it("con una contraseña mala sigue cerrado y dice cuántos intentos quedan; con la buena despliega los dos módulos", async () => {
    menu();
    fireEvent.click(await screen.findByRole("button", { name: "Ventas (pide contraseña)" }));
    const caja = await screen.findByLabelText("Contraseña de Ventas");
    fireEvent.change(caja, { target: { value: "no-es-esta" } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir Ventas" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Contraseña incorrecta. Quedan 4 intentos.");
    expect(caja).toHaveValue("");
    expect(enlaces()).not.toContain("/ventas");

    fireEvent.change(caja, { target: { value: BUENA } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir Ventas" }));
    const ventas = await screen.findByRole("button", { name: "Ventas" });
    await waitFor(() => expect(ventas).toHaveAttribute("aria-expanded", "true"));
    expect(screen.queryByLabelText("Contraseña de Ventas")).toBeNull();
    const todos = enlaces();
    expect(todos.slice(todos.indexOf("/proyectos") + 1, todos.indexOf("/web"))).toEqual(["/ventas", "/contabilidad"]);
    expect(screen.getByRole("link", { name: "FactuGlass" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ContaGlass" })).toBeInTheDocument();
    expect(llamadas("candado_desbloquear").map(([, a]) => a.p_clave)).toEqual(["no-es-esta", BUENA]);
  });

  it("abierto: se pliega y despliega sin volver a pedirla, y «Cerrar Ventas» lo cierra en la base", async () => {
    h.base.abierto = true;
    menu();
    const ventas = await screen.findByRole("button", { name: "Ventas" });
    expect(enlaces()).not.toContain("/ventas");
    fireEvent.click(ventas);
    expect(enlaces()).toContain("/ventas");
    expect(screen.queryByLabelText("Contraseña de Ventas")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar Ventas" }));
    expect(await screen.findByRole("button", { name: "Ventas (pide contraseña)" })).toBeInTheDocument();
    expect(enlaces()).not.toContain("/ventas");
    expect(llamadas("candado_bloquear")).toEqual([["candado_bloquear", { p_motivo: "manual" }]]);
  });

  it("dentro de FactuGlass y abierto, sale ya desplegado", async () => {
    h.base.abierto = true;
    menu("/ventas");
    await waitFor(() => expect(enlaces()).toContain("/contabilidad"));
    expect(screen.getByRole("button", { name: "Ventas" })).toHaveAttribute("aria-expanded", "true");
  });

  it("sin contraseña puesta (o sin la migración) es un desplegable normal: no pide nada ni ofrece cerrarlo", async () => {
    h.rpc.mockImplementation(async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.candado_estado" } }));
    menu();
    fireEvent.click(await screen.findByRole("button", { name: "Ventas" }));
    expect(enlaces()).toContain("/ventas");
    expect(screen.queryByLabelText("Contraseña de Ventas")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cerrar Ventas" })).toBeNull();
    expect(leerEstadoCandado()).toEqual(ESTADO_ABIERTO_SIN_CLAVE);
  });
});

describe("cierre automático", () => {
  it("a los minutos configurados sin tocar nada se cierra solo, lo apunta como inactividad y avisa", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    h.base.abierto = true;
    h.base.minutos = 5;
    menu("/ventas");
    await waitFor(() => expect(enlaces()).toContain("/ventas"));
    expect(llamadas("candado_latido").length).toBe(1); // abrir la página cuenta como actividad

    // Con actividad a los 4 minutos, a los 6 sigue abierto.
    await act(async () => { await vi.advanceTimersByTimeAsync(4 * 60_000); });
    fireEvent.keyDown(window, { key: "a" });
    expect(llamadas("candado_latido").length).toBe(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(llamadas("candado_bloquear")).toEqual([]);
    expect(enlaces()).toContain("/ventas");

    // Sin tocar nada más, se cierra.
    await act(async () => { await vi.advanceTimersByTimeAsync(4 * 60_000); });
    expect(llamadas("candado_bloquear")).toEqual([["candado_bloquear", { p_motivo: "inactividad" }]]);
    expect(h.toast.info).toHaveBeenCalledWith("Ventas se ha cerrado por inactividad.");
    expect(enlaces()).not.toContain("/ventas");
    expect(screen.getByRole("button", { name: "Ventas (pide contraseña)" })).toBeInTheDocument();
  });

  it("si en otra pestaña se ha seguido trabajando (el servidor aún no caduca), no lo cierra", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    h.base.abierto = true;
    h.base.minutos = 5;
    menu("/ventas");
    await waitFor(() => expect(enlaces()).toContain("/ventas"));
    h.base.caduca = new Date(Date.now() + 9 * 60_000).toISOString();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(llamadas("candado_bloquear")).toEqual([]);
    expect(enlaces()).toContain("/ventas");
  });
});

describe("la puerta de las páginas", () => {
  const pagina = (cliente = new QueryClient()) => {
    const vista = render(
      <QueryClientProvider client={cliente}>
        <CandadoVentas><p>Facturas de verdad</p></CandadoVentas>
      </QueryClientProvider>,
    );
    return { ...vista, cliente };
  };

  it("cerrado: enseña el formulario en vez de la página y vacía lo que hubiera en memoria de los dos módulos", async () => {
    const cliente = new QueryClient();
    cliente.setQueryData(["ventas", "documentos"], [{ id: 1 }]);
    cliente.setQueryData(["contabilidad", "config"], { digitos: 8 });
    cliente.setQueryData(["proyectos"], [{ id: 2 }]);
    pagina(cliente);
    expect(await screen.findByRole("heading", { name: "Ventas está cerrado" })).toBeInTheDocument();
    // Cerrada no nombra los módulos (dueño, 12/12/2026): solo «Ventas».
    expect(screen.getByTestId("ventas-cerrado")).toHaveTextContent("Pide una contraseña extra. Se cierra solo al rato de no usarse.");
    expect(document.body.textContent).not.toMatch(/FactuGlass|ContaGlass/);
    expect(screen.queryByText("Facturas de verdad")).toBeNull();
    expect(cliente.getQueryData(["ventas", "documentos"])).toBeUndefined();
    expect(cliente.getQueryData(["contabilidad", "config"])).toBeUndefined();
    expect(cliente.getQueryData(["proyectos"])).toEqual([{ id: 2 }]);
  });

  it("con la contraseña buena aparece la página", async () => {
    pagina();
    fireEvent.change(await screen.findByLabelText("Contraseña de Ventas"), { target: { value: BUENA } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir Ventas" }));
    expect(await screen.findByText("Facturas de verdad")).toBeInTheDocument();
    expect(screen.queryByTestId("ventas-cerrado")).toBeNull();
  });

  it("abierto o sin contraseña: la página, sin más", async () => {
    h.base.hay_clave = false;
    h.base.abierto = true;
    pagina();
    expect(await screen.findByText("Facturas de verdad")).toBeInTheDocument();
  });

  it("al entrar vuelve a preguntar a la base: si caducó mientras tanto, se cierra", async () => {
    reiniciarCandadoParaPruebas({ cargando: false, hayClave: true, abierto: true, minutos: 15, caduca: null, puedeConfigurar: false });
    pagina();
    expect(screen.getByText("Facturas de verdad")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Ventas está cerrado" })).toBeInTheDocument();
    expect(screen.queryByText("Facturas de verdad")).toBeNull();
  });
});

describe("textos", () => {
  it("lo que se dice al fallar la contraseña", () => {
    expect(mensajeResultado({ ok: true })).toBe("");
    expect(mensajeResultado({ ok: false, motivo: "clave", quedan: 1 })).toBe("Contraseña incorrecta. Queda 1 intento.");
    expect(mensajeResultado({ ok: false, motivo: "clave", quedan: 0 })).toBe("Contraseña incorrecta. No quedan intentos: espera 15 minutos.");
    expect(mensajeResultado({ ok: false, motivo: "espera", minutos: 1 })).toBe("Demasiados intentos fallidos. Espera 1 minuto y vuelve a probar.");
    expect(mensajeResultado({ ok: false, motivo: "espera", minutos: 12 })).toBe("Demasiados intentos fallidos. Espera 12 minutos y vuelve a probar.");
  });

  it("los errores de la base llegan como frases", () => {
    expect(mensajeErrorCandado({ message: "candado_clave_corta: la contraseña necesita al menos 8 caracteres" })).toBe("La contraseña necesita al menos 8 caracteres.");
    expect(mensajeErrorCandado({ code: "PGRST202", message: "Could not find the function" })).toBe("Falta aplicar la migración del candado de Ventas.");
  });

  it("el detalle de cada apunte del registro", () => {
    expect(detalleAcceso({ evento: "exportacion", detalle: { que: "ContaGlass: mayor-430-2026.csv" } })).toBe("ContaGlass: mayor-430-2026.csv");
    expect(detalleAcceso({ evento: "ajuste", detalle: { minutos: 10 } })).toBe("10 minutos");
    expect(detalleAcceso({ evento: "intento_fallido", detalle: { donde: "cambio_de_clave" } })).toBe("Al cambiar la contraseña");
    expect(detalleAcceso({ evento: "desbloqueo", detalle: {} })).toBe("");
  });
});
