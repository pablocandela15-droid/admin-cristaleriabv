/**
 * Web › Asistente con los datos simulados (sin Supabase): enseña las cifras, guarda lo cambiado (encender, modelo,
 * límites), avisa de un valor fuera de rango, «Probar» manda el modelo y las instrucciones del formulario, y con solo
 * «Ver» no se puede tocar nada.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const AJUSTES = { activo: false, modelo: "gpt-5.4-mini", instrucciones: "Habla de tú.", max_mensajes_dia: 200, max_mensajes_ip_hora: 20, gasto_max_mes_usd: 5 };
const RESUMEN = { hoy_ia: 4, hoy_error: 0, hoy_limitadas: 1, mes_ia: 37, mes_error: 2, mes_limitadas: 3, mes_pruebas: 5, gasto_mes_usd: 0.0567 };
const h = vi.hoisted(() => ({ guardar: vi.fn(), probar: vi.fn(), prueba: null as null | { reply: string; modelo: string; tokens: number } }));
const DATOS = { data: AJUSTES, isLoading: false, error: null, refetch: vi.fn() };
const DATOS_RESUMEN = { data: RESUMEN };
vi.mock("@/hooks/useWebAsistente", () => ({
  useAjustesAsistente: () => DATOS,
  useResumenAsistente: () => DATOS_RESUMEN,
  useGuardarAsistente: () => ({ mutate: h.guardar, isPending: false }),
  useProbarAsistente: () => ({ mutate: h.probar, isPending: false, error: null, data: h.prueba }),
}));

import { TabAsistente } from "@/components/web/asistente/TabAsistente";

afterEach(() => {
  h.guardar.mockReset();
  h.probar.mockReset();
  h.prueba = null;
});

describe("TabAsistente", () => {
  it("enseña las cifras del mes y el gasto", () => {
    render(<TabAsistente puedeEditar />);
    expect(screen.getByText("37")).toBeInTheDocument();
    expect(screen.getByText("0,0567 $")).toBeInTheDocument();
    expect(screen.getByText("Apagado")).toBeInTheDocument();
  });

  it("encender y cambiar el límite diario se guarda", () => {
    render(<TabAsistente puedeEditar />);
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByLabelText("Preguntas con IA al día"), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    expect(h.guardar).toHaveBeenCalledWith({ ...AJUSTES, activo: true, max_mensajes_dia: 300 });
  });

  it("un límite fuera de rango no deja guardar", () => {
    render(<TabAsistente puedeEditar />);
    fireEvent.change(screen.getByLabelText("Por visitante y hora"), { target: { value: "0" } });
    expect(screen.getByText(/Mensajes por visitante y hora/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Guardar/ })).toBeDisabled();
  });

  it("«Probar» usa lo del formulario y enseña la respuesta", () => {
    h.prueba = { reply: "Una mampara a medida va desde…", modelo: "gpt-5.4-mini", tokens: 1234 };
    render(<TabAsistente puedeEditar />);
    fireEvent.change(screen.getByLabelText("Tono e instrucciones"), { target: { value: "Habla de usted." } });
    fireEvent.click(screen.getByRole("button", { name: /Probar/ }));
    expect(h.probar).toHaveBeenCalledWith({ pregunta: "¿Cuánto cuesta una mampara a medida?", modelo: "gpt-5.4-mini", instrucciones: "Habla de usted." });
    expect(screen.getByTestId("respuesta-prueba")).toHaveTextContent(/1\.?234 tokens/);
  });

  it("con solo «Ver»: todo deshabilitado, sin probar ni guardar", () => {
    render(<TabAsistente puedeEditar={false} />);
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByLabelText("Tono e instrucciones")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Probar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Guardar/ })).toBeNull();
  });
});
