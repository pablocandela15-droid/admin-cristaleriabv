/**
 * Chat de Proyectos: archivos adjuntos (se leen aquí y su texto viaja con la pregunta), «Reintentar», copiar la
 * respuesta, la respuesta con tabla y el dictado por voz (micrófono y conversión de audio simulados).
 * La parte de preguntar, las fuentes y el historial está en Proyectos.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({
  esSuperAdmin: true,
  invoke: vi.fn(),
  prepararAudio: vi.fn(),
  conv: {
    listar: vi.fn(async () => [] as unknown[]),
    cargar: vi.fn(async () => [] as unknown[]),
    guardar: vi.fn(async () => "conv-1"),
    borrar: vi.fn(async () => {}),
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock("@/lib/proyectos/conversaciones", async () => ({
  ...(await vi.importActual<typeof import("@/lib/proyectos/conversaciones")>("@/lib/proyectos/conversaciones")),
  listarConversaciones: h.conv.listar,
  cargarConversacion: h.conv.cargar,
  guardarConversacion: h.conv.guardar,
  borrarConversacion: h.conv.borrar,
}));
// Las facturas solo las consulta el super admin (09/12/2026): por defecto, como super admin.
vi.mock("@/hooks/useSuperAdmin", () => ({ useSuperAdmin: () => ({ isSuperAdmin: h.esSuperAdmin, loading: false }) }));
vi.mock("@/lib/proyectos/audioDictado", async () => ({
  ...(await vi.importActual<typeof import("@/lib/proyectos/audioDictado")>("@/lib/proyectos/audioDictado")),
  prepararAudio: h.prepararAudio,
}));

import { ChatProyectos } from "../ChatProyectos";

const csv = (nombre = "tarifa.csv", contenido = "ref;precio\nVL-44;45,30\n") => new File([contenido], nombre, { type: "text/csv" });
const subir = (...ficheros: File[]) => fireEvent.change(screen.getByLabelText("Archivo para adjuntar"), { target: { files: ficheros } });
const escribir = (texto: string) => fireEvent.change(screen.getByLabelText("Pregunta"), { target: { value: texto } });
const enviar = () => fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
const cuerpo = (n = 0) => (h.invoke.mock.calls[n][1] as { body: { mensajes: Array<Record<string, unknown>> } }).body;

beforeEach(() => {
  h.invoke.mockReset();
  h.prepararAudio.mockReset();
  h.conv.guardar.mockClear();
});

describe("archivos adjuntos", () => {
  it("el archivo se lee, se enseña en la caja y viaja con la pregunta; después sigue en la conversación", async () => {
    h.invoke.mockResolvedValue({ data: { respuesta: "El VL-44 sale a 45,30 €.", fuentes: [] }, error: null });
    render(<ChatProyectos />);
    subir(csv());
    const caja = screen.getByRole("list", { name: "Archivos para enviar" });
    expect(within(caja).getByText("tarifa.csv")).toBeTruthy();
    expect(await within(caja).findByText(/^Texto · 1 KB$/)).toBeTruthy();
    escribir("¿A cuánto sale el VL-44?");
    enviar();
    expect(await screen.findByText("El VL-44 sale a 45,30 €.")).toBeTruthy();
    expect(cuerpo().mensajes).toEqual([{ rol: "usuario", texto: "¿A cuánto sale el VL-44?", adjuntos: [{ nombre: "tarifa.csv", tipo: "texto", texto: "ref;precio\nVL-44;45,30" }] }]);
    // La caja se vacía y el archivo queda en la burbuja de la pregunta.
    expect(screen.queryByRole("list", { name: "Archivos para enviar" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "Archivos adjuntos" })).getByText("tarifa.csv")).toBeTruthy();
    // Se guarda con la conversación (para seguir preguntando otro día)…
    await waitFor(() => expect(h.conv.guardar).toHaveBeenCalledTimes(1));
    const guardados = (h.conv.guardar.mock.calls[0] as unknown[])[1] as Array<{ adjuntos?: Array<{ nombre: string; texto: string }> }>;
    expect(guardados[0].adjuntos?.[0]).toMatchObject({ nombre: "tarifa.csv", texto: "ref;precio\nVL-44;45,30" });
    // …y en la siguiente pregunta vuelve a ir, sin tener que subirlo otra vez.
    escribir("¿Y con IVA?");
    enviar();
    await waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(2));
    expect(cuerpo(1).mensajes.map((m) => [m.rol, m.texto, Array.isArray(m.adjuntos)])).toEqual([["usuario", "¿A cuánto sale el VL-44?", true], ["asistente", "El VL-44 sale a 45,30 €.", false], ["usuario", "¿Y con IVA?", false]]);
  });

  it("se puede enviar el archivo solo, sin escribir nada; el título de la conversación es su nombre", async () => {
    h.invoke.mockResolvedValue({ data: { respuesta: "Es una tarifa con una línea.", fuentes: [] }, error: null });
    render(<ChatProyectos />);
    expect(screen.getByRole("button", { name: "Enviar" })).toBeDisabled();
    subir(csv("Tarifa vidrios 2026.csv"));
    await screen.findByText(/^Texto · 1 KB$/);
    expect(screen.getByRole("button", { name: "Enviar" })).not.toBeDisabled();
    enviar();
    expect(await screen.findByText("Es una tarifa con una línea.")).toBeTruthy();
    expect(cuerpo().mensajes[0]).toMatchObject({ rol: "usuario", texto: "", adjuntos: [{ nombre: "Tarifa vidrios 2026.csv" }] });
    await waitFor(() => expect(h.conv.guardar).toHaveBeenCalled());
    expect((h.conv.guardar.mock.calls[0] as unknown[])[2]).toBe("Tarifa vidrios 2026.csv");
  });

  it("un archivo que no se puede leer lo explica en su ficha, no se envía y se puede quitar", async () => {
    h.invoke.mockResolvedValue({ data: { respuesta: "Vale.", fuentes: [] }, error: null });
    render(<ChatProyectos />);
    subir(new File(["x"], "antiguo.xls"));
    expect(await screen.findByText(/formato antiguo \(\.xls\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enviar" })).toBeDisabled();
    escribir("hola");
    enviar();
    await screen.findByText("Vale.");
    expect(cuerpo().mensajes).toEqual([{ rol: "usuario", texto: "hola" }]);
    fireEvent.click(screen.getByRole("button", { name: "Quitar «antiguo.xls»" }));
    expect(screen.queryByText("antiguo.xls")).toBeNull();
  });

  it("como mucho cuatro archivos por mensaje: avisa y se queda con los cuatro primeros", async () => {
    render(<ChatProyectos />);
    subir(...[1, 2, 3, 4, 5].map((n) => csv(`t${n}.csv`)));
    expect(await screen.findByText(/Como mucho 4 archivos por mensaje/)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/^Texto · 1 KB$/)).toHaveLength(4));
    expect(screen.queryByText("t5.csv")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar el aviso" }));
    expect(screen.queryByText(/Como mucho 4 archivos/)).toBeNull();
  });

  it("también se pueden soltar encima del chat o pegar en el cuadro de escribir", async () => {
    const { container } = render(<ChatProyectos />);
    const raiz = container.querySelector("[data-chat-proyectos]")!;
    fireEvent.dragEnter(raiz, { dataTransfer: { types: ["Files"], files: [] } });
    expect(screen.getByText("Suelta aquí el archivo")).toBeTruthy();
    fireEvent.drop(raiz, { dataTransfer: { types: ["Files"], files: [csv("soltado.csv")] } });
    expect(screen.queryByText("Suelta aquí el archivo")).toBeNull();
    expect(await screen.findByText("soltado.csv")).toBeTruthy();
    fireEvent.paste(screen.getByLabelText("Pregunta"), { clipboardData: { files: [csv("pegado.csv")] } });
    expect(await screen.findByText("pegado.csv")).toBeTruthy();
    // Arrastrar texto (no ficheros) no enseña nada.
    fireEvent.dragEnter(raiz, { dataTransfer: { types: ["text/plain"], files: [] } });
    expect(screen.queryByText("Suelta aquí el archivo")).toBeNull();
  });
});

describe("respuestas", () => {
  it("una respuesta con tabla se pinta como tabla, no con barras", async () => {
    h.invoke.mockResolvedValue({ data: { respuesta: "Mes a mes:\n\n| Mes | Total |\n|---|---|\n| Enero | 1.240,00 € |\n| **Total** | **1.240,00 €** |", fuentes: [] }, error: null });
    render(<ChatProyectos />);
    escribir("¿Cuánto llevamos en Hierros?");
    enviar();
    const tabla = await screen.findByRole("table");
    expect(within(tabla).getAllByRole("row")).toHaveLength(3);
    expect(tabla.textContent).not.toContain("|");
  });

  it("si falla, «Reintentar» repite la pregunta sin duplicarla", async () => {
    h.invoke
      .mockResolvedValueOnce({ data: null, error: { context: new Response(JSON.stringify({ error: "OpenAI no ha respondido a tiempo. Prueba otra vez." }), { status: 502 }) } })
      .mockResolvedValueOnce({ data: { respuesta: "Ahora sí.", fuentes: [] }, error: null });
    render(<ChatProyectos />);
    escribir("¿Facturas de noviembre?");
    enviar();
    expect(await screen.findByText("OpenAI no ha respondido a tiempo. Prueba otra vez.")).toBeTruthy();
    expect(h.conv.guardar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Ahora sí.")).toBeTruthy();
    expect(screen.queryByText(/no ha respondido a tiempo/)).toBeNull();
    expect(screen.getAllByText("¿Facturas de noviembre?")).toHaveLength(1);
    expect(cuerpo(1).mensajes).toEqual([{ rol: "usuario", texto: "¿Facturas de noviembre?" }]);
  });

  it("«Copiar» deja la respuesta en el portapapeles sin las marcas de catálogo", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      h.invoke.mockResolvedValue({ data: { respuesta: "La **Secustik** [c1] lleva llave.", fuentes: [] }, error: null });
      render(<ChatProyectos />);
      escribir("¿Manillas con llave?");
      enviar();
      fireEvent.click(await screen.findByRole("button", { name: "Copiar la respuesta" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("La **Secustik** lleva llave."));
      expect(await screen.findByRole("button", { name: "Respuesta copiada" })).toBeTruthy();
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    }
  });

  it("las ideas para empezar preguntan al pulsarlas; la de archivos abre el selector", async () => {
    h.invoke.mockResolvedValue({ data: { respuesta: "Tres facturas.", fuentes: [] }, error: null });
    render(<ChatProyectos />);
    const ideas = screen.getByRole("list", { name: "Ideas para empezar" });
    expect(within(ideas).getAllByRole("button")).toHaveLength(6);
    const selector = vi.spyOn(screen.getByLabelText("Archivo para adjuntar") as HTMLInputElement, "click").mockImplementation(() => {});
    fireEvent.click(within(ideas).getByRole("button", { name: /Sube un presupuesto o una tarifa/ }));
    expect(selector).toHaveBeenCalledOnce();
    expect(h.invoke).not.toHaveBeenCalled();
    fireEvent.click(within(ideas).getByRole("button", { name: /Facturas de más de 3\.000 € sin verificar/ }));
    expect(await screen.findByText("Tres facturas.")).toBeTruthy();
    expect(cuerpo().mensajes).toEqual([{ rol: "usuario", texto: "Facturas de más de 3.000 € sin verificar" }]);
    expect(screen.queryByRole("list", { name: "Ideas para empezar" })).toBeNull();
  });

  it("sin ser super admin, el chat es de catálogos y proyectos: ninguna idea de facturas (09/12/2026)", () => {
    h.esSuperAdmin = false;
    try {
      render(<ChatProyectos />);
      const ideas = within(screen.getByRole("list", { name: "Ideas para empezar" })).getAllByRole("button").map((b) => b.textContent ?? "");
      expect(ideas).toHaveLength(4);
      expect(ideas.join(" ")).not.toMatch(/factura|pagado|gastado|pagamos/i);
      expect(screen.getByText("Busco en los catálogos de los proveedores y en los proyectos.")).toBeTruthy();
    } finally {
      h.esSuperAdmin = true;
    }
  });

  it("el botón de ampliar pone el chat a toda la pantalla y Escape lo devuelve a su sitio", () => {
    const { container } = render(<ChatProyectos />);
    const raiz = container.querySelector("[data-chat-proyectos]")!;
    fireEvent.click(screen.getByRole("button", { name: "Ampliar el chat a toda la pantalla" }));
    expect(raiz.className).toMatch(/\bfixed\b/);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(raiz.className).not.toMatch(/\bfixed\b/);
    expect(document.body.style.overflow).toBe("");
    expect(screen.getByRole("button", { name: "Ampliar el chat a toda la pantalla" })).toBeTruthy();
  });
});

describe("dictado por voz", () => {
  class GrabadoraFalsa {
    static isTypeSupported = (tipo: string) => tipo === "audio/webm";
    state: "inactive" | "recording" = "inactive";
    mimeType = "audio/webm";
    ondataavailable: ((ev: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob([new Uint8Array(2000)], { type: "audio/webm" }) });
      this.onstop?.();
    }
  }
  const pista = { stop: vi.fn() };
  const getUserMedia = vi.fn();

  beforeEach(() => {
    pista.stop.mockClear();
    getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [pista] });
    vi.stubGlobal("MediaRecorder", GrabadoraFalsa);
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
    vi.useRealTimers();
  });

  /** Graba algo más de un segundo: por debajo se toma por un toque sin querer. */
  async function grabar() {
    const ahora = vi.spyOn(Date, "now");
    const t0 = 1_800_000_000_000;
    ahora.mockReturnValue(t0);
    fireEvent.click(screen.getByRole("button", { name: "Dictar por voz" }));
    const listo = await screen.findByRole("button", { name: "Listo" });
    ahora.mockReturnValue(t0 + 1500);
    return { listo, ahora };
  }

  it("graba, pasa la voz a texto y lo deja en el cuadro de escribir para revisarlo antes de enviar", async () => {
    h.prepararAudio.mockResolvedValue({ wav: new Blob(["RIFFwav"], { type: "audio/wav" }), segundos: 1.5, pico: 0.4 });
    h.invoke.mockResolvedValue({ data: { texto: "¿a cuánto hemos pagado el laminado 4+4?" }, error: null });
    render(<ChatProyectos />);
    escribir("Dime:");
    const { listo, ahora } = await grabar();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({ noiseSuppression: true }) });
    expect(screen.getByText(/Grabando\. Habla ahora/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
    fireEvent.click(listo);
    await waitFor(() => expect((screen.getByLabelText("Pregunta") as HTMLTextAreaElement).value).toBe("Dime: ¿a cuánto hemos pagado el laminado 4+4?"));
    ahora.mockRestore();
    expect(h.invoke).toHaveBeenCalledWith("proyectos-chat", { body: { accion: "transcribir", audio: "UklGRndhdg==", tipo: "audio/wav" } });
    expect(pista.stop).toHaveBeenCalled(); // el micrófono se suelta
    expect(screen.getByRole("button", { name: "Enviar" })).not.toBeDisabled();
  });

  it("si solo hay silencio no llama a la IA y lo dice; «Cancelar» tira lo grabado", async () => {
    h.prepararAudio.mockResolvedValue({ wav: new Blob(["RIFF"], { type: "audio/wav" }), segundos: 1.5, pico: 0.001 });
    render(<ChatProyectos />);
    const primera = await grabar();
    fireEvent.click(primera.listo);
    expect(await screen.findByText(/No se ha oído nada/)).toBeTruthy();
    expect(h.invoke).not.toHaveBeenCalled();
    const segunda = await grabar();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await screen.findByRole("button", { name: "Dictar por voz" });
    segunda.ahora.mockRestore();
    expect(h.prepararAudio).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Pregunta") as HTMLTextAreaElement).value).toBe("");
  });

  it("sin permiso para el micrófono explica cómo darlo", async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error("denegado"), { name: "NotAllowedError" }));
    render(<ChatProyectos />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Dictar por voz" }));
    });
    expect(await screen.findByText(/no tiene permiso para usar el micrófono/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Listo" })).toBeNull();
  });

  it("si el navegador no sabe convertir su grabación, la envía tal cual", async () => {
    h.prepararAudio.mockRejectedValue(new Error("no se puede descodificar"));
    h.invoke.mockResolvedValue({ data: { texto: "Facturas de noviembre" }, error: null });
    render(<ChatProyectos />);
    const { listo, ahora } = await grabar();
    fireEvent.click(listo);
    await waitFor(() => expect((screen.getByLabelText("Pregunta") as HTMLTextAreaElement).value).toBe("Facturas de noviembre"));
    ahora.mockRestore();
    expect((h.invoke.mock.calls[0][1] as { body: { tipo: string } }).body.tipo).toBe("audio/webm");
  });

  it("en un navegador que no puede grabar no sale el botón del micrófono", () => {
    vi.stubGlobal("MediaRecorder", undefined);
    render(<ChatProyectos />);
    expect(screen.queryByRole("button", { name: "Dictar por voz" })).toBeNull();
    expect(screen.getByRole("button", { name: "Adjuntar archivo" })).toBeTruthy();
  });
});
