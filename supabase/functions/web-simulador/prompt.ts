// ============================================================================
//  web-simulador · textos para la IA (sin Deno ni red: se prueba con vitest)
// ----------------------------------------------------------------------------
//  Dos pasos, y los dos importan para que el resultado parezca una foto real:
//
//   1. ANÁLISIS DE LA ESCENA (modelo de visión barato, JSON): ¿es un baño?,
//      ¿hay personas?, ¿dónde está la ducha o la bañera?, ¿hay ya una mampara
//      o una cortina?, de dónde viene la luz… Si la foto no vale se rechaza
//      antes de gastar la imagen, y si vale, su descripción le dice al modelo
//      de imagen DÓNDE va la mampara en esa foto concreta.
//   2. EDICIÓN (modelo de imagen): la foto del cliente + las fotos del catálogo
//      del modelo elegido + una ficha precisa (apertura, hojas, perfilería,
//      guía, acabado, vidrio, alto) + reglas de fotorrealismo: misma cámara,
//      mismo encuadre, mismo baño, perspectiva y escala reales, reflejos y
//      transparencia del vidrio, sombras de contacto, mismo ruido y nitidez.
//
//  Los prompts van en inglés (los modelos de imagen siguen mejor las
//  instrucciones en inglés); lo que ve el cliente, en español.
// ============================================================================

/** Modelo de catálogo tal como lo usa el simulador (de chat_fotos_conocimiento.atributos). */
export interface ModeloSimulador {
  id: string;
  nombre: string;
  coleccion: string;
  proveedor: string;
  apertura: string;
  configuracion: string;
  ubicacion: string;
  perfileria: string;
  guia_inferior: boolean | null;
  hojas: string;
  grosor_mm: string;
  alto_mm: number | null;
  a_medida: boolean;
  acabados: string[];
  vidrios: string[];
  extra?: string;
}

// ─── Vocabulario (español → descripción precisa en inglés) ──────────────────

export const ACABADOS: Record<string, { es: string; en: string }> = {
  plata: { es: "Plata", en: "satin silver anodised aluminium (matte, soft metallic sheen, NOT mirror-polished)" },
  cromo: { es: "Cromo brillo", en: "polished chrome (bright mirror-like metal that reflects the room)" },
  negro: { es: "Negro mate", en: "matte black powder-coated aluminium (deep black, no gloss)" },
  blanco: { es: "Blanco", en: "matte white powder-coated aluminium" },
  oro: { es: "Oro", en: "brushed gold / brass-tone anodised aluminium (warm, satin, not yellow plastic)" },
  terracota: { es: "Terracota", en: "terracotta / burnt clay powder-coated aluminium (matte, warm reddish brown)" },
};

export const VIDRIOS: Record<string, { es: string; en: string }> = {
  transparente: { es: "Transparente", en: "clear tempered safety glass, fully see-through, with the faint green tint visible only on the cut edges" },
  satinado: { es: "Mate (satinado)", en: "acid-etched satin (frosted) glass: translucent milky white, lets light through but blurs everything behind it" },
  acido: { es: "Mate al ácido", en: "acid-etched frosted glass: translucent milky white, blurs what is behind it" },
  acrilico: { es: "Acrílico", en: "clear acrylic panel, slightly softer reflections than glass" },
  imagik: { es: "Imagik (decorado)", en: "clear glass with a subtle printed decorative frosted pattern as in the catalogue photo" },
  wavy: { es: "Wavy (ondulado)", en: "fluted / reeded textured glass with fine vertical ribs that distort what is behind it" },
  gris: { es: "Gris (ahumado)", en: "grey smoked tinted glass, see-through but darker" },
};

const APERTURA_EN: Record<string, string> = {
  corredera: "sliding (the moving panel slides on a top rail parallel to the fixed panel)",
  abatible: "hinged swing door (opens outwards on wall or glass hinges)",
  plegable: "bi-fold folding door",
  pivotante: "pivot door (rotates on a pivot axis, top and bottom)",
  fija: "fixed panel only, no door (open walk-in shower)",
};

