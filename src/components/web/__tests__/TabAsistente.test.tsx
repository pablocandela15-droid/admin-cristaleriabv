/**
 * Web › Asistente con los datos simulados (sin Supabase): enseña las cifras, guarda lo cambiado (encender, modelo,
 * límites), avisa de un valor fuera de rango, «Probar» manda el modelo y las instrucciones del formulario, y con solo
 * «Ver» no se puede tocar nada.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const AJUSTES = { activo: false, modelo: "gpt-5.4-mini", instrucciones: "Habla de tú.", mensaje_limite: "Si tienes más dudas, pregúntanos por WhatsApp a la oficina: {whatsapp}", max_mensajes_dia: 200, max_mensajes_ip_hora: 20, gasto_max_mes_usd: 5, fotos_fuente: "catalogos", fotos_catalogos: ["profiltek--cat"] };
const CATALOGOS = [
  { catalogo_id: "profiltek--cat", proveedor: "Profiltek", titulo: "Selección", fotos: 63 },
  { catalogo_id: "aramar--cat", proveedor: "Aramar", titulo: "Catálogo 6.0", fotos: 12 },
  { catalogo_id: "vbh--cat", proveedor: "VBH", titulo: "Ventanas", fotos: 0 },
];
const RESUMEN = { hoy_ia: 4, hoy_error: 0, hoy_limitadas: 1, mes_ia: 37, mes_error: 2, mes_limitadas: 3, mes_pruebas: 5, gasto_mes_usd: 0.0567 };
const h = vi.hoisted(() => ({ guardar: vi.fn(), probar: vi.fn(), prueba: null as null | { reply: string; modelo: string; tokens: number; fotos?: Array<{ id: string; url: string; alt: string; titulo?: string }> } }));
const DATOS = { data: AJUSTES, isLoading: false, error: null, refetch: vi.fn() };
const DATOS_RESUMEN = { data: RESUMEN };
const CONTENIDO = { data: { negocio: { whatsapp: "34650066323", phones: [{ label: "Oficina", display: "650 06 63 23" }] } } };
vi.mock("@/hooks/useWebContenido", () => ({ useContenidoWeb: () => CONTENIDO, useGuardarContenido: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/useWebAsistente", () => ({
  useAjustesAsistente: () => DATOS,
  useResumenAsistente: () => DATOS_RESUMEN,
  useCatalogosFotos: () => ({ data: CATALOGOS, isLoading: false, error: null }),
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
    fireEvent.click(screen.getByRole("switch", { name: "Apagado" }));
    fireEvent.change(screen.getByLabelText("Preguntas con IA al día"), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    expect(h.guardar).toHaveBeenCalledWith({ ...AJUSTES, activo: true, max_mensajes_dia: 300 });
  });

  it("el mensaje si no puede responder enseña el WhatsApp de la oficina y se guarda", () => {
    render(<TabAsistente puedeEditar />);
    expect(screen.getByTestId("vista-mensaje")).toHaveTextContent("650 06 63 23 (https://wa.me/34650066323)");
    fireEvent.change(screen.getByLabelText("Mensaje si no puede responder"), { target: { value: "¿Dudas? Llama al {telefono}" } });
    expect(screen.getByTestId("vista-mensaje")).toHaveTextContent("«¿Dudas? Llama al 650 06 63 23»");
    fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    expect(h.guardar).toHaveBeenCalledWith({ ...AJUSTES, mensaje_limite: "¿Dudas? Llama al {telefono}" });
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
    expect(h.probar).toHaveBeenCalledWith({
      pregunta: "¿Cuánto cuesta una mampara a medida?", modelo: "gpt-5.4-mini", instrucciones: "Habla de usted.", mensaje_limite: AJUSTES.mensaje_limite,
      fotos_fuente: "catalogos", fotos_catalogos: ["profiltek--cat"],
    });
    expect(screen.getByTestId("respuesta-prueba")).toHaveTextContent(/1\.?234 tokens/);
  });

  it("fotos en el chat: elegir catálogos (los que no tienen fotos no se pueden marcar) y guardar", () => {
    render(<TabAsistente puedeEditar />);
    expect(screen.getByLabelText(/Profiltek · Selección/)).toBeChecked();
    expect(screen.getByLabelText(/VBH · Ventanas/)).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Aramar · Catálogo 6.0/));
    fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    expect(h.guardar).toHaveBeenCalledWith({ ...AJUSTES, fotos_catalogos: ["profiltek--cat", "aramar--cat"] });
  });

  it("fotos en el chat: sin ningún catálogo no deja guardar; con books no pide catálogos", () => {
    render(<TabAsistente puedeEditar />);
    fireEvent.click(screen.getByLabelText(/Profiltek · Selección/));
    expect(screen.getByText(/Elige al menos un catálogo/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Guardar/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Books de fotos/ }));
    expect(screen.queryByLabelText(/Aramar/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    expect(h.guardar).toHaveBeenCalledWith({ ...AJUSTES, fotos_fuente: "books", fotos_catalogos: [] });
  });

  it("«Probar» enseña las fotos que vería el cliente (las del catálogo, con la dirección de la web)", () => {
    h.prueba = { reply: "Te enseño algunas opciones.", modelo: "gpt-5.4-mini", tokens: 900, fotos: [{ id: "a", url: "/conocimiento/p/a.webp", alt: "Mampara de ducha abatible" }] };
    render(<TabAsistente puedeEditar />);
    const img = screen.getByAltText("Mampara de ducha abatible");
    expect(img.getAttribute("src")).toMatch(/^https:\/\/.+\/conocimiento\/p\/a\.webp$/);
  });

  it("con solo «Ver»: todo deshabilitado, sin probar ni guardar", () => {
    render(<TabAsistente puedeEditar={false} />);
    expect(screen.getByRole("switch", { name: "Apagado" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Botón del chat en la web" })).toBeDisabled();
    expect(screen.getByLabelText("Tono e instrucciones")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Probar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Guardar/ })).toBeNull();
  });
});
