// ============================================================================
//  correo-facturas/cuentas.ts · Validar lo que manda el panel al guardar una
//  cuenta, y el cifrado de su contraseña. Sin Deno (lo prueban las pruebas).
// ============================================================================

import { cifrar as cifrarRrss, descifrar as descifrarRrss } from "../_shared/rrss/cifrado.ts";

export interface DatosCuenta {
  id: string | null;
  nombre: string;
  email: string;
  servidor: string;
  puerto: number;
  usuario: string;
  carpeta: string;
  activa: boolean;
  /** null: no se cambia la guardada. */
  contrasena: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Servidor IMAP habitual según el dominio del correo (para rellenar el formulario). */
export function servidorSugerido(email: string): string | null {
  const dominio = (email.split("@")[1] ?? "").toLowerCase();
  if (dominio === "gmail.com" || dominio === "googlemail.com") return "imap.gmail.com";
  if (["outlook.com", "hotmail.com", "hotmail.es", "live.com", "msn.com"].includes(dominio)) return "outlook.office365.com";
  if (dominio === "yahoo.com" || dominio === "yahoo.es") return "imap.mail.yahoo.com";
  return dominio ? `imap.${dominio}` : null;
}

export function validarCuenta(body: unknown, exigirContrasena: boolean): { ok: true; datos: DatosCuenta } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const txt = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const id = txt(b.id) || null;
  if (id && !UUID.test(id)) return { ok: false, error: "Id de cuenta no válido" };
  const email = txt(b.email).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return { ok: false, error: "Escribe un correo válido" };
  const nombre = (txt(b.nombre) || email).slice(0, 80);
  const servidor = (txt(b.servidor) || servidorSugerido(email) || "").toLowerCase();
  if (!/^[a-z0-9.-]{3,253}$/.test(servidor) || !servidor.includes(".")) return { ok: false, error: "El servidor IMAP no es válido (p. ej. imap.gmail.com)" };
  const puerto = b.puerto === undefined || b.puerto === null || b.puerto === "" ? 993 : Number(b.puerto);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) return { ok: false, error: "El puerto no es válido (normalmente 993)" };
  if (puerto === 143) return { ok: false, error: "Solo se admite IMAP con SSL/TLS (puerto 993)" };
  const usuario = txt(b.usuario) || email;
  if (usuario.length > 254 || /[\r\n]/.test(usuario)) return { ok: false, error: "El usuario no es válido" };
  const carpeta = txt(b.carpeta) || "INBOX";
  if (carpeta.length > 200 || /[\r\n"]/.test(carpeta)) return { ok: false, error: "La carpeta no es válida" };
  const activa = b.activa === undefined ? true : b.activa === true;
  const crudo = typeof b.contrasena === "string" ? b.contrasena : "";
  // Las contraseñas de aplicación de Google se muestran en 4 bloques con espacios: se quitan.
  const contrasena = crudo ? (servidor === "imap.gmail.com" ? crudo.replace(/\s+/g, "") : crudo) : null;
  if (contrasena && (contrasena.length > 500 || /[\r\n\0]/.test(contrasena))) return { ok: false, error: "La contraseña no es válida" };
  if (exigirContrasena && !contrasena) return { ok: false, error: "Falta la contraseña" };
  return { ok: true, datos: { id, nombre, email, servidor, puerto, usuario, carpeta, activa, contrasena } };
}

// La clave sale de los secretos de las funciones (CORREO_CLAVE_CIFRADO o, si no está, OCR_TRABAJOS_SECRET) con una
// etiqueta propia: nunca está en la base de datos y no coincide con la de RRSS.
const ETIQUETA = "correo-facturas:v1:";

export async function cifrarContrasena(texto: string, clave: string): Promise<string> {
  if (!clave) throw new Error("Falta la clave para cifrar las contraseñas (CORREO_CLAVE_CIFRADO u OCR_TRABAJOS_SECRET).");
  return cifrarRrss(texto, ETIQUETA + clave);
}

export async function descifrarContrasena(cifrado: string, clave: string): Promise<string> {
  if (!clave) throw new Error("Falta la clave para leer las contraseñas (CORREO_CLAVE_CIFRADO u OCR_TRABAJOS_SECRET).");
  try {
    return await descifrarRrss(cifrado, ETIQUETA + clave);
  } catch {
    throw new Error("No se puede leer la contraseña guardada (¿ha cambiado la clave de cifrado?). Vuelve a escribirla en el panel.");
  }
}

/** Explicación para el panel de un fallo al entrar en la cuenta. */
export function ayudaLogin(servidor: string, error: string): string {
  if (servidor === "imap.gmail.com" && /login|credential|authenticat|contrase/i.test(error)) {
    return `${error}. En Gmail hace falta una «contraseña de aplicación» (Cuenta de Google → Seguridad → Verificación en dos pasos → Contraseñas de aplicaciones), no la contraseña normal.`;
  }
  if (servidor === "outlook.office365.com") {
    return `${error}. Outlook/Hotmail ya no deja entrar por IMAP con contraseña.`;
  }
  return error;
}