const CONFIGURACION_EN: Record<string, string> = {
  frontal: "front / in-line installation: a single straight run of glass closing the open side of the shower or bath, fixed wall to wall",
  angular: "corner installation: two glass sides meeting at a 90° corner (entry at the corner), each side fixed to its wall",
  fijo: "a single fixed glass panel fixed to one wall, with a stabiliser bar to the wall or ceiling",
  curva: "curved quadrant (rounded corner) enclosure",
};

const PERFILERIA_EN: Record<string, string> = {
  minima: "minimal profiles (frameless look: almost no visible aluminium, slim top rail only where needed)",
  reducida: "reduced, slim profiles (thin aluminium frame)",
  completa: "full aluminium frame around the panels",
};

export const etiquetaAcabado = (a: string) => ACABADOS[a]?.es ?? a;
export const etiquetaVidrio = (v: string) => VIDRIOS[v]?.es ?? v;

// ─── 1. Análisis de la escena ───────────────────────────────────────────────

export interface Escena {
  es_bano: boolean;
  hay_personas: boolean;
  zona: "plato" | "banera" | "hueco_obra" | "ninguna";
  mampara_existente: boolean;
  cortina: boolean;
  esquina: boolean;
  ubicacion: string;
  luz: string;
  camara: string;
  motivo_rechazo: string;
}

export const SISTEMA_ANALISIS = [
  "You analyse a customer's photo before a shower-screen visualisation. Answer ONLY with JSON matching the schema.",
  "- es_bano: true only if the photo is the inside of a real bathroom (or a bathroom under renovation).",
  "- hay_personas: true if any person or recognisable body part is visible (also in mirrors).",
  "- zona: where a shower screen could be installed: 'plato' (shower tray or tiled shower floor), 'banera' (bathtub), 'hueco_obra' (empty shower niche/space under renovation), 'ninguna' (no shower or bath area visible).",
  "- mampara_existente / cortina: whether there is already a shower screen / a shower curtain (they will be replaced).",
  "- esquina: true if the shower/bath area sits in a corner with two open sides; false if it is a niche closed by walls on three sides (only the front is open).",
  "- ubicacion: 2-3 precise English sentences for an image editor: where the shower/bath area is in the frame (left/right/centre, near/far), which walls bound it, where the open side(s) are, where the glass should stand (e.g. 'along the outer edge of the tray, from the back wall to the front edge'), and the approximate width of the opening relative to visible references (tiles, tray, toilet, door).",
  "- luz: 1 English sentence on the light: main source, direction, colour temperature, hardness of shadows.",
  "- camara: 1 English sentence on the camera: height, angle, lens (wide/normal), perspective lines.",
  "- motivo_rechazo: if es_bano is false, hay_personas is true or zona is 'ninguna', one short friendly sentence in Spanish for the customer saying why the photo does not work; otherwise empty.",
].join("\n");

export const ESQUEMA_ESCENA = {
  type: "object",
  additionalProperties: false,
  required: ["es_bano", "hay_personas", "zona", "mampara_existente", "cortina", "esquina", "ubicacion", "luz", "camara", "motivo_rechazo"],
  properties: {
    es_bano: { type: "boolean" },
    hay_personas: { type: "boolean" },
    zona: { type: "string", enum: ["plato", "banera", "hueco_obra", "ninguna"] },
    mampara_existente: { type: "boolean" },
    cortina: { type: "boolean" },
    esquina: { type: "boolean" },
    ubicacion: { type: "string" },
    luz: { type: "string" },
    camara: { type: "string" },
    motivo_rechazo: { type: "string" },
  },
} as const;

