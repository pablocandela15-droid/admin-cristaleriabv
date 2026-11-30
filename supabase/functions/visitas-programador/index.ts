// visitas-programador: tarea de cada hora de Visitas técnicas (pg_cron → visitas_disparar()). verify_jwt = false;
// la protege OCR_TRABAJOS_SECRET (cabecera x-ocr-secret). Ver ./logica.ts.
import { jsonResponse, verificarSecreto } from "../_shared/secreto-servidor.ts";
import { contextoDeno } from "../_shared/visitas/contexto.ts";
import { ejecutarProgramador } from "./logica.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  const denegado = verificarSecreto(req, Deno.env.get("OCR_TRABAJOS_SECRET"));
  if (denegado) return denegado;
  try {
    return jsonResponse({ ok: true, ...(await ejecutarProgramador(contextoDeno("visitas-programador"))) });
  } catch (e) {
    console.error("[visitas-programador]", (e as Error).message);
    return jsonResponse({ ok: false, error: (e as Error).message }, 500);
  }
});
