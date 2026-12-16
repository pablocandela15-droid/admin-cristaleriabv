import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { claveIA, MENSAJE_FALTA_CLAVE_IA, modeloIA } from "../_shared/ia/modelos.ts";
import { crearFetchIA } from "../_shared/ia/proveedor.ts";
import { motivoErrorOpenAI } from "../_shared/error-openai.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { corsHeaders, jsonResponse } from "../_shared/secreto-servidor.ts";
import { AcumuladorUso, registrarUso } from "../_shared/registrar-uso-ia.ts";
import { FUNCION, MAX_FACTURAS, MODELO_POR_DEFECTO, proponerCuentas, type TipoFactura } from "./propuestas.ts";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
const createClient = clienteConAuditoria(createClientBase, FUNCION);

// ============================================================================
//  conta-cuentas-ia · ContaGlass › Traer facturas › «Proponer cuentas con IA»
// ----------------------------------------------------------------------------
//  Para las facturas elegidas de la lista (recibidas de proveedor o emitidas
//  de FactuGlass, hasta 40 por llamada) pregunta a Claude qué cuenta contable
//  les toca, como hacen los programas de contabilidad, y lo guarda en
//  conta_propuestas_cuentas. La lista (conta_facturas_pendientes) lo enseña
//  como propuesta «IA» y el usuario la acepta o la cambia antes de
//  contabilizar. No crea asientos ni cuentas. Ver propuestas.ts.
//
//  Quién la llama: el panel, con el JWT de un usuario con «Editar» en
//  ContaGlass (sección contabilidad); lo comprueba exigirPermiso.
//  Entrada: { tipo: "recibida" | "emitida", ids: string[] }
//  Respuesta: { ok, pedidas, propuestas: [{ id, cuenta, raiz_tercero, motivo }] }
//
//  Secretos: ANTHROPIC_API_KEY (Claude; sin ella sigue en OpenAI con
//  OPENAI_API_KEY) y, opcional, CONTA_CUENTAS_IA_MODELO. Cada llamada queda
//  en ia_uso (Costes).
// ============================================================================

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const pedido = (Deno.env.get("CONTA_CUENTAS_IA_MODELO") ?? "").trim();
const MODELO = /^[a-z0-9][a-z0-9.-]{2,60}$/i.test(pedido) ? pedido : MODELO_POR_DEFECTO;
const fetchIA = crearFetchIA({ funcion: FUNCION });

serve(conAuditoriaDePeticion(FUNCION, createClientBase, async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);

  const a = await exigirPermiso(req, "contabilidad", "edit", { crearCliente: createClient, corsHeaders });
  if (!a.ok) return a.response;

  let cuerpo: { tipo?: unknown; ids?: unknown };
  try {
    cuerpo = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "El cuerpo no es JSON." }, 400);
  }
  const tipo = cuerpo.tipo === "emitida" ? "emitida" : cuerpo.tipo === "recibida" ? "recibida" : null;
  const ids = Array.isArray(cuerpo.ids) ? cuerpo.ids.map((i) => String(i)).filter((i) => i.length <= 60) : [];
  if (!tipo || !ids.length) return jsonResponse({ ok: false, error: "Falta el tipo (recibida o emitida) o las facturas." }, 400);
  if (ids.length > MAX_FACTURAS) return jsonResponse({ ok: false, error: `Como mucho ${MAX_FACTURAS} facturas por llamada.` }, 400);
  if (!claveIA("otros")) return jsonResponse({ ok: false, error: MENSAJE_FALTA_CLAVE_IA }, 503);

  const supabase = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });
  const modelo = await modeloIA(FUNCION, MODELO, { cliente: supabase, proceso: "otros" });
  const uso = new AcumuladorUso(FUNCION, modelo, "chat");
  const disparador = `usuario:${a.userId}`;
  const t0 = Date.now();
  try {
    const r = await proponerCuentas({
      supabase,
      modelo,
      llamarModelo: async (mensajes, esquema) => {
        const res = await fetchIA("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${claveIA("otros")}` },
          body: JSON.stringify({
            model: modelo,
            max_completion_tokens: 8000,
            response_format: { type: "json_schema", json_schema: esquema },
            messages: mensajes,
          }),
        });
        const crudo = await res.text();
        let json: { usage?: unknown; choices?: Array<{ finish_reason?: string; message?: { content?: string; refusal?: string } }> } | null = null;
        try {
          json = JSON.parse(crudo);
        } catch {
          json = null;
        }
        uso.sumar(json?.usage as never);
        if (!res.ok) throw new Error(motivoErrorOpenAI(res.status, crudo));
        const choice = json?.choices?.[0];
        if (choice?.message?.refusal) throw new Error(`La IA no ha querido proponer cuentas: ${choice.message.refusal}`);
        if (choice?.finish_reason === "length") throw new Error("La respuesta de la IA se cortó: prueba con menos facturas.");
        return JSON.parse(choice?.message?.content ?? "null");
      },
    }, tipo as TipoFactura, ids);
    console.log(`[${FUNCION}] ${disparador} · ${tipo} · pedidas ${r.pedidas} · propuestas ${r.propuestas.length}`);
    return jsonResponse({ ok: true, ...r });
  } catch (e) {
    uso.marcarError();
    console.error(`[${FUNCION}] ${disparador} · error:`, (e as Error)?.message ?? e);
    return jsonResponse({ ok: false, error: (e as Error)?.message ?? String(e) }, 500);
  } finally {
    await registrarUso(uso, { disparador, duracionMs: Date.now() - t0, cliente: supabase });
  }
}));