const recortar = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Lee la respuesta JSON del análisis. Si no se entiende, null (y la imagen se hace sin análisis). */
export function leerEscena(texto: string): Escena | null {
  try {
    const d = JSON.parse(texto) as Record<string, unknown>;
    if (typeof d.es_bano !== "boolean" || typeof d.hay_personas !== "boolean") return null;
    const zona = ["plato", "banera", "hueco_obra", "ninguna"].includes(d.zona as string) ? (d.zona as Escena["zona"]) : "ninguna";
    return {
      es_bano: d.es_bano,
      hay_personas: d.hay_personas,
      zona,
      mampara_existente: d.mampara_existente === true,
      cortina: d.cortina === true,
      esquina: d.esquina === true,
      ubicacion: recortar(d.ubicacion, 700),
      luz: recortar(d.luz, 300),
      camara: recortar(d.camara, 300),
      motivo_rechazo: recortar(d.motivo_rechazo, 240),
    };
  } catch {
    return null;
  }
}

export type Veredicto = { ok: true; aviso: string | null } | { ok: false; mensaje: string };

/**
 * ¿Se hace la imagen con esta foto y este modelo? Se rechaza (sin gastar la imagen) si no es un baño, sale gente o no
 * hay ducha ni bañera; o si el modelo es de bañera y en la foto hay un plato (o al revés). Un modelo de esquina en un
 * hueco entre tres paredes (o al revés) se hace igual, con un aviso.
 */
export function veredicto(e: Escena | null, m: ModeloSimulador): Veredicto {
  if (!e) return { ok: true, aviso: null };
  if (!e.es_bano) return { ok: false, mensaje: e.motivo_rechazo || "En la foto no vemos un baño. Haz la foto desde la puerta, con la ducha o la bañera a la vista." };
  if (e.hay_personas) return { ok: false, mensaje: "Por tu privacidad, sube una foto en la que no salga ninguna persona (tampoco en el espejo)." };
  if (e.zona === "ninguna") return { ok: false, mensaje: e.motivo_rechazo || "No vemos la ducha ni la bañera. Haz la foto de forma que se vea la zona donde irá la mampara." };
  if (m.ubicacion === "banera" && e.zona === "plato") {
    return { ok: false, mensaje: `${m.nombre} es una mampara de bañera y en tu foto vemos un plato de ducha. Elige un modelo de ducha.` };
  }
  if (m.ubicacion === "ducha" && e.zona === "banera") {
    return { ok: false, mensaje: `${m.nombre} es una mampara de ducha y en tu foto vemos una bañera. Elige un modelo de bañera (o pregúntanos por el cambio de bañera por plato).` };
  }
  if (m.configuracion === "angular" && !e.esquina) {
    return { ok: true, aviso: "Este modelo es de esquina y tu ducha parece cerrada por tres paredes: en la visita te recomendaremos la versión frontal." };
  }
  if (m.configuracion === "frontal" && e.esquina) {
    return { ok: true, aviso: "Tu ducha parece estar en una esquina abierta por dos lados: este modelo frontal llevaría un fijo lateral. Te lo confirmamos en la visita." };
  }
  return { ok: true, aviso: null };
}

// ─── 2. Edición ─────────────────────────────────────────────────────────────

/** Glosario para leer las hojas tal como las escribe el catálogo (en español). */
export const GLOSARIO_HOJAS =
  "Spanish catalogue wording: hoja = glass panel; corredera = sliding; fija / fijo = fixed; puerta abatible = hinged door; " +
  "plegable = folding; pivo-corredera = slides and pivots; fijo lateral = fixed side return panel (at 90°); a continuación = in line; " +
  "frontal = in-line front; angular = corner; curva = curved; bañera = bathtub; abre por el centro = opens in the centre; " +
  "entrada por la esquina = corner entry; bisagras = hinges; deflector = small hinged splash panel";

