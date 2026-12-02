// Convierte los textos de catálogos de proveedores (.md con cabecera YAML
// sencilla entre `---`) en una migración que rellena `catalogos_paginas`, la
// base de conocimiento del chat de Proyectos.
//
//   node scripts/catalogos-a-sql.mjs <carpeta-con-los-md> <migracion.sql> [<rollback.sql>]
//
// Páginas: si el texto trae marcas «[**Page N**]()», se parte por ellas (N es
// la página del PDF); si no, por las líneas `---`; y si así sale un único
// bloque grande, en trozos de ~4000 caracteres (el título lo avisa: «por
// partes, sin nº de página»). Las tarifas que imprimen «Página N de M» al pie
// se parten por ese pie. Son de uso interno los `gme--…` y los que dicen
// «uso: interno» o «Uso interno» en la cabecera (tarifas con precios propios).
// Las filas se insertan con upsert por (catalogo_id, pagina): repetir es seguro.
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const MAX_PAGINA = 60000;

export function limpiar(p) {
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

export function leerCatalogo(texto) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(texto);
  if (!m) throw new Error("Falta la cabecera entre ---");
  const meta = {};
  for (const linea of m[1].split("\n")) {
    const i = linea.indexOf(":");
    if (i > 0) meta[linea.slice(0, i).trim()] = linea.slice(i + 1).trim();
  }
  if (!meta.id || !meta.proveedor || !meta.titulo) throw new Error("La cabecera necesita id, proveedor y titulo");
  const cuerpo = texto.slice(m[0].length);
  let titulo = meta.titulo;
  let paginas;
  const marcas = [...cuerpo.matchAll(/\[\*\*Page (\d+)\*\*\]\([^)]*\)/g)];
  const pies = [...cuerpo.matchAll(/P[áa]gina (\d+) de (\d+)/g)];
  if (marcas.length <= 3 && pies.length > 3) {
    // El pie cierra su página: lo que hay desde el pie anterior es la página N.
    const porNumero = new Map();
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
    const porNumero = new Map();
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
  const filas = [];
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

const q = (s) => (s == null ? "null" : `'${String(s).replace(/'/g, "''")}'`);

export function sqlFilas(filas, tamLote = 100000) {
  const sentencias = [];
  let lote = [];
  let tam = 0;
  const volcar = () => {
    if (!lote.length) return;
    sentencias.push(
      "insert into public.catalogos_paginas (catalogo_id, proveedor, titulo, url, pagina, texto, uso_interno) values\n" +
        lote.join(",\n") +
        "\non conflict (catalogo_id, pagina) do update set texto = excluded.texto, titulo = excluded.titulo, proveedor = excluded.proveedor, url = excluded.url, uso_interno = excluded.uso_interno;\n",
    );
    lote = [];
    tam = 0;
  };
  for (const f of filas) {
    const v = `(${q(f.catalogo_id)}, ${q(f.proveedor)}, ${q(f.titulo)}, ${q(f.url)}, ${f.pagina}, ${q(f.texto)}, ${f.uso_interno})`;
    if (tam + v.length > tamLote) volcar();
    lote.push(v);
    tam += v.length;
  }
  volcar();
  return sentencias.join("\n");
}

async function main() {
  const [carpeta, salida, rollback] = process.argv.slice(2);
  if (!carpeta || !salida) {
    console.error("Uso: node scripts/catalogos-a-sql.mjs <carpeta> <migracion.sql> [<rollback.sql>]");
    process.exit(1);
  }
  const ficheros = (await readdir(carpeta)).filter((f) => f.endsWith(".md")).sort();
  const filas = [];
  const ids = [];
  for (const f of ficheros) {
    const de = leerCatalogo(await readFile(path.join(carpeta, f), "utf8"));
    if (de.length) ids.push(de[0].catalogo_id);
    filas.push(...de);
    console.log(`${f}: ${de.length} páginas`);
  }
  const cabecera = `-- Textos de catálogos de proveedores para el chat de Proyectos (${ids.length} catálogos, ${filas.length} páginas).\n-- Generado con scripts/catalogos-a-sql.mjs; repetirlo es seguro (upsert).\n\n`;
  // Al regenerar un catálogo, las páginas que ya no existen se quitan.
  const limpiarSobrantes = ids
    .map((id) => {
      const paginas = filas.filter((f) => f.catalogo_id === id).map((f) => f.pagina);
      return `delete from public.catalogos_paginas where catalogo_id = ${q(id)} and pagina <> all (array[${paginas.join(",")}]);`;
    })
    .join("\n");
  await writeFile(salida, `${cabecera}${sqlFilas(filas)}\n${limpiarSobrantes}\n`);
  if (rollback) {
    await writeFile(rollback, `-- Vuelta atrás de ${path.basename(salida)}: quita las páginas de estos catálogos.\ndelete from public.catalogos_paginas where catalogo_id in (${ids.map(q).join(", ")});\n`);
  }
  console.log(`${filas.length} páginas de ${ids.length} catálogos → ${salida}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
