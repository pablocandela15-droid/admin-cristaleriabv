/**
 * Web (/web) según los permisos (ver lib/web/permisos.ts): una pestaña por sección («Web · Fotos», «Web · Tarifas»,
 * «Web · Contenido»; «Asistente» va con la de Contenido; «Presupuestos», con la sección «presupuestos»). Con solo «Ver» la pestaña sale con «Solo lectura» y sin poder editar; con «Editar», sin la
 * etiqueta; el super admin las ve todas. Las pestañas de verdad tienen sus pruebas: aquí son marcadores.
 */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/components/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/web/fotos/TabFotos", () => ({
  TabFotos: ({ puedeEditar }: { puedeEditar: boolean }) => <p data-testid="fotos">Fotos {puedeEditar ? "edita" : "lee"}</p>,
}));
vi.mock("@/components/web/tarifas/TabTarifas", () => ({
  TabTarifas: ({ puedeEditar }: { puedeEditar: boolean }) => <p data-testid="tarifas">Tarifas {puedeEditar ? "edita" : "lee"}</p>,
}));
vi.mock("@/components/web/contenido/TabContenido", () => ({
  TabContenido: ({ puedeEditar }: { puedeEditar: boolean }) => <p data-testid="contenido">Contenido {puedeEditar ? "edita" : "lee"}</p>,
}));
vi.mock("@/components/web/simulador/TabSimulador", () => ({
  TabSimulador: ({ puedeEditar }: { puedeEditar: boolean }) => <p data-testid="simulador">Simulador {puedeEditar ? "edita" : "lee"}</p>,
}));
vi.mock("@/components/web/asistente/TabAsistente", () => ({
  TabAsistente: ({ puedeEditar }: { puedeEditar: boolean }) => <p data-testid="asistente">Asistente {puedeEditar ? "edita" : "lee"}</p>,
}));
vi.mock("@/components/web/presupuestos/TabPresupuestosWeb", () => ({
  TabPresupuestosWeb: () => <p data-testid="presupuestos">Presupuestos de la web</p>,
}));

type Permisos = Record<string, { view?: boolean; edit?: boolean }>;
const h = vi.hoisted(() => ({ permisos: {} as Permisos, superAdmin: false }));
vi.mock("@/hooks/useUserRole", () => ({
  useUserRole: () => ({ role: "staff", isAdmin: false, permissions: [], loading: false }),
  useCanAccessSection: (seccion: string, tipo: "view" | "edit" = "view") => ({
    canAccess: h.superAdmin || !!h.permisos[seccion]?.[tipo],
    loading: false,
  }),
}));

import Web from "@/pages/Web";
import { pestanaWebPermitida, pestanasWeb } from "@/lib/web/permisos";

function montar(permisos: Permisos | "superAdmin", ruta = "/web") {
  h.superAdmin = permisos === "superAdmin";
  h.permisos = permisos === "superAdmin" ? {} : permisos;
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <Routes>
        <Route path="/web" element={<Web />} />
      </Routes>
    </MemoryRouter>,
  );
}
const pestanas = () => screen.getAllByRole("tab").map((t) => t.textContent?.trim());

afterEach(() => {
  h.permisos = {};
  h.superAdmin = false;
});

describe("Web según los permisos", () => {
  it("solo «Ver» en Tarifas: solo esa pestaña, en lectura y con «Solo lectura»", () => {
    montar({ web_tarifas: { view: true } });
    expect(pestanas()).toEqual(["Tarifas"]);
    expect(screen.getByTestId("tarifas")).toHaveTextContent("lee");
    expect(screen.getByTestId("etiqueta-solo-lectura")).toBeInTheDocument();
    expect(screen.getByTestId("aviso-publicacion")).toHaveTextContent(/en un minuto/);
  });

  it("«Editar» en Fotos y «Ver» en Contenido: dos pestañas; la etiqueta solo donde no edita", () => {
    montar({ web_fotos: { view: true, edit: true }, web_contenido: { view: true } });
    expect(pestanas()).toEqual(["Fotos", "Contenido", "Asistente", "Simulador"]);
    expect(screen.getByTestId("fotos")).toHaveTextContent("edita");
    expect(screen.queryByTestId("etiqueta-solo-lectura")).toBeNull();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Contenido" }));
    expect(screen.getByTestId("contenido")).toHaveTextContent("lee");
    expect(screen.getByTestId("etiqueta-solo-lectura")).toBeInTheDocument();
  });

  it("un enlace a una pestaña que no puede ver lleva a la primera que sí", () => {
    montar({ web_contenido: { view: true, edit: true } }, "/web?tab=tarifas");
    expect(pestanas()).toEqual(["Contenido", "Asistente", "Simulador"]);
    expect(screen.getByTestId("contenido")).toHaveTextContent("edita");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Asistente" }));
    expect(screen.getByTestId("asistente")).toHaveTextContent("edita");
  });

  it("el super admin las ve todas y edita", () => {
    montar("superAdmin", "/web?tab=tarifas");
    expect(pestanas()).toEqual(["Fotos", "Tarifas", "Contenido", "Asistente", "Simulador", "Presupuestos"]);
    expect(screen.getByTestId("tarifas")).toHaveTextContent("edita");
  });

  it("solo «Ver» en Presupuestos: solo esa pestaña (antes era una página del menú), sin «Solo lectura» ni aviso de publicación", () => {
    montar({ presupuestos: { view: true } });
    expect(pestanas()).toEqual(["Presupuestos"]);
    expect(screen.getByTestId("presupuestos")).toBeInTheDocument();
    expect(screen.queryByTestId("etiqueta-solo-lectura")).toBeNull();
    expect(screen.queryByTestId("aviso-publicacion")).toBeNull();
  });

  it("el enlace de la campana (?tab=presupuestos) abre la pestaña Presupuestos", () => {
    montar({ web_fotos: { view: true }, presupuestos: { view: true } }, "/web?tab=presupuestos");
    expect(screen.getByRole("tab", { name: "Presupuestos" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("presupuestos")).toBeInTheDocument();
  });
});

describe("lib/web/permisos", () => {
  const nada = { ver: false, editar: false };
  it("editar implica ver; orden fijo; sin ninguna, ninguna", () => {
    expect(pestanasWeb({ fotos: nada, tarifas: { ver: false, editar: true }, contenido: { ver: true, editar: false }, presupuestos: nada })).toEqual(["tarifas", "contenido", "asistente", "simulador"]);
    expect(pestanasWeb({ fotos: nada, tarifas: nada, contenido: nada, presupuestos: { ver: true, editar: false } })).toEqual(["presupuestos"]);
    expect(pestanasWeb({ fotos: nada, tarifas: nada, contenido: nada, presupuestos: nada })).toEqual([]);
    expect(pestanaWebPermitida("fotos", { fotos: nada, tarifas: nada, contenido: nada, presupuestos: nada })).toBeNull();
  });
});
