// ============================================================================
//  Visitas técnicas · cifrado del token de Google, códigos de los enlaces y huella de IP
// ----------------------------------------------------------------------------
//  · El refresh token de Google Calendar se guarda con AES-GCM (formato
//    v1.<iv>.<datos>). La clave sale de VISITAS_CLAVE_TOKENS o, si no está, de
//    GOOGLE_CLIENT_SECRET (nunca está en la base).
//  · El enlace que recibe el cliente lleva el id de la propuesta y su firma
//    HMAC: no se guarda nada, y sin la firma no se puede responder por otro.
//  · La huella de IP de los límites es un HMAC (nunca se guarda la IP).
// ============================================================================

const ETIQUETA_CIFRADO = "cristaleriabv:visitas-google:v1:";
const ETIQUETA_FIRMA = "cristaleriabv:visitas-propuesta:v1:";
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function deB64url(texto: string): Uint8Array {
  const b = texto.replace(/-/g, "+").replace(/_/g, "/");
  const s = atob(b + "=".repeat((4 - (b.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export const FORMATO_CIFRADO = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

async function claveAes(secreto: string): Promise<CryptoKey> {
  if (!secreto || secreto.length < 8) throw new Error("Falta la clave para cifrar el token (VISITAS_CLAVE_TOKENS o GOOGLE_CLIENT_SECRET).");
  const bruto = await crypto.subtle.digest("SHA-256", enc.encode(ETIQUETA_CIFRADO + secreto));
  return crypto.subtle.importKey("raw", bruto, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function cifrar(texto: string, secreto: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await claveAes(secreto), enc.encode(texto));
  return `v1.${b64url(iv)}.${b64url(new Uint8Array(datos))}`;
}

export async function descifrar(cifrado: string, secreto: string): Promise<string> {
  if (!FORMATO_CIFRADO.test(cifrado ?? "")) throw new Error("El permiso guardado de Google no tiene el formato esperado. Vuelve a conectar.");
  const [, iv, datos] = cifrado.split(".");
  try {
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64url(iv) }, await claveAes(secreto), deB64url(datos));
    return new TextDecoder().decode(claro);
  } catch {
    throw new Error("No se puede leer el permiso guardado de Google (¿ha cambiado GOOGLE_CLIENT_SECRET?). Vuelve a conectar.");
  }
}

async function hmacHex(sal: string, texto: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(sal), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(texto)));
}

export async function sha256Hex(texto: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(texto)));
}

export const aleatorio = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Código del enlace del cliente: <id de la propuesta>.<24 hex de HMAC>. */
export async function codigoPropuesta(id: string, sal: string): Promise<string> {
  return `${id}.${(await hmacHex(sal, ETIQUETA_FIRMA + id)).slice(0, 24)}`;
}

/** El id de la propuesta si el código es auténtico; si no, null. */
export async function leerCodigo(codigo: unknown, sal: string): Promise<string | null> {
  if (typeof codigo !== "string" || codigo.length > 100) return null;
  const [id, firma] = codigo.trim().toLowerCase().split(".");
  if (!id || !firma || !UUID.test(id) || !/^[0-9a-f]{24}$/.test(firma)) return null;
  const esperada = (await hmacHex(sal, ETIQUETA_FIRMA + id)).slice(0, 24);
  let diff = 0;
  for (let i = 0; i < 24; i++) diff |= esperada.charCodeAt(i) ^ firma.charCodeAt(i);
  return diff === 0 ? id : null;
}

export async function huellaIp(ip: string, sal: string): Promise<string> {
  return hmacHex(sal, `visitas:${ip}`);
}
