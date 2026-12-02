// Genera la carga de la base de conocimiento de fotos del chat (public.chat_fotos_conocimiento) a partir de los JSON de
// supabase/conocimiento/. Uso: node scripts/conocimiento-a-sql.mjs > fichero.sql   (repetirlo es seguro: upsert)
import { readFileSync, readdirSync } from "node:fs";
import { filasCatalogo } from "../supabase/conocimiento/filas.mjs";

const lit = (v) => (v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const arr = (a) => `array[${a.map(lit).join(", ")}]::text[]`;
const dir = "supabase/conocimiento";
const ficheros = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
const salida = [];
for (const f of ficheros) {
  const cat = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
  const filas = filasCatalogo(cat);
  salida.push(`-- ${cat.proveedor} · ${cat.titulo}: ${filas.length} fotos`);
  salida.push("insert into public.chat_fotos_conocimiento (id, catalogo_id, catalogo_titulo, proveedor, categoria, modelo, atributos, palabras_clave, imagen, ancho, alto, pagina, orden) values");
  salida.push(filas.map((r) => `(${[lit(r.id), lit(r.catalogo_id), lit(r.catalogo_titulo), lit(r.proveedor), lit(r.categoria), lit(r.modelo), `${lit(JSON.stringify(r.atributos))}::jsonb`, arr(r.palabras_clave), lit(r.imagen), lit(r.ancho), lit(r.alto), lit(r.pagina), lit(r.orden)].join(", ")})`).join(",\n"));
  salida.push("on conflict (id) do update set catalogo_id = excluded.catalogo_id, catalogo_titulo = excluded.catalogo_titulo, proveedor = excluded.proveedor,");
  salida.push("  categoria = excluded.categoria, modelo = excluded.modelo, atributos = excluded.atributos, palabras_clave = excluded.palabras_clave,");
  salida.push("  imagen = excluded.imagen, ancho = excluded.ancho, alto = excluded.alto, pagina = excluded.pagina, orden = excluded.orden, actualizado_en = now();");
  salida.push("");
}
process.stdout.write(salida.join("\n"));
