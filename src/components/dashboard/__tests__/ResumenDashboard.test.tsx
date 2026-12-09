// Dashboard › «Hoy en la cristalería»: qué tarjetas salen (permiso + módulo activado), qué dicen y a dónde llevan.
// Se simulan permisos, interruptores y Supabase; los cálculos tienen sus tests en lib/dashboard.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({
  permisos: [] as Array<{ section_key: string; can_view: boolean }>,
  superAdmin: false,
  apagados: new Set<string>(),
  datos: {} as Record<string, { data?: unknown; error?: unknown }>,
}));

vi.mock("@/hooks/useUserRole", () => ({ useUserRole: () => ({ permissions: h.permisos, loading: false }) }));
vi.mock("@/hooks/useSuperAdmin", () => ({ useSuperAdmin: () => ({ isSuperAdmin: h.superAdmin, loading: false }) }));
vi.mock("@/hooks/useAdminFeatureToggles", () => ({
  useAdminFeatureToggles: () => ({ isEnabled: (c: string) => !h.apagados.has(c), loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => {
  // Cadena de consulta de mentira: cualquier filtro devuelve la misma cadena; al esperar, da los datos de su tabla.
  const consulta = (tabla: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "lte", "in", "order", "limit"]) q[m] = () => q;
    q.then = (ok: (r: unknown) => unknown) => Promise.resolve(h.datos[tabla] ?? { data: [], error: null }).then(ok);
    return q;
  };
  return { supabase: { from: consulta } };
});

import { ResumenDashboard } from "@/components/dashboard/widgets/ResumenDashboard";

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ResumenDashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const hoy = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();

beforeEach(() => {
  h.permisos = [];
  h.superAdmin = false;
  h.apagados = new Set();
  h.datos = {};
});

describe("ResumenDashboard", () => {
  it("sin permiso de ninguno de los cuatro módulos no pinta nada", () => {
    h.permisos = [{ section_key: "usuarios", can_view: true }];
    const { container } = montar();
    expect(container).toBeEmptyDOMElement();
  });

  it("solo salen las tarjetas de los módulos que ve el usuario, cada una enlazando a su sección", async () => {
    h.permisos = [
      { section_key: "presupuestos", can_view: true },
      { section_key: "facturas", can_view: true },
      { section_key: "proyectos", can_view: false },
    ];
    h.datos.presupuestos = {
      data: [
        { estado: "solicitud", fecha: hoy, validez_dias: 30 },
        { estado: "enviado", fecha: hoy, validez_dias: 30 },
      ],
      error: null,
    };
    h.datos.facturas = { data: [{ fecha: hoy, total: 1500 }, { fecha: hoy, total: 250.4 }], error: null };
    montar();

    const presupuestos = await screen.findByTestId("resumen-presupuestos");
    expect(presupuestos).toHaveAttribute("href", "/presupuestos");
    expect(await within(presupuestos).findByText("1 por revisar")).toBeInTheDocument();
    expect(within(presupuestos).getByText(/1 enviado sin respuesta/)).toBeInTheDocument();

    // Gasto en facturas: solo el super admin (09/12/2026), aunque quede el permiso guardado.
    expect(screen.queryByTestId("resumen-facturas")).toBeNull();
    expect(screen.queryByTestId("resumen-proyectos")).toBeNull();
    expect(screen.queryByTestId("resumen-visitas")).toBeNull();
  });

  it("un módulo apagado en Control del Panel no sale aunque haya permiso (ni para el super admin)", async () => {
    h.superAdmin = true;
    h.apagados = new Set(["visitas"]);
    montar();
    expect(await screen.findByTestId("resumen-proyectos")).toBeInTheDocument();
    expect(screen.getByTestId("resumen-presupuestos")).toBeInTheDocument();
    expect(screen.queryByTestId("resumen-visitas")).toBeNull();
  });

  it("el gasto en facturas lo ve el super admin y lleva a Super Admin › Facturas", async () => {
    h.superAdmin = true;
    h.datos.facturas = { data: [{ fecha: hoy, total: 1500 }, { fecha: hoy, total: 250.4 }], error: null };
    montar();
    const facturas = await screen.findByTestId("resumen-facturas");
    expect(facturas).toHaveAttribute("href", "/super-admin/facturas");
    expect(await within(facturas).findByText(/1\.750\s€/)).toBeInTheDocument();
    expect(within(facturas).getByText(/2 facturas de/)).toBeInTheDocument();
  });

  it("visitas: las de hoy y la siguiente; si la tabla no existe (falta la migración), la tarjeta desaparece", async () => {
    h.permisos = [{ section_key: "visitas", can_view: true }, { section_key: "proyectos", can_view: true }];
    h.datos.visitas_tecnicas = {
      data: [{ id: "v1", fecha: hoy, hora_inicio: "23:58:00", hora_fin: "23:59:00", cliente_nombre: "Marta Pérez", poblacion: "Crevillent", tipo_nombre: "Mampara" }],
      error: null,
    };
    h.datos.proyectos = { data: null, error: { code: "42P01", message: 'relation "proyectos" does not exist' } };
    montar();

    const visitas = await screen.findByTestId("resumen-visitas");
    expect(await within(visitas).findByText("1 visita hoy")).toBeInTheDocument();
    expect(within(visitas).getByText(/Siguiente: Hoy 23:58 · Marta Pérez \(Crevillent\)/)).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.queryByTestId("resumen-proyectos")).toBeNull());
  });
});