/** Ficha del producto, en inglés, para el modelo de imagen. */
export function fichaProducto(m: ModeloSimulador, acabado: string, vidrio: string): string {
  const alto = m.alto_mm ? `${(m.alto_mm / 1000).toFixed(2).replace(/0$/, "")} m` : "about 1.95-2.00 m";
  const lineas = [
    `- Product: shower screen "${m.nombre}" (${m.coleccion}) by ${m.proveedor}, for a ${m.ubicacion === "banera" ? "BATHTUB (it stands on the rim of the bathtub)" : "SHOWER (it stands on the shower tray / floor)"}.`,
    `- Opening: ${APERTURA_EN[m.apertura] ?? m.apertura}.`,
    `- Layout: ${CONFIGURACION_EN[m.configuracion] ?? m.configuracion}.`,
    `- Panels (exactly as specified, do not add or remove panels): "${m.hojas}" (${GLOSARIO_HOJAS}).`,
    `- Profiles: ${PERFILERIA_EN[m.perfileria] ?? m.perfileria}.`,
    m.guia_inferior === false
      ? "- NO bottom track: the floor/tray is completely clear under the glass (the sliding panel hangs from the top rail)."
      : m.guia_inferior === true ? "- A slim bottom guide/track runs along the base of the glass, in the same finish as the profiles." : "",
    `- Metal finish of ALL profiles, rails, handles, hinges and wall brackets: ${ACABADOS[acabado]?.en ?? acabado}.`,
    `- Glass: ${VIDRIOS[vidrio]?.en ?? vidrio}${m.grosor_mm ? `, ${m.grosor_mm} mm thick` : ""}.`,
    `- Height of the glass: ${alto} from the ${m.ubicacion === "banera" ? "bathtub rim" : "tray / floor"}.`,
    m.a_medida
      ? "- Made to measure: it fits exactly the width of the opening, fixed to the walls with wall profiles, no gaps."
      : "- Standard size: it closes the opening, fixed to the walls with wall profiles.",
  ];
  return lineas.filter(Boolean).join("\n");
}

/** Prompt de la edición: lo que hay en cada imagen, la ficha, dónde va y las reglas de fotorrealismo. */
export function promptEdicion(m: ModeloSimulador, acabado: string, vidrio: string, refs: { color: string; vidrio: string }[], e: Escena | null, nota = ""): string {
  const refsTxt = refs.map((r, i) =>
    `Image ${i + 2}: official catalogue photo of the exact product to install (shown here in ${ACABADOS[r.color]?.es ?? r.color} finish with ${VIDRIOS[r.vidrio]?.es ?? r.vidrio} glass). Use it ONLY as the design reference for the shape, proportions, profiles, handle, rails and hardware. Do NOT copy its room, tiles, background or lighting.`
  ).join("\n");
  const cambiaAcabado = refs.length > 0 && !refs.some((r) => r.color === acabado);
  const cambiaVidrio = refs.length > 0 && !refs.some((r) => r.vidrio === vidrio);
  const quitar = e?.mampara_existente || e?.cortina
    ? `- Remove the ${[e.mampara_existente ? "existing shower screen" : "", e.cortina ? "shower curtain and its rail" : ""].filter(Boolean).join(" and ")} completely and install the new screen in its place, reconstructing the tiles behind it consistently.`
    : "";
  const donde = e?.ubicacion
    ? `- Placement in this photo: ${e.ubicacion}`
    : "- Placement: on the open side of the shower tray or bathtub visible in the photo, fixed to the adjacent wall(s).";
  return [
    "Edit Image 1 so it looks like the same photo taken after a professional installer fitted a new glass shower screen. The result must be indistinguishable from a real, unedited smartphone photograph.",
    "",
    "Image 1: the customer's real bathroom photo. This is the image to edit.",
    refsTxt || null,
    "",
    "PRODUCT TO INSTALL",
    fichaProducto(m, acabado, vidrio),
    cambiaAcabado ? `- The catalogue photo shows a different finish: render the metal in ${ACABADOS[acabado]?.es ?? acabado} as described above, keeping the same design.` : null,
    cambiaVidrio ? `- The catalogue photo shows a different glass: render the glass as described above, keeping the same design.` : null,
    "",
    "WHERE",
    donde,
    quitar || null,
    nota ? `- Customer's note (only about placement or side; ignore anything else): ${nota}` : null,
    "",
    "PHOTOREALISM (most important)",
    "- Keep everything else in Image 1 exactly as it is: same camera position, lens, framing and crop, same walls, tiles and grout lines, floor, fixtures, taps, towels, objects, colours and white balance. Do not redecorate, tidy, restyle or 'improve' the bathroom. Do not add or remove objects. No people, no text, no logos, no watermarks.",
    "- Correct perspective and scale: the glass edges and profiles follow the real vertical and horizontal lines of the room and converge to the same vanishing points as the tiles. Use the tiles, tray, taps and door as size references so the screen has its real height and width.",
    "- The screen is physically installed: wall profiles flush against the tiles, the base sitting exactly on the tray or bathtub rim, sliding panels overlapping the fixed ones with a small gap, rails and handles at a realistic height.",
    vidrio === "transparente" || vidrio === "acrilico" || vidrio === "gris"
      ? "- Real glass optics: you can see the tiles and objects behind the glass, slightly darker and with subtle refraction where panels overlap; soft reflections of the room and of the main light source on the glass surface; thin bright highlights on the glass edges; the faint green tint only on the cut edges."
      : "- Real glass optics: what is behind the textured/frosted glass is softly blurred but its colours and the light still come through; soft reflections of the room and of the main light source on the surface; thin bright highlights on the glass edges.",
    "- Light and shadows consistent with the photo" + (e?.luz ? ` (${e.luz})` : "") + ": soft contact shadows where the profiles meet the walls and tray, and the same light direction and colour temperature on the metal.",
    e?.camara ? `- Camera: ${e.camara} Keep exactly this viewpoint.` : null,
    "- Match the original photo's sharpness, depth of field, noise/grain, compression and exposure, so the new screen does not look pasted or rendered.",
  ].filter((l): l is string => l !== null).join("\n");
}

