// ============================================================================
//  Visitas técnicas · contexto de Deno para las Edge Functions (cliente con el
//  service role y la IA de los mensajes). La lógica está en ./servicio.ts.
// ============================================================================
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { clienteConAuditoria } from "../audit-client.ts";
import { claveOpenAI } from "../clave-openai.ts";
import { modeloDeFuncion } from "../modelo-funcion.ts";
import { registrarUso } from "../registrar-uso-ia.ts";
import { crearRedactor, FUNCION_IA, MODELO_IA } from "./ia.ts";
import type { Contexto } from "./servicio.ts";

export const createClient = createClientBase;

export function contextoDeno(fuente: string): Contexto {
  const env = (n: string) => Deno.env.get(n);
  const servicio = env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const db = clienteConAuditoria(createClientBase, fuente)(env("SUPABASE_URL") ?? "", servicio, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const clave = claveOpenAI("otros");
  let redactor: Contexto["redactar"] | undefined;
  return {
    db,
    env,
    sal: servicio,
    async redactar(d) {
      if (!clave) return null;
      if (!redactor) {
        const modelo = await modeloDeFuncion(FUNCION_IA, MODELO_IA, { cliente: db }).catch(() => MODELO_IA);
        redactor = crearRedactor({ clave, modelo, registrar: (uso) => registrarUso(uso, { cliente: db, disparador: "cron" }) });
      }
      return redactor ? redactor(d) : null;
    },
  };
}
