// @vitest-environment node
/**
 * Visitas técnicas de punta a punta sin red (base en memoria, mapas simulados, sin Google ni WhatsApp): huecos y
 * reserva desde la web (también la hora que se acaba de ocupar), el optimizador crea propuestas con su mensaje y
 * enlace, y el cliente responde desde su enlace: la visita solo se mueve cuando el día cuadra con todos los viajes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("https://esm.sh/@supabase/supabase-js@2.57.4", () => ({ createClient: vi.fn() }));

import { DobleDb, uuid } from "./dobleDb.ts";
import { codigoPropuesta } from "../claves.ts";
import { fechasAOptimizar, huecos, leerConfig, optimizarFecha, rutasDias, type Contexto } from "../servicio.ts";
import { manejarVisitasWeb } from "../../../visitas-web/logica.ts";

// Martes 15/12/2026; hoy, lunes 30/11 a las 10:00 de España.
const MARTES = "2026-12-15";
const AHORA = new Date("2026-11-30T09:00:00Z");
const SAL = "sal-de-pruebas";
const LUGARES: Record<string, { lat: number; lng: number }> = {
  elche: { lat: 38.2669, lng: -0.6984 },
  "santa pola": { lat: 38.1916, lng: -0.5658 },
  alicante: { lat: 38.3452, lng: -0.481 },
};

const resp = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
// Nominatim: la población de la búsqueda; OSRM caído → estimación por distancia.
const fetchFalso = vi.fn(async (url: string) => {
  const u = new URL(url);
  if (u.hostname.includes("nominatim")) {
    const q = (u.searchParams.get("q") ?? "").toLowerCase();
    const k = Object.keys(LUGARES).find((x) => q.includes(x));
    return resp(200, k ? [{ lat: String(LUGARES[k].lat), lon: String(LUGARES[k].lng), display_name: k }] : []);
  }
  return resp(503, {});
});

let db: DobleDb;
let ctx: Contexto;

function config(extra: Record<string, unknown> = {}) {
  return {
    id: 1, activo: true, franjas: [{ dia: 2, inicio: "09:00", fin: "13:00" }],
    tipos: [{ clave: "medicion", nombre: "Medir ventanas o mampara", minutos: 30 }, { clave: "obra", nombre: "Obra grande", minutos: 60 }],
    antelacion_min_dias: 2, antelacion_max_dias: 42, paso_minutos: 15, margen_minutos: 5, fechas_bloqueadas: [],
    origen_direccion: "Taller", origen_lat: "38.2497", origen_lng: "-0.8094", optimizar_activo: true, dias_optimizacion: 7,
    ahorro_minimo: 5, horas_respuesta: 24, envio_automatico: true, whatsapp_plantilla: "cambio_visita", whatsapp_idioma: "es",
    web_url: "https://web.example", google_calendario_id: "primary", ...extra,
  };
}

function visita(id: string, hora: string, poblacion: string, extra: Record<string, unknown> = {}) {
  return {
    id, referencia: `VT-${id.slice(-5)}`, estado: "reservada", fecha: MARTES, hora_inicio: `${hora}:00`, duracion_min: 30,
    tipo_clave: "medicion", tipo_nombre: "Medir ventanas o mampara", cliente_nombre: `Cliente ${poblacion}`, cliente_telefono: "600112233",
    cliente_email: null, direccion: "C/ Mayor, 1", poblacion, lat: LUGARES[poblacion.toLowerCase()].lat, lng: LUGARES[poblacion.toLowerCase()].lng,
    notas: null, google_evento_id: null, google_estado: "sin_conexion", google_intentos: 0, ...extra,
  };
}

beforeEach(() => {
  db = new DobleDb();
  db.tabla("visitas_config").push(config());
  db.tabla("visitas_google").push({ id: 1, conectado: false });
  db.rpcs.visitas_crear = ({ p_datos }) => {
    const d = p_datos as Record<string, unknown>;
    const v = { ...visita(uuid(), String(d.hora_inicio), "Elche"), ...d, hora_inicio: `${d.hora_inicio}:00`, poblacion: d.poblacion, lat: d.lat, lng: d.lng, cliente_nombre: d.cliente_nombre };
    db.tabla("visitas_tecnicas").push(v);
    return { ok: true, id: v.id, referencia: v.referencia };
  };
  db.rpcs.visitas_pasar_limite = () => true;
  db.rpcs.visitas_responder_propuesta = ({ p_id, p_acepta }) => {
    const p = db.tabla("visitas_propuestas").find((x) => x.id === p_id)!;
    if (p.estado === "pendiente") p.estado = p_acepta ? "aceptada" : "rechazada";
    return { ok: true, estado: p.estado, aplicada: p.aplicada, visita_id: p.visita_id, fecha: MARTES };
  };
  db.rpcs.visitas_aplicar_propuestas = ({ p_ids }) => {
    for (const id of p_ids as string[]) {
      const p = db.tabla("visitas_propuestas").find((x) => x.id === id)!;
      const v = db.tabla("visitas_tecnicas").find((x) => x.id === p.visita_id)!;
      v.hora_inicio = `${p.hora_propuesta}:00`;
      p.aplicada = true;
    }
    return (p_ids as string[]).length;
  };
  ctx = { db, env: () => undefined, fetch: fetchFalso as never, ahora: () => AHORA, sal: SAL };
});

const llamarWeb = (cuerpo: unknown) =>
  manejarVisitasWeb(new Request("https://f/visitas-web", { method: "POST", body: JSON.stringify(cuerpo) }), { ctx, ip: () => "1.2.3.4", limite: async () => true });

describe("huecos y reservas desde la web", () => {
  it("«usar mi ubicación»: devuelve calle y población; sin coordenadas, error claro", async () => {
    fetchFalso.mockImplementationOnce(async () => resp(200, { address: "REINA VICTORIA", tip_via: "CALLE", portalNumber: 8, muni: "Elx/Elche" }));
    const r = await llamarWeb({ accion: "ubicacion", lat: 38.2653, lng: -0.7013 });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ direccion: "Calle Reina Victoria 8", poblacion: "Elche" });
    expect((await llamarWeb({ accion: "ubicacion", lat: "x" })).status).toBe(400);
  });

  it("la web ve los tipos solo con las reservas encendidas", async () => {
    expect(await (await llamarWeb({ accion: "config" })).json()).toMatchObject({ activo: true, tipos: [{ clave: "medicion" }, { clave: "obra" }] });
    db.tabla("visitas_config")[0].activo = false;
    expect(await (await llamarWeb({ accion: "config" })).json()).toMatchObject({ activo: false, tipos: [] });
    const r = await llamarWeb({ accion: "huecos", direccion: "C/ Mayor, 1", poblacion: "Elche", tipo: "medicion" });
    expect(r.status).toBe(503);
  });

  it("ofrece los martes con horas; una dirección que no existe da error claro", async () => {
    const r = await (await llamarWeb({ accion: "huecos", direccion: "C/ Mayor, 1", poblacion: "Elche", tipo: "medicion" })).json();
    expect(r.dias[0].fecha).toBe("2026-12-08"); // el 1 queda dentro de los 2 días mínimos
    expect(r.dias[0].horas[0]).toBe("09:00");
    expect(r.dias.every((d: { fecha: string }) => new Date(`${d.fecha}T12:00:00Z`).getUTCDay() === 2)).toBe(true);
    const mal = await llamarWeb({ accion: "huecos", direccion: "Calle inventada", poblacion: "Narnia", tipo: "medicion" });
    expect(mal.status).toBe(422);
  });

  it("reserva; la misma hora otra vez ya no está libre", async () => {
    const datos = { accion: "reservar", fecha: MARTES, hora: "09:00", tipo: "medicion", nombre: "Ana López", telefono: "600 11 22 33", direccion: "C/ Mayor, 1", poblacion: "Elche", consent: true };
    const r = await llamarWeb(datos);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ fecha: MARTES, hora: "09:00", tipo: "Medir ventanas o mampara" });
    expect(db.tabla("visitas_tecnicas")).toHaveLength(1);
    const otra = await llamarWeb({ ...datos, nombre: "Luis" });
    expect(otra.status).toBe(409);
    const h = await huecos(ctx, await leerConfig(ctx), { direccion: "C/ Mayor, 2", poblacion: "Elche", tipo: "medicion", fecha: MARTES });
    expect(h.dias[0].horas).not.toContain("09:00");
    expect(h.dias[0].horas).not.toContain("09:30"); // 9:00-9:30 + viaje + margen
  });

  it("tope de km: con una visita en Elche, no ofrece al lado una de Alicante (a más de 15 km)", async () => {
    db.tabla("visitas_tecnicas").push(visita(uuid(), "09:00", "Elche"));
    const cfg = { ...(await leerConfig(ctx)), km_max_entre_visitas: 15 };
    const lejos = await huecos(ctx, cfg, { direccion: "C/ Mayor, 2", poblacion: "Alicante", tipo: "medicion", fecha: MARTES });
    expect(lejos.dias).toEqual([]);
    const cerca = await huecos(ctx, cfg, { direccion: "C/ Mayor, 2", poblacion: "Elche", tipo: "medicion", fecha: MARTES });
    expect(cerca.dias[0].horas.length).toBeGreaterThan(0);
    const sinTope = await huecos(ctx, { ...cfg, km_max_entre_visitas: 0 }, { direccion: "C/ Mayor, 2", poblacion: "Alicante", tipo: "medicion", fecha: MARTES });
    expect(sinTope.dias[0].horas.length).toBeGreaterThan(0);
  });

  it("valida, pide el consentimiento y el campo trampa no guarda nada", async () => {
    expect((await llamarWeb({ accion: "reservar", fecha: MARTES, hora: "09:00", tipo: "medicion", nombre: "A", telefono: "600112233", direccion: "x", poblacion: "Elche", consent: true })).status).toBe(400);
    expect((await llamarWeb({ accion: "reservar", fecha: MARTES, hora: "09:00", tipo: "medicion", nombre: "Ana", telefono: "600112233", direccion: "C/ Mayor", poblacion: "Elche" })).status).toBe(400);
    const trampa = await llamarWeb({ accion: "reservar", website: "spam", fecha: MARTES, hora: "09:00" });
    expect(trampa.status).toBe(200);
    expect(db.tabla("visitas_tecnicas")).toHaveLength(0);
  });
});

describe("optimizador y respuesta del cliente", () => {
  beforeEach(() => {
    // Reservaron Alicante 9:00, Elche 10:00 y Santa Pola 11:00: saliendo de Crevillente es mejor Elche → Santa Pola → Alicante.
    db.tabla("visitas_tecnicas").push(visita(uuid(), "09:00", "Alicante"), visita(uuid(), "10:00", "Elche"), visita(uuid(), "11:00", "Santa Pola"));
  });

  it("toca optimizar 7 días antes (y los 2 anteriores por si no corrió)", async () => {
    expect(fechasAOptimizar(await leerConfig(ctx), "2026-12-08")).toEqual(["2026-12-13", "2026-12-14", MARTES]);
  });

  it("simular no guarda nada; de verdad crea propuestas con mensaje y enlace firmado", async () => {
    const cfg = await leerConfig(ctx);
    const sim = await optimizarFecha(ctx, cfg, MARTES, { simular: true });
    expect(sim[0].resultado).toBe("propuesta");
    expect(sim[0].viajeNuevo!).toBeLessThan(sim[0].viajeActual!);
    expect(db.tabla("visitas_propuestas")).toHaveLength(0);

    const r = await optimizarFecha(ctx, cfg, MARTES);
    expect(r[0].resultado).toBe("propuesta");
    const props = db.tabla("visitas_propuestas");
    expect(props.length).toBe(r[0].cambios!.length);
    expect(props.length).toBeGreaterThan(0);
    const codigo = await codigoPropuesta(String(props[0].id), SAL);
    expect(String(props[0].mensaje)).toContain(`https://web.example/visita/${codigo}`);
    expect(props[0].enviada_por).toBeUndefined(); // sin la API de WhatsApp: se envía desde el panel
    expect(db.tabla("notificaciones_dashboard")[0]).toMatchObject({ tipo: "visita_propuesta" });
    // No se vuelve a optimizar la misma franja.
    expect((await optimizarFecha(ctx, cfg, MARTES))[0].resultado).toBe("ya_optimizada");
    // A mano tampoco, mientras haya propuestas sin responder en la franja.
    expect((await optimizarFecha(ctx, cfg, MARTES, { manual: true }))[0].resultado).toBe("ya_optimizada");
  });

  it("el cliente ve la propuesta; la visita solo se mueve cuando el día cuadra", async () => {
    const cfg = await leerConfig(ctx);
    await optimizarFecha(ctx, cfg, MARTES);
    const props = db.tabla("visitas_propuestas");
    const codigos = await Promise.all(props.map((p) => codigoPropuesta(String(p.id), SAL)));

    const ver = await (await llamarWeb({ accion: "propuesta", codigo: codigos[0] })).json();
    expect(ver).toMatchObject({ estado: "pendiente", hora_actual: String(props[0].hora_actual), hora_propuesta: String(props[0].hora_propuesta) });
    expect((await llamarWeb({ accion: "propuesta", codigo: "x" })).status).toBe(404);

    // Todos aceptan, uno a uno: al final, todas las visitas están en su hora nueva.
    for (const codigo of codigos) {
      const r = await llamarWeb({ accion: "responder", codigo, acepta: true });
      expect(r.status).toBe(200);
    }
    for (const p of props) {
      expect(p.aplicada).toBe(true);
      const v = db.tabla("visitas_tecnicas").find((x) => x.id === p.visita_id)!;
      expect(String(v.hora_inicio).slice(0, 5)).toBe(p.hora_propuesta);
    }
  });

  it("si uno no acepta, quien sí aceptó no se mueve si choca con él", async () => {
    const cfg = await leerConfig(ctx);
    await optimizarFecha(ctx, cfg, MARTES);
    const props = db.tabla("visitas_propuestas");
    const horasAntes = db.tabla("visitas_tecnicas").map((v) => v.hora_inicio);
    // Solo responde (y acepta) la primera; las demás siguen pendientes en su hora actual.
    await llamarWeb({ accion: "responder", codigo: await codigoPropuesta(String(props[0].id), SAL), acepta: true });
    const v0 = db.tabla("visitas_tecnicas").find((x) => x.id === props[0].visita_id)!;
    const otras = db.tabla("visitas_tecnicas").filter((x) => x.id !== v0.id);
    const nueva = Number(String(props[0].hora_propuesta).slice(0, 2)) * 60 + Number(String(props[0].hora_propuesta).slice(3, 5));
    const choca = otras.some((o) => {
      const s = Number(String(o.hora_inicio).slice(0, 2)) * 60 + Number(String(o.hora_inicio).slice(3, 5));
      return Math.abs(s - nueva) < 45;
    });
    if (choca) {
      expect(props[0].aplicada).not.toBe(true);
      expect(db.tabla("visitas_tecnicas").map((v) => v.hora_inicio)).toEqual(horasAntes);
    } else {
      expect(props[0].aplicada).toBe(true);
    }
  });
});

describe("ruta de cada día (agenda y mapa del panel)", () => {
  it("km y minutos del taller a cada visita y la vuelta; sin las canceladas", async () => {
    db.tabla("visitas_tecnicas").push(visita("00000000-0000-4000-8000-000000000002", "10:00", "Santa Pola"));
    db.tabla("visitas_tecnicas").push(visita("00000000-0000-4000-8000-000000000001", "09:00", "Elche"));
    db.tabla("visitas_tecnicas").push(visita("00000000-0000-4000-8000-000000000003", "11:00", "Alicante", { estado: "cancelada" }));
    const r = await rutasDias(ctx, await leerConfig(ctx), MARTES, MARTES);
    expect(r.dias).toHaveLength(1);
    const d = r.dias[0];
    expect(d.visitas).toEqual(["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"]);
    expect(d.tramos.map((t) => t.hasta)).toEqual([d.visitas[0], d.visitas[1], "origen"]);
    expect(d.tramos.every((t) => typeof t.km === "number" && t.km > 0)).toBe(true);
    expect(d.km).toBeCloseTo(d.tramos.reduce((a, t) => a + t.km!, 0), 1);
    expect(d.trazado).toBeNull();
    expect(r.origen).toEqual({ lat: 38.2497, lng: -0.8094 });
  });
});
