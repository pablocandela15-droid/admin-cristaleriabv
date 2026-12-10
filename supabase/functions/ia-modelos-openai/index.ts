import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { exigirSuperAdmin } from "../_shared/autorizacion.ts";
import { claveOpenAI } from "../_shared/clave-openai.ts";
import { claveClaude, MARCA_CLAVE_CLAUDE } from "../_shared/ia/modelos.ts";
import { crearFetchIA, listarModelosClaude } from "../_shared/ia/proveedor.ts";
import { AcumuladorUso, registrarUso } from "../_shared/registrar-uso-ia.ts";
import { compararTiempoConstante } from "../_shared/tiempo-constante.ts";
import {
  combinarListas, compatibilidadHerramientas, cuerpoPrueba, esModeloDeChat, modelosDeRespuesta, procesoDeFuncion, proveedorDe, textoRespuesta,
  type EstadoProveedor, type ModeloOpenAI,
} from "./logica.ts";
const createClient = clienteConAuditoria(createClientBase, "ia-modelos-openai");

// ============================================================================
//  ia-modelos-openai · Centro de modelos de IA (07-nov-2026)
// ----------------------------------------------------------------------------
//  POST { accion: "sincronizar" }
//       Pide la lista de modelos a los DOS proveedores con las claves del
//       servidor (gratis): Claude (Models API, SDK oficial; 10-dic-2026) y
//       OpenAI (GET /v1/models). Del que no tenga clave o falle se conserva lo
//       que ya había (combinarListas), para no dar sus modelos por retirados.
//       → ia_modelos_registrar(): guarda la lista y genera los avisos de la
//       campana (modelo nuevo, modelo en uso retirado, en uso sin precio).
//       → { ok, total, nuevos, retirados, en_uso_no_disponibles, en_uso_sin_precio, avisos, proveedores }
//  POST { accion: "probar", modelo, funcion? }   (super admin, o el servidor con el secreto)
//       Una llamada mínima con ese modelo (los claude-… van a la API de Claude
//       por _shared/ia; el resto a chat/completions con la clave del proyecto
//       de esa función). → { ok, modelo, latencia_ms, respuesta, tokens }
//       Su gasto queda en ia_uso (función ia-modelos-openai).
//       La llamada lleva una herramienta: el resultado (admite o no Chat
//       Completions + herramientas con nuestros parámetros) se guarda en
//       ia_modelos_disponibles.compatible_herramientas/_motivo/_probado_en
//       (20261107620000) y la respuesta trae compatible_herramientas.
//
//  La llaman: pg_cron «ia-modelos-openai» (diario, x-ocr-secret = Vault
//  «ocr_trabajos_secret»; también sirve para una prueba desde SQL con
//  net.http_post, sin sacar el secreto de Vault) y un SUPER ADMIN con su JWT
//  desde Super Admin › Servicios › Modelos. verify_jwt = false (pg_net no
//  lleva JWT): la autenticación es el secreto o el super admin.
//  Las claves nunca salen de aquí: los errores se devuelven saneados.
// ============================================================================

const SECRETO = Deno.env.get("OCR_TRABAJOS_SECRET");
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENAI = "https://api.openai.com/v1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

/** Mensaje de error de OpenAI sin nada que se parezca a una clave. */
function errorSaneado(cuerpo: unknown, status: number): string {
  const m = (cuerpo as { error?: { message?: unknown } } | null)?.error?.message;
  const texto = typeof m === "string" ? m : `HTTP ${status}`;
  return texto.replace(/sk-[A-Za-z0-9_\-*.]+/g, "sk-…").replace(/Bearer\s+\S+/gi, "Bearer …").slice(0, 300);
}

// Los modelos claude-… salen hacia la API de Claude; el resto, tal cual a OpenAI.
const fetchIA = crearFetchIA({ funcion: "ia-modelos-openai", esfuerzo: "low", reintentos: 0, timeoutMs: 45_000 });

