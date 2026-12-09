import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TabCorreo } from "../TabCorreo";

const mutar = vi.fn();
vi.mock("@/hooks/useCorreoFacturas", async (orig) => {
  const real = await orig<typeof import("@/hooks/useCorreoFacturas")>();
  const mutacion = () => ({ mutateAsync: mutar, isPending: false });
  return {
    ...real,
    useCuentasCorreo: () => ({
      isLoading: false,
      error: null,
      data: [{
        id: "c1", nombre: "Facturas", email: "facturas@cristaleriabv.com", servidor: "imap.cristaleriabv.com", puerto: 993,
        usuario: "facturas@cristaleriabv.com", carpeta: "INBOX", activa: true, revisado_at: null, ultimo_ok_at: null,
        ultimo_error: "El servidor no acepta el usuario o la contraseña", correos_revisados: 0, adjuntos_leidos: 0, created_at: "2026-12-01T10:00:00Z",
      }],
    }),
    useAdjuntosCorreo: () => ({
      isLoading: false,
      data: [{
        id: 1, cuenta_id: "c1", remitente: "Cash Elche <a@b.es>", asunto: "Factura R1865", recibido_at: "2026-12-01T10:00:00Z",
        nombre: "R1865.pdf", estado: "guardado", factura_id: 44, drive_id: "1O0e7zMlDIii-EPou9", drive_ruta: "FACTURAS / CASH ELCHE / 2026-11 Noviembre / R1865.pdf",
        error: null, created_at: "2026-12-01T10:00:00Z",
      }],
    }),
    useImportacionesDrive: () => ({
      isLoading: false,
      error: null,
      data: [{
        id: "i1", carpeta_id: "1AbCdEfGhIjKlMnOp", nombre: "Facturas 2025", estado: "leyendo", carpetas_vistas: 3, encontrados: 40,
        leidos: 12, repetidos: 2, saltados: 0, errores: 1, ultimo_error: null, terminada_at: null, created_at: "2026-12-01T10:00:00Z",
      }],
    }),
    useImportarDrive: mutacion,
    useCancelarImportacion: mutacion,
    useRevisarCorreo: mutacion,
    useBorrarCuentaCorreo: mutacion,
    useGuardarCuentaCorreo: mutacion,
    useRemitentesExcluidos: () => ({ isLoading: false, data: [{ id: "r1", patron: "google.com" }, { id: "r2", patron: "openai.com" }] }),
    useAnadirRemitenteExcluido: mutacion,
    useQuitarRemitenteExcluido: () => ({ mutate: mutar, isPending: false }),
  };
});

describe("TabCorreo", () => {
  beforeEach(() => mutar.mockReset());

  it("enseña las cuentas con su error y lo que ha llegado, con su carpeta de Drive", () => {
    render(<TabCorreo />);
    expect(screen.getByText("Facturas")).toBeInTheDocument();
    expect(screen.getByText(/no acepta el usuario/)).toBeInTheDocument();
    expect(screen.getByText("R1865.pdf")).toBeInTheDocument();
    expect(screen.getByText("En Drive")).toBeInTheDocument();
    expect(screen.getByText("FACTURAS / CASH ELCHE / 2026-11 Noviembre / R1865.pdf")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver factura" })).toHaveAttribute("href", "/super-admin/facturas?tab=compras&modo=documentos&doc=44");
  });

  it("con Gmail pide la contraseña de aplicación y guarda por la función", async () => {
    mutar.mockResolvedValue({ ok: true, id: "c2" });
    render(<TabCorreo />);
    fireEvent.click(screen.getByRole("button", { name: /Añadir cuenta/ }));
    fireEvent.change(screen.getByLabelText("Correo"), { target: { value: "cristaleriabv@gmail.com" } });
    expect(screen.getByLabelText("Contraseña de aplicación")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Contraseña de aplicación"), { target: { value: "abcd efgh ijkl mnop" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await vi.waitFor(() => expect(mutar).toHaveBeenCalled());
    expect(mutar.mock.calls[0][0]).toMatchObject({ email: "cristaleriabv@gmail.com", servidor: "imap.gmail.com", usuario: "cristaleriabv@gmail.com", probar: false });
  });

  it("importa una carpeta de Drive pegando su enlace y enseña el avance", async () => {
    mutar.mockResolvedValue({ ok: true, id: "i2", nombre: "Facturas viejas" });
    render(<TabCorreo />);
    expect(screen.getByText("Facturas 2025")).toHaveAttribute("href", "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp");
    expect(screen.getByText("Importando")).toBeInTheDocument();
    expect(screen.getByText(/12 de 40 leídas · 2 repetidas · 1 con error · 3 carpetas miradas/)).toBeInTheDocument();
    const url = "https://drive.google.com/drive/folders/1XyZ0123456789abc?usp=sharing";
    fireEvent.change(screen.getByLabelText("Enlace de la carpeta"), { target: { value: url } });
    fireEvent.click(screen.getByRole("button", { name: /^Importar$/ }));
    await vi.waitFor(() => expect(mutar).toHaveBeenCalledWith(url));
    fireEvent.click(screen.getByRole("button", { name: "Parar Facturas 2025" }));
    await vi.waitFor(() => expect(mutar).toHaveBeenCalledWith("i1"));
  });

  it("enseña los remitentes que no se leen y añade uno normalizado", async () => {
    render(<TabCorreo />);
    expect(screen.getByText("google.com")).toBeInTheDocument();
    expect(screen.getByText("openai.com")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Remitente que no se lee"), { target: { value: "Avisos <AVISOS@Banco.es>" } });
    fireEvent.click(screen.getByRole("button", { name: /Añadir$/ }));
    await vi.waitFor(() => expect(mutar).toHaveBeenCalledWith("avisos@banco.es"));
    fireEvent.click(screen.getByRole("button", { name: "Quitar google.com" }));
    expect(mutar).toHaveBeenCalledWith("r1", expect.anything());
  });
});
