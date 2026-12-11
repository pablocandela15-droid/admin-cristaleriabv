import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { errorDeEnvio } from "@/lib/importarPorTandas";
import { EVENTO_ACTIVIDAD_VENTAS } from "@/lib/candadoVentas";

// La importación de verdad, con el .MDB de prueba (datos inventados), contra una base de mentira que a veces se corta.
const m = vi.hoisted(() => ({
  lote: vi.fn(), empresa: vi.fn(), series: vi.fn(), refrescar: vi.fn(), exito: vi.fn(), error: vi.fn(),
}));
vi.mock("@/hooks/useVentas", () => ({
  importarLoteFactusol: m.lote, importarEmpresaFactusol: m.empresa, leerSeriesFactusol: m.series, useRefrescarVentas: () => m.refrescar,
}));
vi.mock("sonner", () => ({ toast: { success: m.exito, error: m.error, info: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { ImportarFactusol } from "../ImportarFactusol";

const MDB = readFileSync(path.resolve(__dirname, "../../../lib/ventas/__tests__/datos/factusol-prueba.mdb"));
const fichero = () => {
  const f = new File([MDB], "0012025.MDB");
  // jsdom no siempre trae File.arrayBuffer.
  Object.defineProperty(f, "arrayBuffer", { value: async () => MDB.buffer.slice(MDB.byteOffset, MDB.byteOffset + MDB.byteLength) });
  return f;
};
const corte = () => errorDeEnvio({ code: "57014", message: "canceling statement due to statement timeout" }, "El servidor ha tardado demasiado en guardar un bloque.");
const claves = () => m.lote.mock.calls.map((c) => Object.keys(c[0] as object).join("+"));

async function leerFichero() {
  render(<ImportarFactusol puedeEditar />);
  fireEvent.change(screen.getByLabelText("Ficheros de Factusol (.MDB)"), { target: { files: [fichero()] } });
  return await screen.findByRole("button", { name: /Importar el ejercicio 2025/ }, { timeout: 15000 });
}

describe("Importar de Factusol, por tandas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.empresa.mockResolvedValue(undefined);
    m.series.mockResolvedValue({ series: [], excluidas: [], puede_quitar: false });
    m.lote.mockImplementation(async (carga: Record<string, unknown[]>) => ({
      formas_pago: carga.formas_pago?.length ?? 0, familias: carga.familias?.length ?? 0, articulos: carga.articulos?.length ?? 0,
      clientes: carga.clientes?.length ?? 0, documentos: carga.documentos?.length ?? 0, relaciones: carga.relaciones?.length ?? 0,
    }));
  });

  it("manda las fichas, los documentos y el rastro, en ese orden, y dice lo que ha traído", async () => {
    const actividad = vi.fn();
    window.addEventListener(EVENTO_ACTIVIDAD_VENTAS, actividad);
    fireEvent.click(await leerFichero());
    await screen.findByText("Importación terminada.");
    window.removeEventListener(EVENTO_ACTIVIDAD_VENTAS, actividad);
    expect(m.empresa).toHaveBeenCalledTimes(1);
    expect(claves()).toEqual(["formas_pago+familias", "articulos", "clientes", "documentos", "relaciones"]);
    expect(m.exito).toHaveBeenCalledWith("Importación de Factusol terminada.");
    expect(m.refrescar).toHaveBeenCalled();
    expect(actividad.mock.calls.length, "cada tanda cuenta como actividad: Ventas no se cierra a media importación").toBeGreaterThanOrEqual(5);
  }, 30000);

  it("una tanda que se corta por tiempo se repite sola, sin perder nada y sin enseñar un error", async () => {
    let cortes = 0;
    const normal = m.lote.getMockImplementation()!;
    m.lote.mockImplementation(async (carga: Record<string, unknown[]>) => {
      if (carga.documentos && carga.documentos.length > 1 && cortes++ < 5) throw corte();
      return normal(carga);
    });
    fireEvent.click(await leerFichero());
    await screen.findByText("Importación terminada.", {}, { timeout: 20000 });
    expect(cortes).toBeGreaterThan(0);
    const enviados = m.lote.mock.results.flatMap((r, i) => (r.type === "return" ? ((m.lote.mock.calls[i][0] as { documentos?: { tipo: string; serie: string; numero: number }[] }).documentos ?? []) : []));
    // Los que llegaron bien (las tandas cortadas rechazan la promesa: no cuentan).
    const bien = await Promise.all(m.lote.mock.results.map((r) => (r.value as Promise<unknown>).then(() => true, () => false)));
    const guardados = m.lote.mock.calls.filter((_, i) => bien[i]).flatMap((c) => (c[0] as { documentos?: { tipo: string; serie: string; numero: number }[] }).documentos ?? []);
    expect(enviados.length).toBeGreaterThan(guardados.length);
    expect(new Set(guardados.map((d) => `${d.tipo} ${d.serie}-${d.numero}`)).size, "cada documento llega una vez").toBe(guardados.length);
    expect(screen.getByText(new RegExp(`${guardados.length} documentos con`))).toBeTruthy();
    expect(m.error).not.toHaveBeenCalled();
  }, 40000);

  it("no vuelve a traer las series quitadas del panel, y lo dice", async () => {
    m.series.mockResolvedValue({ series: [], excluidas: ["1"], puede_quitar: true });
    fireEvent.click(await leerFichero());
    await screen.findByText("Importación terminada.");
    const enviados = m.lote.mock.calls.flatMap((c) => (c[0] as { documentos?: { serie: string }[] }).documentos ?? []);
    expect(enviados.length).toBeGreaterThan(0);
    expect(enviados.every((d) => d.serie !== "1")).toBe(true);
    expect(claves(), "el rastro del fichero de prueba es todo de la serie 1").not.toContain("relaciones");
    expect(screen.getByText(/no se han traído porque son de la serie 1/)).toBeTruthy();
  }, 30000);

  it("un fallo que no es pasajero (permisos) para la importación y se enseña", async () => {
    m.lote.mockRejectedValue(errorDeEnvio({ code: "42501", message: "ventas_sin_permiso" }, "No tienes permiso para cambiar Ventas (hace falta «Editar»)."));
    fireEvent.click(await leerFichero());
    await waitFor(() => expect(m.error).toHaveBeenCalled());
    expect(m.error.mock.calls[0][0]).toMatch(/No tienes permiso/);
    expect(m.lote).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Importación terminada.")).toBeNull();
  }, 30000);
});
