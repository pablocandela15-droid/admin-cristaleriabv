/**
 * Dashboard compacto (04/12/2026: «quita los accesos rápidos y quita mucho hueco»).
 *
 * Tablet y escritorio: el bloque mide COMO MUCHO el alto que queda de pantalla (`useAlturaDisponible`: alto visible −
 * su posición − relleno inferior del <main>), sin scroll de página; ningún bloque se estira para llenar la pantalla.
 * Móvil: alto natural, la página hace scroll.
 *
 * «Hoy en la cristalería» y «Avisos» van con un marcador (tienen sus propios tests). jsdom no calcula layout: las
 * medidas se dan a mano (el bloque empieza en y = 24, el relleno superior del <main>); lo demás se comprueba por
 * estructura. Los píxeles reales, con el arnés de capturas.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({
  layout: [] as Array<{ fixedHeight?: boolean }>,
}));

vi.mock("@/components/DashboardLayout", () => ({
  DashboardLayout: ({ children, fixedHeight }: { children: ReactNode; fixedHeight?: boolean }) => {
    h.layout.push({ fixedHeight });
    return <main style={{ paddingBottom: 24 }}>{children}</main>;
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u-1", email: "laura@cristaleria.test", user_metadata: { display_name: "Laura" } } }),
}));
vi.mock("@/components/dashboard/widgets/ResumenDashboard", () => ({
  ResumenDashboard: () => <section>Hoy en la cristalería</section>,
}));
vi.mock("@/components/dashboard/widgets/AvisosDashboard", () => ({
  AvisosDashboard: () => <div className="rounded-lg">Avisos</div>,
}));

import Dashboard, { ALTURA_MINIMA_DASHBOARD } from "@/pages/Dashboard";

const original = { innerHeight: window.innerHeight, innerWidth: window.innerWidth };
function altoVentana(px: number) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: px });
}
function anchoVentana(px: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: px });
}
function conLayout(alto: number) {
  altoVentana(alto);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = this.dataset.testid === "dashboard" ? 24 : 0;
    return { top, bottom: top + 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: top, toJSON: () => ({}) };
  });
}

function montar() {
  const r = render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
  );
  screen.getByText("Hola, Laura");
  return r;
}
const bloque = () => screen.getByTestId("dashboard");

beforeEach(() => {
  h.layout = [];
  anchoVentana(1280);
});
afterEach(() => {
  vi.restoreAllMocks();
  altoVentana(original.innerHeight);
  anchoVentana(original.innerWidth);
});

describe("Dashboard compacto", () => {
  it("sin accesos rápidos: saludo de una línea, «Hoy en la cristalería» y «Avisos», en ese orden", () => {
    conLayout(800);
    montar();
    expect(screen.queryByText("Accesos rápidos")).toBeNull();
    expect(screen.queryByTestId("dashboard-accesos")).toBeNull();
    const saludo = screen.getByTestId("dashboard-saludo");
    const resumen = screen.getByTestId("dashboard-resumen");
    const avisos = screen.getByTestId("modulo-avisos");
    expect(bloque().contains(saludo)).toBe(true);
    expect([...bloque().children].slice(1)).toEqual([resumen, avisos]);
    expect(within(resumen).getByText("Hoy en la cristalería")).toBeInTheDocument();
    expect(within(avisos).getByText("Avisos")).toBeInTheDocument();
  });

  it("escritorio: el alto de pantalla es un TOPE (max-height), no un alto fijo que deje huecos", () => {
    conLayout(800);
    montar();
    // 800 − 24 − 24
    expect(bloque()).toHaveAttribute("data-altura-maxima", "752");
    expect(bloque().style.maxHeight).toBe("752px");
    expect(bloque().style.height).toBe("");
    // «Avisos» no se estira: ocupa lo suyo y, si no cabe, encoge (su lista hace scroll por dentro).
    const avisos = screen.getByTestId("modulo-avisos");
    expect(avisos).toHaveClass("flex-initial", "min-h-0");
    expect(avisos).not.toHaveClass("flex-1");
    expect(bloque().className).not.toMatch(/overflow-(y-)?(auto|scroll)/);
  });

  it("se recalcula al redimensionar y no baja del suelo en una ventana muy baja", () => {
    conLayout(800);
    montar();
    act(() => {
      altoVentana(711);
      window.dispatchEvent(new Event("resize"));
    });
    expect(bloque()).toHaveAttribute("data-altura-maxima", "663");
    act(() => {
      altoVentana(300);
      window.dispatchEvent(new Event("resize"));
    });
    expect(bloque()).toHaveAttribute("data-altura-maxima", String(ALTURA_MINIMA_DASHBOARD));
  });

  it("móvil: sin tope, cada bloque con su alto natural y la página hace scroll", () => {
    anchoVentana(375);
    conLayout(812);
    montar();
    expect(bloque()).not.toHaveAttribute("data-altura-maxima");
    expect(bloque().style.maxHeight).toBe("");
  });

  it("sin medidas de layout (jsdom) se queda con el alto natural", () => {
    montar();
    expect(bloque()).not.toHaveAttribute("data-altura-maxima");
  });

  it("no usa `fixedHeight`: el que hace scroll en el caso extremo es la página", () => {
    conLayout(800);
    montar();
    expect(h.layout.length).toBeGreaterThan(0);
    expect(h.layout.every((props) => !props.fixedHeight)).toBe(true);
  });
});
