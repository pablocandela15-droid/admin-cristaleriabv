import { describe, expect, it } from "vitest";
import {
  esPromocion,
  remitenteExcluido,
  carpetaMes,
  carpetaProveedor,
  evaluarAdjunto,
  fechaImap,
  nombreArchivo,
  palabraClave,
  rutaDrive,
  textoDeHtml,
  tipoAdmitido,
} from "../filtro.ts";

describe("palabraClave", () => {
  it("encuentra adjunto, adjuntado y factura en asunto o texto, sin tildes ni mayúsculas", () => {
    expect(palabraClave("Le envío ADJUNTO el pedido")).toBe("adjunto");
    expect(palabraClave("", "Os he adjuntado el albarán")).toBe("adjuntado");
    expect(palabraClave("Factura nº 1865")).toBe("factura");
    expect(palabraClave("FACTÚRA de noviembre")).toBe("factura");
    expect(palabraClave("Adjuntamos documentación")).toBe("adjuntamos");
    expect(palabraClave(null, undefined, "Facturas pendientes")).toBe("facturas");
  });
  it("no salta con correos que no lo dicen ni con palabras que solo lo contienen", () => {
    expect(palabraClave("Hola, ¿quedamos mañana?", "Un saludo")).toBeNull();
    expect(palabraClave("preadjunto")).toBeNull();
    expect(palabraClave(null, "")).toBeNull();
  });
});

describe("textoDeHtml", () => {
  it("quita etiquetas, estilos y entidades", () => {
    expect(textoDeHtml("<style>p{}</style><p>Le env&iacute;o la <b>factura</b>&nbsp;ya</p>")).toBe("Le envío la factura ya");
  });
});

describe("adjuntos", () => {
  it("admite PDF e imágenes por tipo o por extensión", () => {
    expect(tipoAdmitido("application/pdf", "x")).toBe("application/pdf");
    expect(tipoAdmitido("application/octet-stream", "R1865.PDF")).toBe("application/pdf");
    expect(tipoAdmitido("image/jpg", null)).toBe("image/jpeg");
    expect(tipoAdmitido("application/zip", "a.zip")).toBeNull();
  });
  it("descarta lo grande, lo vacío y las imágenes incrustadas (logos)", () => {
    expect(evaluarAdjunto({ nombre: "f.pdf", mime: "application/pdf", bytes: 2000, disposicion: "attachment" })).toEqual({ ok: true, tipo: "application/pdf" });
    expect(evaluarAdjunto({ nombre: "f.pdf", mime: "application/pdf", bytes: 11 * 1024 * 1024, disposicion: null })).toEqual({ ok: false, motivo: "grande" });
    expect(evaluarAdjunto({ nombre: "f.pdf", mime: "application/pdf", bytes: 0, disposicion: null })).toEqual({ ok: false, motivo: "vacio" });
    expect(evaluarAdjunto({ nombre: "logo.png", mime: "image/png", bytes: 4000, disposicion: "inline" })).toEqual({ ok: false, motivo: "imagen_incrustada" });
    expect(evaluarAdjunto({ nombre: null, mime: "image/jpeg", bytes: 400_000, disposicion: "inline" })).toEqual({ ok: false, motivo: "imagen_incrustada" });
    // Solo PDF: las fotos ya no se leen.
    expect(evaluarAdjunto({ nombre: "foto.jpg", mime: "image/jpeg", bytes: 400_000, disposicion: "attachment" })).toEqual({ ok: false, motivo: "imagen" });
    expect(evaluarAdjunto({ nombre: "Promocion_navidad.pdf", mime: "application/pdf", bytes: 90_000, disposicion: "attachment" })).toEqual({ ok: false, motivo: "promocion" });
    expect(evaluarAdjunto({ nombre: "Factura R1865.pdf", mime: "application/pdf", bytes: 90_000, disposicion: "attachment" })).toEqual({ ok: true, tipo: "application/pdf" });
  });
  it("nombre de fichero seguro, con extensión", () => {
    const d = new Date("2026-12-01T10:00:00Z");
    expect(nombreArchivo("R1865.pdf", "application/pdf", d)).toBe("R1865.pdf");
    expect(nombreArchivo("a/b:c", "application/pdf", d)).toBe("a_b_c.pdf");
    expect(nombreArchivo(null, "image/jpeg", d)).toBe("factura-2026-12-01.jpg");
  });
});

describe("carpetas de Drive (como en el restaurante)", () => {
  it("proveedor / AAAA-MM Mes", () => {
    expect(carpetaMes("2026-11-27")).toBe("2026-11 Noviembre");
    expect(carpetaMes(new Date("2026-01-05T00:00:00Z"))).toBe("2026-01 Enero");
    expect(carpetaMes("hola")).toBeNull();
    expect(carpetaProveedor("  Vidrios / Levante  S.L. ")).toBe("Vidrios - Levante S.L.");
    expect(carpetaProveedor("")).toBe("Sin proveedor");
    expect(rutaDrive("CASH ELCHE", "2026-11-03", new Date("2026-12-01T00:00:00Z"))).toEqual(["CASH ELCHE", "2026-11 Noviembre"]);
    expect(rutaDrive(null, null, new Date("2026-12-01T00:00:00Z"))).toEqual(["Sin proveedor", "2026-12 Diciembre"]);
  });
  it("fecha IMAP", () => {
    expect(fechaImap(new Date("2026-11-24T08:00:00Z"))).toBe("24-Nov-2026");
  });
});

describe("esPromocion", () => {
  it("reconoce la publicidad por el asunto o el nombre del fichero", () => {
    for (const t of ["Ofertas de diciembre", "PROMOCIÓN exclusiva", "Newsletter nº 12", "Catálogo 2027.pdf", "Black Friday -30%", "folleto_vidrios.pdf", "Descuentos para ti"]) {
      expect(esPromocion(t), t).toBe(true);
    }
  });
  it("no confunde una factura con una promoción", () => {
    for (const t of ["Factura R1865", "Adjunto factura noviembre", "Albarán 2234.pdf", "Fra. 2026-118 Vidrios Levante", null, ""]) {
      expect(esPromocion(t), String(t)).toBe(false);
    }
  });
});

describe("remitenteExcluido", () => {
  const lista = ["google.com", "@openai.com", "avisos@banco.es"];
  it("por dominio (con subdominios), @dominio o dirección exacta", () => {
    expect(remitenteExcluido("Google <no-reply@accounts.google.com>", lista)).toBe(true);
    expect(remitenteExcluido("payments-noreply@google.com", lista)).toBe(true);
    expect(remitenteExcluido("OpenAI <noreply@OpenAI.com>", lista)).toBe(true);
    expect(remitenteExcluido("Banco <avisos@banco.es>", lista)).toBe(true);
  });
  it("no confunde dominios parecidos ni otros remitentes", () => {
    expect(remitenteExcluido("Pablo <pablo@gmail.com>", lista)).toBe(false);
    expect(remitenteExcluido("x@notgoogle.com", lista)).toBe(false);
    expect(remitenteExcluido("otro@banco.es", lista)).toBe(false);
    expect(remitenteExcluido(null, lista)).toBe(false);
    expect(remitenteExcluido("a@google.com", [])).toBe(false);
  });
});
