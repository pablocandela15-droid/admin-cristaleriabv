// ============================================================================
//  Visitas técnicas · avisos al cliente por WhatsApp (sin Deno: fetch inyectable)
// ----------------------------------------------------------------------------
//  Dos maneras:
//   · Automática, con la API de WhatsApp Business (WhatsApp Cloud API de Meta):
//     secretos WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID y una plantilla
//     aprobada por Meta. WhatsApp NO deja escribir primero a un cliente con
//     texto libre: el primer mensaje tiene que ser una plantilla. La del cambio
//     de hora lleva 5 variables, en este orden: {{1}} nombre, {{2}} día,
//     {{3}} hora actual, {{4}} hora nueva, {{5}} enlace para responder.
//   · Manual, sin nada configurado: el panel abre WhatsApp con el mensaje ya
//     escrito (wa.me) y quien lo envía pulsa «Enviar».
// ============================================================================

export const API_WHATSAPP = "https://graph.facebook.com/v21.0";

export interface ConfigWhatsApp {
  token: string;
  phoneNumberId: string;
}

export function configWhatsApp(env: (n: string) => string | undefined): ConfigWhatsApp | null {
  const token = (env("WHATSAPP_TOKEN") ?? "").trim();
  const phoneNumberId = (env("WHATSAPP_PHONE_NUMBER_ID") ?? "").trim();
  return token && /^\d{5,30}$/.test(phoneNumberId) ? { token, phoneNumberId } : null;
}

/** Teléfono en formato internacional sin «+» (los de 9 cifras se toman como de España). null si no vale. */
export function telefonoInternacional(telefono: string): string | null {
  let d = telefono.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (/^[6789]\d{8}$/.test(d)) d = `34${d}`;
  return /^\d{9,15}$/.test(d) ? d : null;
}

/** ¿Es un móvil español (o un número extranjero, que se intenta igual)? Los fijos de España no tienen WhatsApp. */
export function puedeTenerWhatsApp(telefono: string): boolean {
  const t = telefonoInternacional(telefono);
  if (!t) return false;
  return t.startsWith("34") ? /^34[67]\d{8}$/.test(t) : true;
}

export function enlaceWaMe(telefono: string, texto: string): string | null {
  const t = telefonoInternacional(telefono);
  return t ? `https://wa.me/${t}?text=${encodeURIComponent(texto)}` : null;
}

export interface EnvioPlantilla {
  telefono: string;
  plantilla: string;
  idioma: string;
  parametros: string[];
}

export async function enviarPlantilla(cfg: ConfigWhatsApp, e: EnvioPlantilla, f: typeof fetch = fetch): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> {
  const to = telefonoInternacional(e.telefono);
  if (!to) return { ok: false, error: "El teléfono del cliente no es válido para WhatsApp." };
  if (!/^[a-z0-9_]{1,200}$/.test(e.plantilla)) return { ok: false, error: "El nombre de la plantilla de WhatsApp no es válido." };
  try {
    const r = await f(`${API_WHATSAPP}/${cfg.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: e.plantilla,
          language: { code: e.idioma || "es" },
          components: [{ type: "body", parameters: e.parametros.map((t) => ({ type: "text", text: t.slice(0, 900) })) }],
        },
      }),
    });
    const j = (await r.json().catch(() => ({}))) as { messages?: Array<{ id?: string }>; error?: { message?: string; code?: number } };
    if (!r.ok) return { ok: false, error: `WhatsApp: ${(j.error?.message ?? `HTTP ${r.status}`).slice(0, 300)}` };
    return { ok: true, id: j.messages?.[0]?.id ?? null };
  } catch (err) {
    return { ok: false, error: `No se pudo contactar con WhatsApp: ${(err as Error).message}`.slice(0, 300) };
  }
}
