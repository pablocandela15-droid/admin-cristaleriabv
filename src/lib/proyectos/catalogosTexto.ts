/**
 * Lee un texto de catálogo (.md con cabecera YAML sencilla entre `---`: id, proveedor, titulo, url, nota…) y lo parte
 * en páginas para catalogos_paginas. Es la misma lógica que scripts/catalogos-a-sql.mjs (si cambias una, cambia la
 * otra): marcas «[**Page N**]()», pie «Página N de M», líneas `---` o trozos de ~4000 caracteres.
 */
export interface FilaCatalogo {
  catalogo_id: string; proveedor: string; titulo: string; url: string | null; pagina: number; texto: string; uso_interno: boolean;
}

const MAX_PAGINA = 60000;

export function limpiar(p: string): string {
  let t = p
    .replace(/\[\*\*Page \d+\*\*\]\([^)]*\)/g, "")
    .replace(/^\|?[\s:|-]*\|[\s:|-]*$/gm, "")
    .replace(/(\s*\|\s*)+/g, " | ")
    .replace(/\*\*|__/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n");
  t = t
    .split("\n")
    .filter((l) => l.replace(/[\W_]/gu, "").length >= 3 || /\d{3,}/.test(l))
    .join("\n")
    .replace(/\\([=+\-*#])/g, "$1");
  return t.trim();
}

export function leerCatalogo(texto: string): FilaCatalogo[] {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(texto);
  if (!m) throw new Error("Falta la cabecera entre ---");
  const meta: Record<string, string> = {};
  for (const linea of m[1].split("\n")) {
    const i = linea.indexOf(":");
    if (i > 0) meta[linea.slice(0, i).trim()] = linea.slice(i + 1).trim();
  }
  if (!meta.id || !meta.proveedor || !meta.titulo) throw new Error("La cabecera necesita id, proveedor y titulo");
  const cuerpo = texto.slice(m[0].length);
  let titulo = meta.titulo;
  let paginas: string[];
  const marcas = [...cuerpo.matchAll(/\[\*\*Page (\d+)\*\*\]\([^)]*\)/g)];
  const pies = [...cuerpo.matchAll(/P[áa]gina (\d+) de (\d+)/g)];
  if (marcas.length <= 3 && pies.length > 3) {
    // El pie cierra su página: lo que hay desde el pie anterior es la página N.
    const porNumero = new Map<number, string>();
    let desde = 0;
    for (const pie of pies) {
      const fin = pie.index + pie[0].length;
      const n = Number(pie[1]);
      porNumero.set(n, (porNumero.get(n) ?? "") + cuerpo.slice(desde, fin));
      desde = fin;
    }
    const max = Math.max(...porNumero.keys());
    if (desde < cuerpo.length) porNumero.set(max, porNumero.get(max) + cuerpo.slice(desde));
    paginas = Array.from({ length: max }, (_, k) => porNumero.get(k + 1) ?? "");
  } else if (marcas.length > 3) {
    const porNumero = new Map<number, string>();
    marcas.forEach((mk, j) => {
      const fin = j + 1 < marcas.length ? marcas[j + 1].index : cuerpo.length;
      porNumero.set(Number(mk[1]), cuerpo.slice(mk.index + mk[0].length, fin));
    });
    const max = Math.max(...porNumero.keys());
    paginas = Array.from({ length: max }, (_, k) => porNumero.get(k + 1) ?? "");
  } else {
    paginas = cuerpo.split(/\n---\n/);
    if (paginas.length <= 3 && cuerpo.length > 4000) {
      paginas = [];
      let actual = "";
      for (const parrafo of cuerpo.split("\n\n")) {
        if (actual && actual.length + parrafo.length > 4000) {
          paginas.push(actual);
          actual = "";
        }
        actual += `${parrafo}\n\n`;
      }
      if (actual) paginas.push(actual);
      titulo += " (por partes, sin nº de página)";
    }
  }
  const interno = meta.id.startsWith("gme--") || /^interno$/i.test(meta.uso ?? "") || /uso interno/i.test(meta.nota ?? "");
  const filas: FilaCatalogo[] = [];
  paginas.forEach((p, i) => {
    if (p.replace(/\W/gu, "").length < 20) return;
    filas.push({
      catalogo_id: meta.id,
      proveedor: meta.proveedor,
      titulo,
      url: meta.url || null,
      pagina: i + 1,
      texto: limpiar(p).slice(0, MAX_PAGINA),
      uso_interno: interno,
    });
  });
  return filas;
}


/** Las filas de un mismo catálogo, en el formato de chat_catalogos_importar. */
export function paraImportar(filas: FilaCatalogo[]) {
  const f = filas[0];
  return {
    catalogo_id: f.catalogo_id, proveedor: f.proveedor, titulo: f.titulo, url: f.url, uso_interno: f.uso_interno,
    paginas: filas.map((x) => ({ pagina: x.pagina, texto: x.texto })),
  };
}
