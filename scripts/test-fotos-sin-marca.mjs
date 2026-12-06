// Fotos del catálogo sin la marca en el nombre (supabase/migrations/20261206190000_fotos_catalogo_sin_marca.sql) y su
// vuelta atrás, contra un Postgres en memoria (PGlite) con las columnas que tocan. Nunca toca Supabase. Va dentro de
// `npm run test:nucleo:db`.
//
// Cubre: ids e imágenes del catálogo de Profiltek pasan a «sa310-negro» y «/conocimiento/mamparas/sa310-negro.webp»;
// las variantes del simulador apuntan a la foto nueva; otros catálogos y fotos subidas no se tocan; la imagen nueva
// cumple el CHECK; aplicarla dos veces no cambia nada; la vuelta atrás deja los nombres como estaban.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20261206190000_fotos_catalogo_sin_marca.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20261206190000_fotos_catalogo_sin_marca_ROLLBACK.sql", "utf8");
const CAT = "profiltek--catalogo-seleccion-2026-27";

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };

const db = await PGlite.create();
await db.exec(`
  create table public.chat_fotos_conocimiento (
    id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,120}$'),
    catalogo_id text not null, categoria text not null,
    imagen text not null check ((imagen ~ '^(/conocimiento/[a-z0-9/_.-]+|https://[^\\s]+)$') and char_length(imagen) <= 1000)
  );
  create table public.web_simulador_vistas (modelo_id text not null, color text not null, foto_origen text not null, primary key (modelo_id, color));
  insert into public.chat_fotos_conocimiento values
    ('profiltek-sa310-negro', '${CAT}', 'mamparas', '/conocimiento/profiltek/profiltek-sa310-negro.webp'),
    ('profiltek-ec226-plata-2', '${CAT}', 'mamparas', '/conocimiento/profiltek/profiltek-ec226-plata-2.webp'),
    ('aramar-x1', 'aramar--cat', 'mamparas', '/conocimiento/aramar/aramar-x1.webp'),
    ('subida-1', '${CAT}', 'mamparas', 'https://x.supabase.co/storage/v1/object/public/web-fotos/a.webp');
  insert into public.web_simulador_vistas values
    ('${CAT}:salma-sa310', 'plata', 'profiltek-sa310-negro'),
    ('aramar--cat:x1', 'negro', 'aramar-x1');
`);
const fotos = async () => (await db.query("select id, imagen from public.chat_fotos_conocimiento order by id")).rows;
const vistas = async () => (await db.query("select modelo_id, foto_origen from public.web_simulador_vistas order by modelo_id")).rows;
const ANTES = { fotos: await fotos(), vistas: await vistas() };

await db.exec(MIGRACION);
const DESPUES = [
  { id: "aramar-x1", imagen: "/conocimiento/aramar/aramar-x1.webp" },
  { id: "ec226-plata-2", imagen: "/conocimiento/mamparas/ec226-plata-2.webp" },
  { id: "sa310-negro", imagen: "/conocimiento/mamparas/sa310-negro.webp" },
  { id: "subida-1", imagen: "https://x.supabase.co/storage/v1/object/public/web-fotos/a.webp" },
];
igual(await fotos(), DESPUES, "las fotos del catálogo pierden la marca; las de otros catálogos y las subidas, igual");
igual(await vistas(), [
  { modelo_id: "aramar--cat:x1", foto_origen: "aramar-x1" },
  { modelo_id: `${CAT}:salma-sa310`, foto_origen: "sa310-negro" },
], "las variantes del simulador apuntan a la foto con el nombre nuevo");
await db.exec(MIGRACION);
igual(await fotos(), DESPUES, "aplicarla dos veces no cambia nada");

await db.exec(ROLLBACK);
igual({ fotos: await fotos(), vistas: await vistas() }, ANTES, "la vuelta atrás deja los nombres como estaban");
await db.exec(MIGRACION);
igual(await fotos(), DESPUES, "y se puede volver a aplicar");

console.log(`test-fotos-sin-marca: ${comprobaciones} comprobaciones OK`);