async function conTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const control = new AbortController();
  const t = setTimeout(() => control.abort(), ms);
  try {
    return await fetchIA(url, { ...init, signal: control.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Lista de OpenAI (GET /v1/models). Lanza con un mensaje saneado si falla. */
async function listarModelosOpenAI(clave: string): Promise<ModeloOpenAI[]> {
  let res: Response;
  try {
    res = await conTimeout(`${OPENAI}/models`, { headers: { Authorization: `Bearer ${clave}` } }, 20_000);
  } catch (e) {
    throw new Error(`OpenAI no responde: ${(e as Error)?.name ?? "error"}`);
  }
  const cuerpo = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${errorSaneado(cuerpo, res.status)}`);
  return modelosDeRespuesta(cuerpo);
}

function saneado(texto: string): string {
  return texto.replace(/sk-[A-Za-z0-9_\-*.]+/g, "sk-…").replace(/Bearer\s+\S+/gi, "Bearer …").slice(0, 300);
}

serve(conAuditoriaDePeticion("ia-modelos-openai", createClientBase, async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  let quien: string;
  if (req.headers.has("x-ocr-secret")) {
    if (!SECRETO) return json({ ok: false, error: "server_misconfigured" }, 500);
    if (!compararTiempoConstante(req.headers.get("x-ocr-secret") ?? "", SECRETO)) return json({ ok: false, error: "unauthorized" }, 401);
    quien = "servidor";
  } else {
    const sa = await exigirSuperAdmin(req, { crearCliente: createClient, corsHeaders });
    if (!sa.ok) return sa.response;
    quien = `usuario:${sa.userId}`;
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    // sin cuerpo = sincronizar
  }
  const accion = typeof body.accion === "string" ? body.accion : "sincronizar";
  const supabase = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });

  if (accion === "sincronizar") {
    const claveO = claveOpenAI("otros");
    const hayClaude = claveClaude() !== "";
    if (!claveO && !hayClaude) return json({ ok: false, error: "Falta la clave de la IA en el servidor (ANTHROPIC_API_KEY u OPENAI_API_KEY)" }, 500);

    const proveedores: Record<"openai" | "claude", EstadoProveedor> = { openai: "sin_clave", claude: "sin_clave" };
    const errores: string[] = [];
    let deOpenAI: ModeloOpenAI[] | null = null;
    let deClaude: ModeloOpenAI[] | null = null;
    const [rO, rC] = await Promise.allSettled([
      claveO ? listarModelosOpenAI(claveO) : Promise.resolve(null),
      hayClaude ? listarModelosClaude().then((l) => modelosDeRespuesta({ data: l })) : Promise.resolve(null),
    ]);
    if (rO.status === "fulfilled") {
      deOpenAI = rO.value;
      if (rO.value) proveedores.openai = "ok";
    } else {
      proveedores.openai = "error";
      errores.push(saneado(String((rO.reason as Error)?.message ?? rO.reason)));
    }
    if (rC.status === "fulfilled") {
      deClaude = rC.value;
      if (rC.value) proveedores.claude = "ok";
    } else {
      proveedores.claude = "error";
      errores.push(saneado(String((rC.reason as Error)?.message ?? rC.reason)));
    }
    if (!deOpenAI && !deClaude) return json({ ok: false, error: errores.join(" · ") || "No se pudo leer la lista de modelos", proveedores }, 502);

    // Del proveedor que no se ha podido consultar se conserva lo que ya había.
    const { data: actuales, error: eAct } = await supabase.from("ia_modelos_disponibles").select("id").is("retirado_en", null).limit(5000);
    if (eAct) return json({ ok: false, error: `No se pudo leer la lista guardada: ${eAct.message}` }, 500);
    const modelos = combinarListas({ openai: deOpenAI, claude: deClaude }, (actuales ?? []).map((a: { id: string }) => a.id));

    const { data, error } = await supabase.rpc("ia_modelos_registrar", { p_modelos: modelos });
    if (error) {
      console.error("[ia-modelos-openai] ia_modelos_registrar:", error.message);
      return json({ ok: false, error: `No se pudo guardar la lista: ${error.message}` }, 500);
    }
    if (errores.length) console.warn(`[ia-modelos-openai] lista parcial: ${errores.join(" · ")}`);
    console.log(`[ia-modelos-openai] ${quien} · ${modelos.length} modelos · ${JSON.stringify({ ...data, en_uso: undefined, proveedores })}`);
    return json({ ok: true, ...(data as Record<string, unknown>), proveedores, ...(errores.length ? { aviso: errores.join(" · ") } : {}) });
  }

  if (accion === "probar") {
    const modelo = typeof body.modelo === "string" ? body.modelo.trim() : "";
    const funcion = typeof body.funcion === "string" ? body.funcion.trim().slice(0, 80) : null;
    if (!modelo || !esModeloDeChat(modelo)) return json({ ok: false, error: "Ese modelo no se puede probar con chat (no es de texto)" }, 400);
    const { data: disp, error: eDisp } = await supabase.from("ia_modelos_disponibles")
      .select("id, retirado_en").eq("id", modelo).maybeSingle();
    if (eDisp) return json({ ok: false, error: eDisp.message }, 500);
    if (!disp) return json({ ok: false, error: `${modelo} no está en la lista de modelos de la cuenta. Actualiza la lista.` }, 404);

    const proveedor = proveedorDe(modelo);
    const clave = proveedor === "Claude" ? (claveClaude() ? MARCA_CLAVE_CLAUDE : "") : claveOpenAI(procesoDeFuncion(funcion));
    if (!clave) {
      return json({ ok: false, error: proveedor === "Claude" ? "Falta la clave de Claude en el servidor (ANTHROPIC_API_KEY)" : "Falta la clave de OpenAI en el servidor" }, 500);
    }
    const uso = new AcumuladorUso("ia-modelos-openai", modelo, "chat");
    const t0 = Date.now();
    try {
      const res = await conTimeout(`${OPENAI}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${clave}` },
        body: JSON.stringify(cuerpoPrueba(modelo)),
      }, 45_000);
      const cuerpo = await res.json().catch(() => null);
      const latencia = Date.now() - t0;
      uso.sumar(cuerpo?.usage);
      const compat = compatibilidadHerramientas(res.status, res.ok ? null : errorSaneado(cuerpo, res.status), proveedor);
      if (compat) {
        const { error: eCompat } = await supabase.from("ia_modelos_disponibles").update({
          compatible_herramientas: compat.compatible, compatible_motivo: compat.motivo, compatible_probado_en: new Date().toISOString(),
        }).eq("id", modelo);
        if (eCompat) console.error("[ia-modelos-openai] compatibilidad:", eCompat.message);
      }
      if (!res.ok) {
        uso.marcarError();
        return json({
          ok: false, modelo, latencia_ms: latencia, error: `${proveedor} ${res.status}: ${errorSaneado(cuerpo, res.status)}`,
          compatible_herramientas: compat ? compat.compatible : null,
        }, 200);
      }
      return json({
        compatible_herramientas: true,
        ok: true,
        modelo,
        modelo_respondido: typeof cuerpo?.model === "string" ? cuerpo.model : null,
        latencia_ms: latencia,
        respuesta: textoRespuesta(cuerpo),
        tokens: { entrada: cuerpo?.usage?.prompt_tokens ?? null, salida: cuerpo?.usage?.completion_tokens ?? null },
      });
    } catch (e) {
      uso.marcarError();
      return json({ ok: false, modelo, latencia_ms: Date.now() - t0, error: `${proveedor} no responde: ${(e as Error)?.name ?? "error"}` }, 200);
    } finally {
      await registrarUso(uso, { disparador: `prueba:${funcion ?? "-"}:${quien}`.slice(0, 200), duracionMs: Date.now() - t0, cliente: supabase });
    }
  }

  return json({ ok: false, error: "accion desconocida" }, 400);
}));
