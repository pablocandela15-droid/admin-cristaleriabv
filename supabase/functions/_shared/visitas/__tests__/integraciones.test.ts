// @vitest-environment node
/**
 * Visitas técnicas sin red: cifrado del token de Google y firma de los enlaces, lo que bloquea el calendario,
 * mapas (ORS → OSRM → estimación), WhatsApp (teléfonos, plantilla y wa.me) y el mensaje del cambio de hora.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("https://esm.sh/@supabase/supabase-js@2.57.4", () => ({ createClient: vi.fn() }));

import { cifrar, codigoPropuesta, descifrar, leerCodigo } from "../claves.ts";
import { canjearCodigo, cuerpoEvento, emailDeIdToken, ocupadosPorFecha, urlAutorizacion } from "../google-calendar.ts";
import { crearViaje, direccionDe, geocodificar, kmEstimados, matrizMinutos, matrizRutas, minutosEstimados, mismaPoblacion, nombresPoblacion, trazadoRuta } from "../rutas.ts";
import { enlaceWaMe, enviarPlantilla, puedeTenerWhatsApp, telefonoInternacional } from "../whatsapp.ts";
import { fechaLarga, mensajePlantilla } from "../servicio.ts";
import { crearRedactor } from "../ia.ts";

const resp = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("claves", () => {
  it("cifra y descifra el refresh token; con otra clave no se lee", async () => {
    const c = await cifrar("1//refresh-token", "secreto-de-google");
    expect(c).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(c).not.toContain("refresh");
    expect(await descifrar(c, "secreto-de-google")).toBe("1//refresh-token");
    await expect(descifrar(c, "otro-secreto")).rejects.toThrow(/Vuelve a conectar/);
  });

  it("el enlace del cliente va firmado y no se puede falsificar", async () => {
    const codigo = await codigoPropuesta(ID, "sal-secreta");
    expect(await leerCodigo(codigo, "sal-secreta")).toBe(ID);
    expect(await leerCodigo(codigo.toUpperCase(), "sal-secreta")).toBe(ID);
    expect(await leerCodigo(codigo, "otra-sal")).toBeNull();
    expect(await leerCodigo(`${ID}.${"0".repeat(24)}`, "sal-secreta")).toBeNull();
    expect(await leerCodigo("basura", "sal-secreta")).toBeNull();
    expect(await leerCodigo(123, "sal-secreta")).toBeNull();
  });
});

describe("Google Calendar", () => {
  it("lo ocupado: sin las propias visitas, los «Disponible», los rechazados ni los cancelados", () => {
    const m = ocupadosPorFecha([
      { id: "1", start: { dateTime: "2026-12-01T09:00:00+01:00" }, end: { dateTime: "2026-12-01T09:45:00+01:00" } },
      { id: "2", start: { dateTime: "2026-12-01T10:00:00+01:00" }, end: { dateTime: "2026-12-01T11:00:00+01:00" }, extendedProperties: { private: { visita_id: "x" } } },
      { id: "3", transparency: "transparent", start: { dateTime: "2026-12-01T08:00:00+01:00" }, end: { dateTime: "2026-12-01T08:30:00+01:00" } },
      { id: "4", status: "cancelled", start: { dateTime: "2026-12-01T08:00:00+01:00" }, end: { dateTime: "2026-12-01T08:30:00+01:00" } },
      { id: "5", attendees: [{ self: true, responseStatus: "declined" }], start: { dateTime: "2026-12-01T12:00:00+01:00" }, end: { dateTime: "2026-12-01T13:00:00+01:00" } },
      { id: "6", start: { date: "2026-12-04" }, end: { date: "2026-12-06" } },
    ]);
    expect(m.get("2026-12-01")).toEqual([{ inicio: 540, fin: 585 }]);
    expect(m.get("2026-12-04")).toEqual([{ inicio: 0, fin: 1440 }]);
    expect(m.get("2026-12-05")).toEqual([{ inicio: 0, fin: 1440 }]);
    expect(m.has("2026-12-06")).toBe(false);
  });

  it("el evento lleva la hora de España y el id de la visita", () => {
    const e = cuerpoEvento({ visitaId: "v1", fecha: "2026-12-01", inicio: "08:00", fin: "08:30", titulo: "T", descripcion: "D", lugar: "L" });
    expect(e.start).toEqual({ dateTime: "2026-12-01T08:00:00", timeZone: "Europe/Madrid" });
    expect((e.extendedProperties as { private: Record<string, string> }).private.visita_id).toBe("v1");
  });

  it("la URL de permiso pide acceso sin caducidad y solo a los eventos", () => {
    const u = new URL(urlAutorizacion({ clientId: "cid", clientSecret: "s" }, "https://x.supabase.co/functions/v1/visitas-google-oauth", "estado"));
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("scope")).toContain("calendar.events");
    expect(u.searchParams.get("scope")).not.toContain("auth/calendar ");
  });

  it("canjea el código y exige el permiso del calendario", async () => {
    const idToken = `x.${btoa(JSON.stringify({ email: "cristaleria@example.com" }))}.y`;
    expect(emailDeIdToken(idToken)).toBe("cristaleria@example.com");
    const ok = vi.fn(async () => resp(200, { refresh_token: "r", id_token: idToken, scope: "openid email https://www.googleapis.com/auth/calendar.events" }));
    expect(await canjearCodigo({ clientId: "c", clientSecret: "s" }, "code", "https://r", ok as never)).toEqual({
      refreshToken: "r", email: "cristaleria@example.com", alcances: ["openid", "email", "https://www.googleapis.com/auth/calendar.events"],
    });
    const sinPermiso = vi.fn(async () => resp(200, { refresh_token: "r", scope: "openid email" }));
    await expect(canjearCodigo({ clientId: "c", clientSecret: "s" }, "code", "https://r", sinPermiso as never)).rejects.toThrow(/casillas/);
  });
});

describe("rutas", () => {
  const A = { lat: 38.2669, lng: -0.6984 }; // Elche
  const B = { lat: 38.1916, lng: -0.5658 }; // Santa Pola

  it("estimación razonable sin mapas", () => {
    expect(minutosEstimados(A, A)).toBe(0);
    const m = minutosEstimados(A, B);
    expect(m).toBeGreaterThan(15);
    expect(m).toBeLessThan(30);
  });

  it("ORS primero; si falla, OSRM; si falla, estimación", async () => {
    const ors = vi.fn(async () => resp(200, { durations: [[0, 1200], [1260, 0]] }));
    expect(await matrizMinutos([A, B], { orsKey: "k", fetch: ors as never })).toEqual({ minutos: [[0, 20], [21, 0]], fuente: "ors" });
    const osrm = vi.fn(async (url: string) => (String(url).includes("openrouteservice") ? resp(500, {}) : resp(200, { code: "Ok", durations: [[0, 900], [960, 0]] })));
    expect(await matrizMinutos([A, B], { orsKey: "k", fetch: osrm as never })).toEqual({ minutos: [[0, 15], [16, 0]], fuente: "osrm" });
    const nada = vi.fn(async () => resp(503, {}));
    expect((await matrizMinutos([A, B], { fetch: nada as never })).fuente).toBe("estimacion");
  });

  it("km por carretera: de OSRM si los da; si no, la estimación", async () => {
    const osrm = vi.fn(async () => resp(200, { code: "Ok", durations: [[0, 900], [960, 0]], distances: [[0, 12345], [12890, 0]] }));
    expect(await matrizRutas([A, B], { fetch: osrm as never })).toEqual({ minutos: [[0, 15], [16, 0]], km: [[0, 12.3], [12.9, 0]], fuente: "osrm" });
    expect(String(osrm.mock.calls[0][0])).toContain("annotations=duration,distance");
    const sinDist = vi.fn(async () => resp(200, { code: "Ok", durations: [[0, 900], [960, 0]] }));
    expect((await matrizRutas([A, B], { fetch: sinDist as never })).km[0][1]).toBe(kmEstimados(A, B));
    const nada = vi.fn(async () => resp(503, {}));
    const { km } = await crearViaje({ a: A, b: B, c: null }, { fetch: nada as never });
    expect(km("a", "b")).toBe(kmEstimados(A, B));
    expect(km("a", "c")).toBeNull();
  });

  it("trazado de la ruta para el mapa ([lat, lng]); sin respuesta, null", async () => {
    const ok = vi.fn(async () => resp(200, { code: "Ok", routes: [{ geometry: { coordinates: [[-0.7, 38.26], [-0.56, 38.19]] } }] }));
    expect(await trazadoRuta([A, B], { fetch: ok as never })).toEqual([[38.26, -0.7], [38.19, -0.56]]);
    const nada = vi.fn(async () => resp(503, {}));
    expect(await trazadoRuta([A, B], { fetch: nada as never })).toBeNull();
    expect(await trazadoRuta([A], { fetch: ok as never })).toBeNull();
  });

  it("viaje(): un punto sin coordenadas cuenta 20 min", async () => {
    const nada = vi.fn(async () => resp(503, {}));
    const { viaje } = await crearViaje({ a: A, b: B, c: null }, { fetch: nada as never });
    expect(viaje("a", "a")).toBe(0);
    expect(viaje("a", "c")).toBe(20);
    expect(viaje("a", "b")).toBe(minutosEstimados(A, B));
  });
});

describe("direcciones", () => {
  const CC = [
    { lat: 42.34, lng: -2.22, muni: "Corera", address: "MAYOR", type: "portal" }, // otra provincia: se descarta
    { lat: 38.1139, lng: -0.7617, muni: "Daya Nueva", address: "MAYOR", type: "portal" }, // otra población: se descarta
    { lat: 38.2467, lng: -0.8076, muni: "Crevillent", address: "AVENIDA MADRID, DE 5, Crevillent", type: "portal" },
  ];

  it("reconoce la población aunque venga en valenciano o con la pedanía", () => {
    expect(nombresPoblacion("El Realengo (Crevillente)")).toEqual(["el realengo", "crevillente"]);
    expect(mismaPoblacion(["crevillente"], ["Crevillent"])).toBe(true);
    expect(mismaPoblacion(["elche"], ["Elx/Elche"])).toBe(true);
    expect(mismaPoblacion(["alicante"], ["Alacant/Alicante"])).toBe(true);
    expect(mismaPoblacion(["crevillente"], ["Daya Nueva"])).toBe(false);
    expect(mismaPoblacion(["elche"], ["Elda"])).toBe(false);
  });

  it("busca en CartoCiudad y se queda con el resultado de esa población", async () => {
    const fetch = vi.fn(async (url: string) => (url.includes("cartociudad") ? resp(200, CC) : resp(503, {})));
    const l = await geocodificar("Avenida de Madrid 5", "Crevillente", { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(l).toMatchObject({ lat: 38.2467, lng: -0.8076, fuente: "cartociudad" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("con Nominatim bloqueado (403) y la calle sin encontrar, usa el centro de la población", async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.includes("cartociudad")) return resp(200, []);
      if (url.includes("nominatim")) return resp(403, {});
      const q = new URL(url).searchParams.get("q") ?? "";
      if (url.includes("photon") && q === "El Realengo, Crevillente" && url.includes("osm_tag=place"))
        return resp(200, { features: [{ geometry: { coordinates: [-0.8113, 38.2008] }, properties: { name: "el Realengo", city: "Crevillent", type: "district" } }] });
      return resp(200, { features: [] });
    });
    const l = await geocodificar("Calle que no existe 3", "El Realengo (Crevillente)", { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(l).toMatchObject({ lat: 38.2008, lng: -0.8113, fuente: "poblacion", etiqueta: "El Realengo (Crevillente) (aproximado)" });
  });

  it("con Photon y Nominatim bloqueados, el centro de la población sale de CartoCiudad", async () => {
    const fetch = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/candidates") && u.searchParams.get("q") === "Crevillente")
        return resp(200, [
          { id: "1000000122", type: "poblacion", address: "Crevillent, Crevillent", muni: "Crevillent", province: "Alacant/Alicante", lat: 0, lng: 0 },
        ]);
      if (u.pathname.endsWith("/candidates")) return resp(200, []);
      if (u.pathname.endsWith("/find") && u.searchParams.get("id") === "1000000122") return resp(200, { lat: 38.2467, lng: -0.8076, muni: "Crevillent" });
      return resp(403, {});
    });
    const l = await geocodificar("Calle Mayor 10", "Crevillente", { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(l).toMatchObject({ lat: 38.2467, lng: -0.8076, fuente: "poblacion", etiqueta: "Crevillente (aproximado)" });
  });

  it("de la ubicación del móvil saca calle, número y población (CartoCiudad y, si falla, Photon)", async () => {
    const cc = vi.fn(async () => resp(200, { address: "SAN JOSE", tip_via: "CALLE", portalNumber: 12, muni: "Crevillent", lat: 38.2497, lng: -0.8095 }));
    expect(await direccionDe({ lat: 38.2497, lng: -0.8094 }, { fetch: cc as unknown as typeof globalThis.fetch })).toEqual({ direccion: "Calle San Jose 12", poblacion: "Crevillent" });
    const ph = vi.fn(async (url: string) =>
      url.includes("photon") ? resp(200, { features: [{ properties: { street: "Carrer de Diego López", housenumber: "4", city: "Crevillent" } }] }) : resp(500, {}));
    expect(await direccionDe({ lat: 38.2497, lng: -0.8094 }, { fetch: ph as unknown as typeof globalThis.fetch })).toEqual({ direccion: "Carrer de Diego López 4", poblacion: "Crevillent" });
    // Fuera de la zona de trabajo no se busca.
    expect(await direccionDe({ lat: 40.4, lng: -3.7 }, { fetch: cc as unknown as typeof globalThis.fetch })).toBeNull();
  });
});

describe("WhatsApp", () => {
  it("teléfonos", () => {
    expect(telefonoInternacional("600 11 22 33")).toBe("34600112233");
    expect(telefonoInternacional("+34 600112233")).toBe("34600112233");
    expect(telefonoInternacional("0044 7700 900123")).toBe("447700900123");
    expect(telefonoInternacional("123")).toBeNull();
    expect(puedeTenerWhatsApp("600112233")).toBe(true);
    expect(puedeTenerWhatsApp("965401234")).toBe(false); // fijo
    expect(enlaceWaMe("600112233", "Hola y adiós")).toBe("https://wa.me/34600112233?text=Hola%20y%20adi%C3%B3s");
  });

  it("manda la plantilla con sus 5 variables", async () => {
    const f = vi.fn(async (_u: string, _init: RequestInit) => resp(200, { messages: [{ id: "wamid.1" }] }));
    const r = await enviarPlantilla({ token: "t", phoneNumberId: "123456" }, { telefono: "600112233", plantilla: "cambio_visita", idioma: "es", parametros: ["Ana", "martes", "08:00", "09:00", "https://x"] }, f as never);
    expect(r).toEqual({ ok: true, id: "wamid.1" });
    const cuerpo = JSON.parse(String(f.mock.calls[0][1].body));
    expect(cuerpo.to).toBe("34600112233");
    expect(cuerpo.template.components[0].parameters).toHaveLength(5);
    const mal = vi.fn(async () => resp(400, { error: { message: "Template not found" } }));
    expect(await enviarPlantilla({ token: "t", phoneNumberId: "123456" }, { telefono: "600112233", plantilla: "x", idioma: "es", parametros: [] }, mal as never))
      .toEqual({ ok: false, error: "WhatsApp: Template not found" });
  });
});

describe("mensaje del cambio de hora", () => {
  const d = { nombre: "Ana López", fecha: "2026-12-01", horaActual: "08:00", horaNueva: "09:15", enlace: "https://web/visita/abc", horasRespuesta: 24, poblacion: "Elche" };

  it("plantilla con nombre, día, horas, enlace y plazo", () => {
    expect(fechaLarga("2026-12-01")).toBe("martes 1 de diciembre");
    const m = mensajePlantilla(d);
    for (const t of ["Ana", "martes 1 de diciembre", "08:00", "09:15", "https://web/visita/abc", "24 h"]) expect(m).toContain(t);
  });

  it("la IA solo vale si copia el enlace exacto", async () => {
    expect(crearRedactor({ clave: "" })).toBeUndefined();
    const bien = vi.fn(async () => resp(200, { choices: [{ message: { content: "Hola Ana, ¿te va bien a las 09:15? https://web/visita/abc" } }] }));
    expect(await crearRedactor({ clave: "sk", fetch: bien as never })!(d)).toContain("https://web/visita/abc");
    const sinEnlace = vi.fn(async () => resp(200, { choices: [{ message: { content: "Hola Ana" } }] }));
    expect(await crearRedactor({ clave: "sk", fetch: sinEnlace as never })!(d)).toBeNull();
    const falla = vi.fn(async () => resp(500, {}));
    expect(await crearRedactor({ clave: "sk", fetch: falla as never })!(d)).toBeNull();
  });
});