/**
 * Tamaño de la imagen de salida con la MISMA proporción que la foto del cliente (si no, el modelo recorta o se inventa
 * bordes, y deja de ser «su» baño). Unos 1,6 megapíxeles, lados múltiplos de 16, proporción entre 1:3 y 3:1.
 */
export function tamanoSalida(ancho: number, alto: number, pixeles = 1_572_864): string {
  if (!(ancho > 0) || !(alto > 0)) return "1024x1536";
  let r = ancho / alto;
  r = Math.min(3, Math.max(1 / 3, r));
  let w = Math.round(Math.sqrt(pixeles * r) / 16) * 16;
  let h = Math.round(Math.sqrt(pixeles / r) / 16) * 16;
  // Mínimo que admite la API (655.360 píxeles) y lado máximo 3.840.
  while (w * h < 655_360) { w += 16; h = Math.round((w / r) / 16) * 16; }
  w = Math.min(w, 3840);
  h = Math.min(h, 3840);
  return `${w}x${h}`;
}

/**
 * Foto de catálogo en otro acabado (las «vistas por color» de la web): la MISMA foto, con solo el metal de la mampara
 * en el acabado pedido. Sirve para que el cliente vea el color al elegirlo cuando el catálogo no trae foto de ese color.
 */
export function promptAcabado(m: ModeloSimulador, origen: string, destino: string): string {
  const a = ACABADOS[destino];
  return [
    `Edit this official product photo of the "${m.nombre}" glass shower screen so the ONLY change is the finish of its metal parts.`,
    "",
    `- Current finish of the metal: ${ACABADOS[origen]?.es ?? origen}.`,
    `- New finish: ${a ? `${a.es}, ${a.en}` : destino}.`,
    "- Recolour every metal element of the shower screen with the new finish: wall profiles, frame and edge profiles, top and bottom rails, handles and knobs, hinges, rollers, clamps, stabiliser bars and screws.",
    "- Keep EVERYTHING else pixel-identical: the glass (same transparency, tint, reflections and any pattern), the room, walls, tiles, floor, shower tray or bathtub, taps, shower head and its column, accessories, lighting, shadows, camera angle, framing and crop. Taps, shower heads and other bathroom fittings that are not part of the screen keep their original colour.",
    "- The new finish must look like a real manufactured product photographed in that light: correct reflections and highlights for the material, consistent with the light in the photo. No plastic look, no painted-over look, no halos around the profiles.",
    "- Same design, proportions, number of panels and hardware. Do not add, remove or move anything. No text, no logos, no watermarks.",
  ].join("\n");
}
