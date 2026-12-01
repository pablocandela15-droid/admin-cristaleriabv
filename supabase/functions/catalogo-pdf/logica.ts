// ============================================================================
//  catalogo-pdf · lógica (sin Deno ni red: se prueba con vitest)
// ----------------------------------------------------------------------------
//  Pasarela del PDF de un catálogo de proveedor para las fotos del chat de
//  Proyectos: el navegador pinta la página con pdf.js, pero los PDF están en
//  Drive o en webs de proveedores que no dejan leerlos desde el panel (CORS).
//
//    GET ?catalogo=<catalogo_id>   (JWT + «Ver» en Proyectos o Facturas)
//      → 200/206 el PDF (pasa la cabecera Range: pdf.js baja solo los trozos
//        que necesita si el origen lo permite)
//      → 400 sin catálogo · 404 catálogo sin URL · 502 el origen falló
//
//  Solo sirve URLs de `catalogos_paginas` (nunca una que mande el navegador).
// ============================================================================

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, range",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Expose-Headers": "Accept-Ranges, Content-Range, Content-Length",
};

export interface DependenciasPdf {
  autorizar: (req: Request) => Promise<{ ok: true; userId: string } | { ok: false; response: Response }>;
  urlCatalogo: (catalogoId: string) => Promise<string | null>;
  fetch?: typeof fetch;
}

const error = (status: number, mensaje: string) =>
  new Response(JSON.stringify({ error: mensaje }), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

/** Enlace «ver» de Drive → descarga directa; el resto, tal cual. */
export function urlDescarga(url: string): string {
  const m = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([\w-]{10,})/.exec(url);
  return m ? `https://drive.usercontent.google.com/download?id=${m[1]}&export=download&confirm=t` : url;
}

export async function manejarPdf(req: Request, deps: DependenciasPdf): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET") return error(405, "Método no permitido.");
  const auth = await deps.autorizar(req);
  if (!auth.ok) return auth.response;

  const id = new URL(req.url).searchParams.get("catalogo")?.trim() ?? "";
  if (!/^[a-z0-9][a-z0-9-]{2,120}$/.test(id)) return error(400, "Falta el catálogo.");
  const url = await deps.urlCatalogo(id);
  if (!url || !/^https:\/\//.test(url)) return error(404, "Ese catálogo no tiene PDF enlazado.");

  const cabeceras: Record<string, string> = { "User-Agent": "Mozilla/5.0 (panel Cristaleria BV)" };
  const rango = req.headers.get("range");
  if (rango && /^bytes=\d+-\d*$/.test(rango)) cabeceras.Range = rango;
  let r: Response;
  try {
    r = await (deps.fetch ?? fetch)(urlDescarga(url), { headers: cabeceras, redirect: "follow" });
  } catch {
    return error(502, "No se ha podido descargar el PDF del catálogo.");
  }
  const tipo = r.headers.get("content-type") ?? "";
  if ((r.status !== 200 && r.status !== 206) || tipo.includes("text/html")) {
    await r.body?.cancel().catch(() => {});
    return error(502, "No se ha podido descargar el PDF del catálogo.");
  }
  const salida = new Headers({ ...CORS, "Content-Type": "application/pdf", "Cache-Control": "private, max-age=3600" });
  for (const h of ["content-length", "content-range", "accept-ranges"]) {
    const v = r.headers.get(h);
    if (v) salida.set(h, v);
  }
  return new Response(r.body, { status: r.status, headers: salida });
}
