// @vitest-environment node
/** Edge Function catalogo-pdf sin red: permiso, solo URLs de la base, Range y Drive. */
import { describe, expect, it, vi } from "vitest";
import { manejarPdf, urlDescarga, type DependenciasPdf } from "../logica.ts";

const pdf = (status = 200, extra: Record<string, string> = {}) =>
  new Response("%PDF-1.7", { status, headers: { "content-type": "application/pdf", "content-length": "8", "accept-ranges": "bytes", ...extra } });

function deps(over: Partial<DependenciasPdf> = {}): DependenciasPdf {
  return {
    autorizar: async () => ({ ok: true, userId: "u1" }),
    urlCatalogo: vi.fn(async () => "https://www.vbh.com.es/v.pdf"),
    fetch: vi.fn(async () => pdf()),
    ...over,
  };
}
const pedir = (q: string, headers: Record<string, string> = {}) => new Request(`https://x/functions/v1/catalogo-pdf?${q}`, { headers });

describe("catalogo-pdf", () => {
  it("sirve el PDF del catálogo y deja leer las cabeceras de rangos", async () => {
    const d = deps();
    const r = await manejarPdf(pedir("catalogo=vbh--ventana"), d);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect(r.headers.get("access-control-expose-headers")).toContain("Content-Range");
    expect(d.urlCatalogo).toHaveBeenCalledWith("vbh--ventana");
  });

  it("pasa el Range y devuelve el trozo (206)", async () => {
    const f = vi.fn(async () => pdf(206, { "content-range": "bytes 0-7/100" }));
    const r = await manejarPdf(pedir("catalogo=vbh--ventana", { range: "bytes=0-7" }), deps({ fetch: f as never }));
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 0-7/100");
    expect((f.mock.calls[0] as unknown[])[1]).toMatchObject({ headers: { Range: "bytes=0-7" } });
  });

  it("sin permiso, sin catálogo, sin URL o si el origen devuelve una web: no sirve nada", async () => {
    const no = new Response("no", { status: 403 });
    expect((await manejarPdf(pedir("catalogo=x-y-z"), deps({ autorizar: async () => ({ ok: false, response: no }) }))).status).toBe(403);
    expect((await manejarPdf(pedir("catalogo=../../etc"), deps())).status).toBe(400);
    expect((await manejarPdf(pedir("catalogo=nada-nada"), deps({ urlCatalogo: async () => null }))).status).toBe(404);
    const html = vi.fn(async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect((await manejarPdf(pedir("catalogo=vbh--ventana"), deps({ fetch: html as never }))).status).toBe(502);
  });

  it("los enlaces de Drive se cambian por la descarga directa", () => {
    expect(urlDescarga("https://drive.google.com/file/d/1Z3bsVBv93TiQy1Hx4xo4Kya-g5ngtzbs/view")).toBe(
      "https://drive.usercontent.google.com/download?id=1Z3bsVBv93TiQy1Hx4xo4Kya-g5ngtzbs&export=download&confirm=t",
    );
    expect(urlDescarga("https://www.vbh.com.es/v.pdf")).toBe("https://www.vbh.com.es/v.pdf");
  });
});
