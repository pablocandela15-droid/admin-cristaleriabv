// ============================================================================
//  Visitas técnicas · mensaje del cambio de hora redactado con IA
// ----------------------------------------------------------------------------
//  El ORDEN de las visitas lo calcula el optimizador (exacto: prueba todos los
//  órdenes con los tiempos de coche reales). La IA solo redacta el WhatsApp al
//  cliente, cercano y corto, con el enlace tal cual. Si no hay clave de IA
//  o la respuesta no trae el enlace, se usa el mensaje de plantilla.
//  Con ANTHROPIC_API_KEY lo redacta Claude (ver _shared/ia); si no, OpenAI.
//  Función de IA «visitas-ia» (gasto en Costes).
// ============================================================================

import { parametrosChat } from "../modelo-funcion.ts";
import { AcumuladorUso } from "../registrar-uso-ia.ts";
import { fechaLarga, primerNombre, type DatosMensaje } from "./servicio.ts";

export const FUNCION_IA = "visitas-ia";
export const MODELO_IA = "gpt-5.4-mini";
const OPENAI = "https://api.openai.com/v1/chat/completions";

export function promptMensaje(d: DatosMensaje): { sistema: string; usuario: string } {
  return {
    sistema:
      "Eres la secretaria de Cristalería BV, una cristalería de Crevillente (Alicante). Escribes mensajes de WhatsApp a " +
      "clientes en español de España, de tú, cercanos y profesionales. Máximo 420 caracteres, sin emojis exagerados (uno " +
      "como mucho), sin markdown. No inventes datos ni prometas nada que no se te diga.",
    usuario:
      `Escribe el mensaje para ${primerNombre(d.nombre)}. Tiene una visita técnica (toma de medidas) el ${fechaLarga(d.fecha)} ` +
      `a las ${d.horaActual} en ${d.poblacion}. Para hacer una ruta más corta ese día le proponemos pasarla a las ${d.horaNueva}. ` +
      `Debe aceptar o mantener su hora en este enlace, que tienes que copiar EXACTO y solo una vez: ${d.enlace} ` +
      `Si no contesta en ${d.horasRespuesta} horas, mantiene su hora. Dale las gracias.`,
  };
}

export function crearRedactor(op: {
  clave: string;
  modelo?: string;
  fetch?: typeof fetch;
  registrar?: (uso: AcumuladorUso) => Promise<void>;
}): ((d: DatosMensaje) => Promise<string | null>) | undefined {
  if (!op.clave) return undefined;
  const modelo = op.modelo || MODELO_IA;
  return async (d) => {
    const { sistema, usuario } = promptMensaje(d);
    const uso = new AcumuladorUso(FUNCION_IA, modelo, "chat");
    try {
      const r = await (op.fetch ?? fetch)(OPENAI, {
        method: "POST",
        headers: { Authorization: `Bearer ${op.clave}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelo, messages: [{ role: "system", content: sistema }, { role: "user", content: usuario }], ...parametrosChat(modelo, 300, 0.5) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { choices?: Array<{ message?: { content?: unknown } }>; usage?: unknown };
      uso.sumar(j.usage as never);
      const texto = typeof j.choices?.[0]?.message?.content === "string" ? (j.choices[0].message!.content as string).trim() : "";
      return texto && texto.includes(d.enlace) && texto.length <= 1200 ? texto : null;
    } catch {
      return null;
    } finally {
      if (op.registrar) await op.registrar(uso).catch(() => {});
    }
  };
}
