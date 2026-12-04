#!/usr/bin/env node
// ============================================================================
//  Evalúa el chat de la web con la batería de scripts/web-chat-preguntas.json
// ----------------------------------------------------------------------------
//  Lanza cada pregunta (o conversación) contra la función web-chat y corrige la
//  respuesta: tiene que decir lo de `debe` (cada grupo, alguna alternativa) y no
//  decir nada de `no_debe` (datos inventados). Da el % de acierto, el tiempo de
//  respuesta y las que fallan.
//
//    node scripts/evaluar-web-chat.mjs --url https://<ref>.supabase.co --clave <publishable> [--solo id1,id2] [--json]
//    node scripts/evaluar-web-chat.mjs --corregir respuestas.json      (corrige respuestas ya guardadas: [{id, respuesta}])
//
//  Ojo: cada pregunta cuenta para los límites de Web › Asistente (por IP y hora,
//  por día y gasto al mes). Para una batería entera, sube el límite por IP un
//  rato y déjalo como estaba al acabar.
// ============================================================================
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));

/** Minúsculas y sin acentos (la ñ se queda) para comparar. */
export function normalizar(t) {
  return String(t ?? "")
    .toLowerCase()
    .replace(/ñ/g, "\u0001")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\u0001/g, "ñ");
}

/** Corrige una respuesta: { ok, faltan: [grupo…], sobran: [patrón…] }. */
export function corregir(pregunta, respuesta) {
  const r = normalizar(respuesta);
  const faltan = (pregunta.debe ?? []).filter((grupo) => !grupo.some((alt) => new RegExp(normalizar(alt), "i").test(r)));
  const sobran = (pregunta.no_debe ?? []).filter((p) => new RegExp(normalizar(p), "im").test(r));
  return { ok: faltan.length === 0 && sobran.length === 0, faltan, sobran };
}

export function cargarPreguntas(fichero = resolve(AQUI, "web-chat-preguntas.json")) {
  return JSON.parse(readFileSync(fichero, "utf8")).preguntas;
}

/** Mensajes para la función: la conversación con respuestas de relleno entre medias, o la pregunta suelta. */
export function mensajesDe(pregunta, respuestasPrevias = []) {
  const turnos = pregunta.conversacion ?? [pregunta.q];
  const out = [];
  turnos.forEach((t, i) => {
    out.push({ role: "user", content: t });
    if (i < turnos.length - 1) out.push({ role: "assistant", content: respuestasPrevias[i] ?? "De acuerdo." });
  });
  return out;
}

async function preguntar(url, clave, mensajes) {
  const t0 = Date.now();
  const res = await fetch(`${url.replace(/\/$/, "")}/functions/v1/web-chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: clave, Authorization: `Bearer ${clave}` },
    body: JSON.stringify({ messages: mensajes, page: "/evaluacion" }),
  });
  const datos = await res.json().catch(() => ({}));
  return { ms: Date.now() - t0, modo: datos.modo, motivo: datos.motivo, respuesta: datos.reply ?? "", fotos: (datos.fotos ?? []).length };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
  let preguntas = cargarPreguntas();
  const solo = opt("solo")?.split(",");
  if (solo) preguntas = preguntas.filter((p) => solo.includes(p.id));

  const resultados = [];
  if (opt("corregir")) {
    const guardadas = new Map(JSON.parse(readFileSync(opt("corregir"), "utf8")).map((x) => [x.id, x]));
    for (const p of preguntas) {
      const g = guardadas.get(p.id);
      if (g) resultados.push({ id: p.id, cat: p.cat, ...g, ...corregir(p, g.respuesta) });
    }
  } else {
    const url = opt("url") ?? process.env.SUPABASE_URL;
    const clave = opt("clave") ?? process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !clave) throw new Error("Faltan --url y --clave (o SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY).");
    for (const p of preguntas) {
      // En las conversaciones, los turnos previos se preguntan de verdad para que el contexto sea real.
      const previas = [];
      for (let i = 0; p.conversacion && i < p.conversacion.length - 1; i++) {
        previas.push((await preguntar(url, clave, mensajesDe({ conversacion: p.conversacion.slice(0, i + 1) }, previas))).respuesta);
      }
      const r = await preguntar(url, clave, mensajesDe(p, previas));
      resultados.push({ id: p.id, cat: p.cat, ...r, ...(r.modo === "ia" ? corregir(p, r.respuesta) : { ok: false, faltan: [], sobran: [`modo ${r.modo}: ${r.motivo}`] }) });
      process.stderr.write(resultados.at(-1).ok ? "." : "x");
    }
    process.stderr.write("\n");
  }

  if (args.includes("--json")) {
    console.log(JSON.stringify(resultados, null, 2));
    return;
  }
  const bien = resultados.filter((r) => r.ok).length;
  const tiempos = resultados.map((r) => r.ms).filter(Number.isFinite).sort((a, b) => a - b);
  console.log(`Acierto: ${bien}/${resultados.length} (${((100 * bien) / Math.max(1, resultados.length)).toFixed(1)} %)`);
  if (tiempos.length) console.log(`Tiempo: mediana ${tiempos[Math.floor(tiempos.length / 2)]} ms · p90 ${tiempos[Math.floor(tiempos.length * 0.9)]} ms`);
  for (const r of resultados.filter((x) => !x.ok)) {
    console.log(`\n✗ ${r.id} (${r.cat})${r.faltan.length ? ` · falta: ${r.faltan.map((g) => g.join(" | ")).join(" ; ")}` : ""}${r.sobran.length ? ` · sobra: ${r.sobran.join(" ; ")}` : ""}\n  ${String(r.respuesta).replace(/\s+/g, " ").slice(0, 400)}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
