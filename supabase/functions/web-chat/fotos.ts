// ============================================================================
//  web-chat · fotos (sin Deno ni red: se prueba con vitest)
// ----------------------------------------------------------------------------
//  Cuando el cliente pide o describe algo que se puede enseñar («quiero una
//  mampara negra con la perfilería mínima», «¿tenéis correderas de 120?»), el
//  chat le enseña fotos debajo de la respuesta. De dónde salen lo decide
//  Web › Asistente › «Fotos en el chat»:
//    · catalogos: la base de conocimiento de fotos de los catálogos elegidos
//      (tabla chat_fotos_conocimiento). Solo la foto: sin textos ni precios.
//    · books: las fotos publicadas de los books de la web (Web › Fotos), con
//      el título que se les puso en el panel.
//    · ninguna: sin fotos.
//
//  Cómo elige (todo determinista, para que se pueda probar):
//    1. ¿Toca enseñar fotos? (`hayQueEnsenar`): se habla de mamparas en la
//       pregunta (o antes en la conversación si la pregunta sigue el hilo,
//       «¿y en blanco?», hasta que se habló de otra cosa) y el cliente pide verlas, dice que quiere/busca una o da algún
//       detalle (color, apertura, perfilería, medidas…). «¿Cuánto cuesta una
//       mampara?» o «¿cómo se limpia?» no enseñan nada.
//    2. Qué pide (`extraerFiltros`): color del perfil, perfilería (mínima,
//       reducida o completa), apertura (corredera, abatible, fija, plegable,
//       pivotante), forma (frontal, angular, curva), ducha o bañera, vidrio y
//       medidas («120x80», «1,40 m», «de 90 cm», «2 m de alto»), con sinónimos.
//    3. Puntúa cada foto (`puntuar`) y elige hasta 4 de modelos distintos
//       (`elegirFotos`). Si nada cumple todo, afloja lo menos importante
//       (vidrio → medidas → color → perfilería → forma → bañera → apertura) y
//       se lo dice a la IA para que lo explique.
//    4. `bloqueFotos` le cuenta a la IA qué fotos verá el cliente (sin marcas,
//       modelos ni precios) para que la respuesta hable de ellas.
// ============================================================================

export type Color = "negro" | "blanco" | "plata" | "cromo" | "oro" | "terracota";
export type Apertura = "corredera" | "abatible" | "fija" | "pivotante" | "plegable";
export type Configuracion = "frontal" | "angular" | "curva" | "fijo";
export type Ubicacion = "ducha" | "banera";
export type Perfileria = "minima" | "reducida" | "completa";
export type Vidrio = "transparente" | "satinado" | "wavy" | "acrilico" | "acido" | "gris" | "imagik";
export type Medidas =
  | { tipo: "frontal"; min: number; max: number }
  | { tipo: "angular"; lado_min: number; lado_max: number }
  | { tipo: "angular_suma"; min: number; max: number };

export type FuenteFotos = "ninguna" | "catalogos" | "books";
export const FUENTES_FOTOS: FuenteFotos[] = ["ninguna", "catalogos", "books"];
export const MAX_FOTOS = 4;
export const MAX_FOTOS_VISTAS = 60;

/** Una foto que el chat puede enseñar, venga de un catálogo o de un book de la web. */
export interface FotoConocimiento {
  id: string;
  origen: "catalogo" | "book";
  /** Ruta en la web (/conocimiento/…) o URL completa (books). */
  url: string;
  /** Título visible (solo books: en los catálogos se enseña solo la foto). */
  titulo?: string | null;
  categoria: string;
  /** Modelo o grupo: no se enseñan dos fotos del mismo. */
  grupo: string;
  serie?: string | null;
  orden?: number;
  ancho?: number | null;
  alto?: number | null;
  color?: Color | null;
  acabados?: Color[];
  vidrio?: Vidrio | null;
  vidrios?: Vidrio[];
  apertura?: Apertura | null;
  configuracion?: Configuracion | null;
  ubicacion?: Ubicacion | null;
  perfileria?: Perfileria | null;
  guia_inferior?: boolean | null;
  hojas?: string | null;
  grosor_mm?: string | null;
  medidas?: Medidas | null;
  alto_mm?: number | null;
  alto_max_mm?: number | null;
  a_medida?: boolean | null;
  extra?: string | null;
  /** Texto libre que también puntúa (palabras clave del catálogo o título y descripción del book). */
  palabras?: string[];
  /** Solo catálogos: proveedor y nombre del modelo (para la referencia del presupuesto, nunca en el chat). */
  proveedor?: string | null;
  modelo?: string | null;
  coleccion?: string | null;
}

export interface Filtros {
  categoria: "mamparas" | "otra" | null;
  colores: Color[];
  perfileria: Perfileria | null;
  apertura: Apertura | null;
  configuracion: Configuracion | null;
  ubicacion: Ubicacion | null;
  vidrio: Vidrio | null;
  /** Anchos en mm (uno, o dos si dice «120x80»). */
  anchos: number[];
  /** Alto en mm. */
  alto: number | null;
  /** «Sin guía abajo / sin carril en el suelo». */
  sinGuia: boolean;
}

// ─── Texto ──────────────────────────────────────────────────────────────────

/** Minúsculas, sin tildes (la ñ se queda) y con espacios normalizados. */
export function normalizar(t: string): string {
  return t
    .toLowerCase()
    .replace(/ñ/g, "\uE000")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\uE000/g, "ñ")
    .replace(/[¿?¡!"“”«»()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const hay = (t: string, re: RegExp) => re.test(t);

// Categorías: de qué se habla.
// «mampara» y sus erratas más comunes al escribir deprisa: «mapara», «manpara», «mamapara», «mampra», «mapmara».
const RE_MAMPARA = /\bma(?:m|n|ma)?par|\bmampra|\bmapmar|\bducha|\bba[nñ]era|\bwalk ?-?in\b|\bcabina\b|\bplato de ducha/;
const RE_OTRA = /\bespejo|\bventana|\bbarandill|\barmario|\bdomino\b|\bcerramiento(?! de (la )?ducha)|\bpuerta de (entrada|calle|aluminio)|\btoldo|\bpersiana|\bmosquitera/;

// Colores del perfil.
const COLORES: Array<[Color, RegExp]> = [
  ["negro", /\bnegr[oa]s?\b|\bblack\b|\bantracita\b|\bgrafito\b|\boscur[oa]s?\b/],
  ["blanco", /\bblanc[oa]s?\b|\bwhite\b/],
  ["oro", /\boro\b|\bdorad[oa]s?\b|\blaton\b|\bgold\b|\bchampan\b|\bchampagne\b/],
  ["terracota", /\bterracota\b|\bcobre\b|\bcobriz[oa]s?\b|\bbronce\b|\brosa(do)? palo\b/],
  ["cromo", /\bcrom(o|ad[oa]s?)\b|\bbrillante\b/],
  ["plata", /\bplat(a|ead[oa]s?)\b|\baluminio( natural| plata| anodizado)?\b|\banodizad[oa]\b|\binox(idable)?\b|\bacero\b|\bsilver\b|\bgris metal/],
];
// «cristal blanco», «vidrio mate»…: hablan del vidrio, no del perfil.
const RE_VIDRIO_BLANCO = /\b(cristal|vidrio)(es)? (blanc[oa]|mate|lechos[oa])\b/;

const RE_PERFIL_MINIMA = new RegExp(
  [
    "perfil(eria|es)? (minim|fin[oa]|discret|delgad|estrech|reducid|escas|liger|invisible|oculto)",
    "(minim[oa]|poc[oa]|escas[oa]|menos) (de )?perfil",
    "sin (apenas )?(perfil|perfileria|perfiles|marco|marcos|aluminio)",
    "casi sin (perfil|marco)",
    "minimalist",
    "frameless",
    "sin marco",
    "todo (de )?cristal",
    "solo (de )?cristal",
    "que no se (vea|note)n? (el |la |los |las )?(perfil|perfiles|perfileria|aluminio|marco)",
    "(perfil|perfileria|marco) (que )?no se (vea|note)",
    "lo mas limpi",
    "lo menos perfil",
  ].join("|"),
);
const RE_SIN_GUIA = /\bsin (guia|carril|rail|riel|perfil)( inferior| (en el |del )?suelo| abajo| de abajo| por abajo)?\b(?! lateral)|\bsin nada (en el suelo|abajo)\b|\bque no tenga (guia|carril)/;
const RE_PERFIL_COMPLETA = /\bcon marco\b|\benmarcad|\bperfil(eria)? complet|\bclasic[oa]s?\b|\brobust|\bperfil(es)? grues|\bmarco complet|\bperfil(eria)? de (aluminio )?de toda la vida/;

const APERTURAS: Array<[Apertura, RegExp]> = [
  ["plegable", /\bpleg(able|ables|adiza|a)\b|\bacordeon\b|\bplegable/],
  ["pivotante", /\bpivot|\bpivo\b|\bpivo-?corred|\bgiratori/],
  ["abatible", /\babatib|\bbatient|\bbisagra|\bpracticable|\bpuerta (que )?(se )?abr|\babr(a|e|en) (hacia )?(fuera|dentro|afuera|adentro)|\bcomo una puerta\b|\bpuertas? abatible/],
  ["corredera", /\bcorreder|\bdeslizant|\bdesliz|\bque corra\b|\bque se deslice|\bsliding\b|\bcorrediz/],
  ["fija", /\bwalk ?-?in\b|\bpanel(es)? fij|\bsin puertas?\b|\bducha abierta\b|\btipo italian|\bducha (a la )?italiana\b|\bun (solo )?cristal fijo\b|\bsolo un (cristal|panel)\b|\bun solo (cristal|panel)\b|\bmampara fija\b|\bfij[oa]s?\b(?! lateral)(?! a continuacion)/],
];

const CONFIGURACIONES: Array<[Configuracion, RegExp]> = [
  ["curva", /\bcurv[oa]s?\b|\bsemicircul|\bredond[oa]s?\b|\bcircular\b|\bcuarto de circulo\b|\bsemicurva/],
  ["angular", /\bangular(es)?\b|\besquin|\brincon|\ben (forma de )?l\b|\bdos lados\b|\b2 lados\b|\bfijo lateral\b|\blateral fijo\b|\bcon (un )?lateral\b|\bde canto\b/],
  ["frontal", /\bfrontal(es)?\b|\bde pared a pared\b|\bentre (dos |las )?paredes\b|\bhornacina\b|\bnicho\b|\bun solo frente\b|\bhueco de ducha\b|\bhueco\b|\brecta\b/],
];

const VIDRIOS: Array<[Vidrio, RegExp]> = [
  ["wavy", /\bwavy\b|\bondulad|\bestriad|\bacanalad|\bcon ondas\b|\bonda(s)?\b|\btexturad|\breeded\b|\bfluted\b|\brayado vertical/],
  ["acrilico", /\bacrilic|\bpolicarbonat|\bplastic|\bagua viva\b/],
  ["gris", /\bgris humo\b|\bahumad|\bvidrio gris\b|\bcristal gris\b|\bhumo\b/],
  ["acido", /\bal acido\b|\bacidad|\bacido\b/],
  ["satinado", /\bsatinad|\btranslucid|\bopac[oa]|\besmerilad|\bserigraf|\bfranjas\b|\bprivacidad\b|\bintimidad\b|\bque no se vea (nada|a traves|desde fuera|el interior|dentro)|\b(cristal|vidrio)(es)? (mate|blanc|lechos)|\bmate (el )?(cristal|vidrio)|\blechos[oa]/],
  ["transparente", /\btransparent|\bextraclar|\bcristal claro\b|\bvidrio claro\b|\bclaro\b/],
];

const RE_PIDE_VER = /\bfotos?\b|\bimagen(es)?\b|\bense[nñ]|\bmuestr|\bmostra|\bver (alguna|algun|algo|modelos|ejemplos|opciones|como|mas)|\bverla|\bverlas|\bpuedo ver\b|\bejemplos?\b|\bmodelos?\b|\bopciones\b|\bideas?\b|\bcatalogo|\bcomo (seria|quedaria|queda|quedan)\b|\bque (tipos|modelos|opciones|mamparas)\b|\btipos? de\b|\b(teneis|tienes|hay|haceis|trabajais|vendeis|poneis|instalais) (alguna|algun|algunas|algunos|modelos|mamparas?|fotos|opciones|de esas|de estas)\b|\bmas fotos\b|\botras? (opcion|opciones|fotos|modelos|mamparas?)\b|\bmas (opciones|modelos|ejemplos)\b|\balguna mas\b/;
const RE_QUIERE = /\bquier[oa]\b|\bquisiera\b|\bbusco\b|\bbuscando\b|\bnecesit|\bme gustari|\bme interesa|\brecomiend|\baconsej|\bque me (recomiendas|aconsejas|sugieres)|\bcual (me )?(pongo|elijo|recomiendas)|\bme encaja|\bcambiar (la|mi) mampara|\bponer (una )?mampara|\binstalar (una )?mampara/;
// «Quiero saber cuánto cuesta…»: pide información, no fotos (salvo que dé detalles).
const RE_QUIERE_INFO = /\b(quiero|quisiera|queria|necesito|me gustaria) (saber|preguntar|consultar|informacion|pedir (cita|presupuesto|una visita|la visita)|que (me )?(llameis|llamen|venga|vengais)|un presupuesto|presupuesto|una visita|cita)\b/;
const RE_NO_FOTOS = /\bsin fotos\b|\bno (me )?(ense[nñ]es|mandes|pongas|muestres) fotos|\bno quiero fotos/;

// ─── Medidas ────────────────────────────────────────────────────────────────

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const UNIDAD = String.raw`(mm|milimetros?|cm|centimetros?|cms|mts?|metros?|m)?`;
const RE_PAR = new RegExp(String.raw`${NUM}\s*${UNIDAD}\s*(?:x|por|\*|×)\s*${NUM}\s*${UNIDAD}(?![a-z])`, "g");
const RE_SUELTA = new RegExp(String.raw`${NUM}\s*${UNIDAD}(?![a-z0-9])`, "g");

/** Pasa una medida a mm. Sin unidad: con decimales y < 4, metros; hasta 400, cm; más, mm. */
export function aMilimetros(valor: string, unidad?: string): number | null {
  const n = Number(valor.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = (unidad ?? "").toLowerCase();
  let mm: number;
  if (u.startsWith("mm") || u.startsWith("mili")) mm = n;
  else if (u.startsWith("c")) mm = n * 10;
  else if (u.startsWith("m")) mm = n * 1000;
  else if (n < 4) mm = n * 1000;
  else if (n <= 400) mm = n * 10;
  else mm = n;
  mm = Math.round(mm);
  return mm >= 300 && mm <= 4000 ? mm : null;
}

/** Anchos y alto (mm) que menciona el texto. Las cifras sueltas sin unidad solo cuentan junto a palabras de medida. */
export function extraerMedidas(texto: string): { anchos: number[]; alto: number | null } {
  const t = normalizar(texto);
  const anchos: number[] = [];
  let alto: number | null = null;
  const usados: Array<[number, number]> = [];
  for (const m of t.matchAll(RE_PAR)) {
    const a = aMilimetros(m[1], m[2] ?? m[4]);
    const b = aMilimetros(m[3], m[4] ?? m[2]);
    if (a && b) {
      anchos.push(a, b);
      usados.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
    }
  }
  for (const m of t.matchAll(RE_SUELTA)) {
    const i = m.index ?? 0;
    if (usados.some(([d, h]) => i >= d && i < h)) continue;
    const antes = t.slice(Math.max(0, i - 28), i);
    const despues = t.slice(i + m[0].length, i + m[0].length + 22);
    const unidad = m[2];
    // Cifras sin unidad: solo con contexto de medida («mide 120», «de ancho 90», «hueco de 140»).
    const contexto = /\b(mide|miden|medida|medidas|ancho|anchura|largo|hueco|frente|frontal|lado|de alto|alto|altura|plato( de ducha)?( de)?|mampara de|ducha de|bañera de|banera de)\b/.test(antes)
      || /^\s*(de )?(ancho|anchura|largo|alto|altura|de frente)\b/.test(despues);
    // «1,60» o «0.90» sin unidad: metros.
    const decimalMetros = !unidad && /[.,]\d/.test(m[1]) && Number(m[1].replace(",", ".")) >= 0.5 && Number(m[1].replace(",", ".")) < 4;
    if (!unidad && !contexto && !decimalMetros) continue;
    if (!unidad && /\b(\d+ )?(hojas?|puertas?|años?|anos|dias|semanas|euros?|€|personas|mm de grosor)/.test(despues.slice(0, 12))) continue;
    if (/^\s*(mm )?(de )?(grosor|espesor)/.test(despues) || /\b(grosor|espesor|vidrio de|cristal de)\s*$/.test(antes)) continue;
    const mm = aMilimetros(m[1], unidad);
    if (!mm) continue;
    const esAlto = /\b(alto|altura|de alto)\b/.test(despues.slice(0, 14)) || /\b(alto|altura)( de)?\s*$/.test(antes);
    if (esAlto) alto = mm;
    else if (anchos.length < 2) anchos.push(mm);
  }
  return { anchos: anchos.slice(0, 2), alto };
}

// ─── Qué pide ───────────────────────────────────────────────────────────────

export function extraerFiltros(texto: string): Filtros {
  const t = normalizar(texto);
  const categoria = RE_MAMPARA.test(t) ? "mamparas" : RE_OTRA.test(t) ? "otra" : null;
  // Sin las frases de vidrio («cristal blanco») para no confundirlas con el color del perfil.
  const paraColor = t.replace(RE_VIDRIO_BLANCO, " ").replace(/\bgris humo\b/g, " ");
  const colores = COLORES.filter(([, re]) => re.test(paraColor)).map(([c]) => c);
  const perfileria: Perfileria | null = RE_PERFIL_MINIMA.test(t) ? "minima" : RE_PERFIL_COMPLETA.test(t) ? "completa" : null;
  let apertura = APERTURAS.find(([, re]) => re.test(t))?.[0] ?? null;
  let configuracion = CONFIGURACIONES.find(([, re]) => re.test(t))?.[0] ?? null;
  if (apertura === "fija" && !configuracion) configuracion = "fijo";
  // «una corredera con un fijo» no es una mampara fija.
  if (apertura === "fija" && /\bcorreder|\babatib|\bpleg/.test(t)) apertura = APERTURAS.find(([a, re]) => a !== "fija" && re.test(t))?.[0] ?? apertura;
  const ubicacion: Ubicacion | null = /\bba[nñ]era|\bbanera\b/.test(t) ? "banera" : /\bplato de ducha\b|\bducha\b/.test(t) ? "ducha" : null;
  const vidrio = VIDRIOS.find(([, re]) => re.test(t))?.[0] ?? null;
  const { anchos, alto } = extraerMedidas(texto);
  const sinGuia = RE_SIN_GUIA.test(t);
  return { categoria, colores, perfileria, apertura, configuracion, ubicacion, vidrio, anchos, alto, sinGuia };
}

/** ¿Pide algo concreto (aunque no diga «mampara»)? */
export function tieneDetalles(f: Filtros): boolean {
  return Boolean(f.colores.length || f.perfileria || f.apertura || f.configuracion || f.vidrio || f.anchos.length || f.alto || f.sinGuia || f.ubicacion === "banera");
}

type MensajeLike = { role: "user" | "assistant"; content: string };

/**
 * Lo que pide el cliente juntando la pregunta con todo lo que ha dicho antes sobre mamparas: lo último manda («¿y en blanco?» cambia
 * el color y conserva lo demás). Devuelve null si no toca enseñar fotos.
 */
export function hayQueEnsenar(mensajes: MensajeLike[]): Filtros | null {
  const delCliente = mensajes.filter((m) => m.role === "user").map((m) => m.content);
  const ultima = delCliente.at(-1);
  if (!ultima) return null;
  const t = normalizar(ultima);
  if (RE_NO_FOTOS.test(t)) return null;
  const actual = extraerFiltros(ultima);
  if (actual.categoria === "otra") return null;
  // Toda la conversación de mamparas hacia atrás (el color de hace cinco mensajes sigue valiendo), hasta que el
  // cliente habló de otra cosa (espejos, ventanas…): lo de antes de eso ya no cuenta.
  const anteriores: Filtros[] = [];
  for (const m of delCliente.slice(0, -1).reverse()) {
    const p = extraerFiltros(m);
    if (p.categoria === "otra") break;
    anteriores.unshift(p);
  }
  const hilo = actual.categoria === "mamparas" || anteriores.some((f) => f.categoria === "mamparas");
  if (!hilo) return null;
  // Si la pregunta no dice «mampara» pero una anterior habló de otra cosa después, no es el hilo de mamparas.
  if (actual.categoria !== "mamparas") {
    const ultimaCategoria = [...anteriores].reverse().find((f) => f.categoria)?.categoria;
    if (ultimaCategoria !== "mamparas") return null;
  }
  const pide = RE_PIDE_VER.test(t) || (RE_QUIERE.test(t) && !RE_QUIERE_INFO.test(t)) || tieneDetalles(actual);
  if (!pide) return null;
  // Mezcla: de más antiguo a más reciente; lo de ahora pisa cada dimensión.
  const f: Filtros = { categoria: "mamparas", colores: [], perfileria: null, apertura: null, configuracion: null, ubicacion: null, vidrio: null, anchos: [], alto: null, sinGuia: false };
  for (const p of [...anteriores, actual]) {
    if (p.colores.length) f.colores = p.colores;
    if (p.perfileria) f.perfileria = p.perfileria;
    if (p.apertura) f.apertura = p.apertura;
    if (p.configuracion) f.configuracion = p.configuracion;
    if (p.ubicacion) f.ubicacion = p.ubicacion;
    if (p.vidrio) f.vidrio = p.vidrio;
    if (p.anchos.length) f.anchos = p.anchos;
    if (p.alto) f.alto = p.alto;
    if (p.sinGuia) f.sinGuia = true;
  }
  return f;
}

// ─── Puntuación ─────────────────────────────────────────────────────────────

export type Dimension = "apertura" | "configuracion" | "ubicacion" | "perfileria" | "guia" | "color" | "vidrio" | "medidas";
type Encaje = "exacto" | "parcial" | "no" | "neutro";
const PESO: Record<Dimension, number> = { apertura: 4, configuracion: 3, ubicacion: 3, perfileria: 3, guia: 2, color: 3, vidrio: 2, medidas: 3 };
/** Orden en que se afloja lo pedido si ninguna foto lo cumple todo. */
export const AFLOJAR: Dimension[] = ["vidrio", "medidas", "color", "guia", "perfileria", "configuracion", "ubicacion", "apertura"];

/** Las dimensiones que el cliente ha pedido de verdad (las otras no cuentan como «aflojadas»). */
export function pedidas(f: Filtros): Dimension[] {
  const d: Dimension[] = [];
  if (f.apertura) d.push("apertura");
  if (f.configuracion) d.push("configuracion");
  if (f.ubicacion) d.push("ubicacion");
  if (f.perfileria) d.push("perfileria");
  if (f.sinGuia) d.push("guia");
  if (f.colores.length) d.push("color");
  if (f.vidrio) d.push("vidrio");
  if (f.anchos.length || f.alto) d.push("medidas");
  return d;
}
const MARGEN = 0.02;
const plataLike = (c: Color) => c === "plata" || c === "cromo";

function encajeColor(f: Filtros, foto: FotoConocimiento): Encaje {
  if (!f.colores.length) return "neutro";
  if (!foto.color && !(foto.acabados ?? []).length) return "neutro";
  if (foto.color && f.colores.some((c) => c === foto.color || (plataLike(c) && plataLike(foto.color!)))) return "exacto";
  if ((foto.acabados ?? []).some((a) => f.colores.some((c) => c === a || (plataLike(c) && plataLike(a))))) return "parcial";
  return "no";
}

function dentro(v: number, min: number, max: number) {
  return v >= min * (1 - MARGEN) && v <= max * (1 + MARGEN);
}

/** ¿Caben las medidas pedidas? exacto = caben seguro; parcial = probablemente; no = no caben. */
export function encajeMedidas(anchos: number[], alto: number | null, foto: Pick<FotoConocimiento, "medidas" | "alto_max_mm" | "alto_mm">): Encaje {
  let r: Encaje = "neutro";
  const m = foto.medidas;
  if (anchos.length && m) {
    if (m.tipo === "frontal") {
      if (anchos.length === 1) r = dentro(anchos[0], m.min, m.max) ? "exacto" : "no";
      // «120x80»: frontal sobre el lado largo (o sobre cualquiera de los dos).
      else r = dentro(Math.max(...anchos), m.min, m.max) ? "parcial" : anchos.some((a) => dentro(a, m.min, m.max)) ? "parcial" : "no";
    } else if (m.tipo === "angular") {
      r = anchos.every((a) => dentro(a, m.lado_min, m.lado_max)) ? "exacto" : "no";
    } else {
      if (anchos.length === 2) r = dentro(anchos[0] + anchos[1], m.min, m.max) ? "exacto" : "no";
      else r = anchos[0] <= m.max * (1 + MARGEN) ? "parcial" : "no";
    }
  }
  const altoMax = foto.alto_max_mm ?? foto.alto_mm ?? null;
  if (alto && altoMax) {
    if (alto > altoMax * (1 + MARGEN)) return "no";
    if (r === "neutro") r = "exacto";
  }
  return r;
}

export function encajes(f: Filtros, foto: FotoConocimiento): Record<Dimension, Encaje> {
  const apertura: Encaje = !f.apertura || !foto.apertura ? "neutro"
    : f.apertura === foto.apertura || (f.apertura === "fija" && foto.configuracion === "fijo") ? "exacto"
    : f.apertura === "abatible" && foto.apertura === "pivotante" ? "parcial" : "no";
  const configuracion: Encaje = !f.configuracion || !foto.configuracion ? "neutro"
    : f.configuracion === foto.configuracion ? "exacto"
    : f.configuracion === "frontal" && foto.configuracion === "fijo" ? "parcial"
    : f.configuracion === "fijo" && foto.apertura === "fija" ? "exacto" : "no";
  const ubicacion: Encaje = !f.ubicacion || !foto.ubicacion ? "neutro" : f.ubicacion === foto.ubicacion ? "exacto" : "no";
  const perfileria: Encaje = !f.perfileria || !foto.perfileria ? "neutro"
    : f.perfileria === foto.perfileria ? "exacto" : foto.perfileria === "reducida" ? "parcial" : "no";
  const vidrio: Encaje = !f.vidrio ? "neutro"
    : foto.vidrio === f.vidrio || (f.vidrio === "acido" && foto.vidrio === "satinado") ? "exacto"
    : (foto.vidrios ?? []).includes(f.vidrio) ? "parcial"
    : foto.vidrio || (foto.vidrios ?? []).length ? "no" : "neutro";
  const guia: Encaje = !f.sinGuia || foto.guia_inferior === null || foto.guia_inferior === undefined ? "neutro" : foto.guia_inferior ? "no" : "exacto";
  return { apertura, configuracion, ubicacion, perfileria, guia, color: encajeColor(f, foto), vidrio, medidas: encajeMedidas(f.anchos, f.alto, foto) };
}

export function puntuar(f: Filtros, foto: FotoConocimiento, ignorar: Dimension[] = []): number {
  const e = encajes(f, foto);
  let s = 0;
  for (const d of Object.keys(PESO) as Dimension[]) {
    if (ignorar.includes(d)) continue;
    if (e[d] === "exacto") s += PESO[d];
    // Una foto de otro color (aunque el modelo se haga en el pedido) se ve distinta: va detrás de las del color.
    else if (e[d] === "parcial") s += d === "color" ? -1.5 : PESO[d] * 0.4;
    else if (e[d] === "no") s -= PESO[d] * 2;
  }
  // Sin pedir bañera, las de bañera van detrás (casi siempre es para el plato de ducha).
  if (!f.ubicacion && foto.ubicacion === "banera") s -= 2;
  // Sin pedir vidrio, mejor una foto con vidrio transparente (se ve la mampara tal cual).
  if (!f.vidrio && foto.vidrio && foto.vidrio !== "transparente") s -= 0.5;
  return s;
}

export interface Eleccion {
  fotos: FotoConocimiento[];
  filtros: Filtros;
  /** Lo que se ha tenido que aflojar porque ninguna foto lo cumplía. */
  aflojado: Dimension[];
  /** Por foto: lo que solo cumple a medias (p. ej. foto en plata pero se hace en negro). */
  aMedias: Record<string, Dimension[]>;
}

/**
 * Elige hasta `max` fotos para lo que pide el cliente: primero las que lo cumplen todo; si no hay, afloja una a una
 * las dimensiones de AFLOJAR. Una por modelo, variando la serie, y detrás las que ya ha visto.
 */
export function elegirFotos(
  mensajes: MensajeLike[], candidatas: FotoConocimiento[], opciones: { vistas?: string[]; max?: number } = {},
): Eleccion | null {
  const filtros = hayQueEnsenar(mensajes);
  if (!filtros) return null;
  const max = Math.max(1, Math.min(MAX_FOTOS, opciones.max ?? MAX_FOTOS));
  const vistas = new Set(opciones.vistas ?? []);
  const deCategoria = candidatas.filter((c) => normalizar(c.categoria) === "mamparas");
  if (!deCategoria.length) return { fotos: [], filtros, aflojado: [], aMedias: {} };

  const cumple = (foto: FotoConocimiento, ignorar: Dimension[]) => {
    const e = encajes(filtros, foto);
    return (Object.keys(e) as Dimension[]).every((d) => ignorar.includes(d) || e[d] !== "no");
  };
  let aflojado: Dimension[] = [];
  let validas = deCategoria.filter((c) => cumple(c, []));
  const pedido = pedidas(filtros);
  for (const d of AFLOJAR) {
    if (validas.length) break;
    if (!pedido.includes(d)) continue;
    aflojado = [...aflojado, d];
    validas = deCategoria.filter((c) => cumple(c, aflojado));
  }
  if (!validas.length) return { fotos: [], filtros, aflojado, aMedias: {} };

  // Las que solo cumplen el color «a medias» (el modelo se hace en ese color pero la foto es de otro) van después de
  // las que lo cumplen de verdad, salvo que no haya ninguna.
  // Si ha pedido un color, las fotos de ese color van siempre delante, aunque ya las haya visto: mejor repetir una
  // dorada que enseñarle negras de un modelo que «también se hace en dorado».
  const colorFijo = filtros.colores.length > 0 && !aflojado.includes("color");
  const puntos = new Map(validas.map((v) => [
    v.id,
    puntuar(filtros, v, aflojado) - (vistas.has(v.id) ? 20 : 0) + (colorFijo && encajeColor(filtros, v) === "exacto" ? 100 : 0),
  ]));
  const elegidas: FotoConocimiento[] = [];
  const grupos = new Set<string>();
  const series = new Map<string, number>();
  const aperturas = new Map<string, number>();
  const restantes = [...validas];
  while (elegidas.length < max && restantes.length) {
    let mejor = -1;
    let mejorPuntos = -Infinity;
    restantes.forEach((r, i) => {
      if (grupos.has(r.grupo)) return;
      const variedad = (series.get(r.serie ?? r.grupo) ?? 0) * 1 + (aperturas.get(r.apertura ?? "") ?? 0) * 0.3;
      const p = (puntos.get(r.id) ?? 0) - variedad - (r.orden ?? 0) / 10_000;
      if (p > mejorPuntos) { mejorPuntos = p; mejor = i; }
    });
    if (mejor < 0) break;
    const [r] = restantes.splice(mejor, 1);
    // No rellena con fotos mucho peores que la primera (si la mejor encaja bien, las flojas sobran).
    if (elegidas.length && mejorPuntos < (puntos.get(elegidas[0].id) ?? 0) - 6) break;
    elegidas.push(r);
    grupos.add(r.grupo);
    series.set(r.serie ?? r.grupo, (series.get(r.serie ?? r.grupo) ?? 0) + 1);
    aperturas.set(r.apertura ?? "", (aperturas.get(r.apertura ?? "") ?? 0) + 1);
  }
  const aMedias: Record<string, Dimension[]> = {};
  for (const foto of elegidas) {
    const e = encajes(filtros, foto);
    const m = (Object.keys(e) as Dimension[]).filter((d) => e[d] === "parcial" || (aflojado.includes(d) && e[d] === "no"));
    if (m.length) aMedias[foto.id] = m;
  }
  return { fotos: elegidas, filtros, aflojado, aMedias };
}

// ─── Lo que se le cuenta a la IA ────────────────────────────────────────────

const NOMBRE_COLOR: Record<Color, string> = { negro: "negro", blanco: "blanco", plata: "plata brillo", cromo: "cromado", oro: "dorado", terracota: "terracota" };
const NOMBRE_VIDRIO: Record<Vidrio, string> = {
  transparente: "transparente", satinado: "satinado (translúcido)", wavy: "ondulado (wavy)", acrilico: "acrílico", acido: "al ácido", gris: "gris humo", imagik: "decorado impreso",
};
const NOMBRE_APERTURA: Record<Apertura, string> = { corredera: "corredera", abatible: "abatible", fija: "fija (ducha abierta)", pivotante: "pivotante", plegable: "plegable" };
const NOMBRE_CONFIG: Record<Configuracion, string> = { frontal: "frontal", angular: "angular (de esquina)", curva: "curva", fijo: "panel fijo" };
const NOMBRE_PERFIL: Record<Perfileria, string> = {
  minima: "perfilería mínima", reducida: "perfilería reducida, sin guía abajo", completa: "perfil completo (enmarcada)",
};
const NOMBRE_DIM: Record<Dimension, string> = {
  apertura: "el tipo de apertura", configuracion: "la forma", ubicacion: "ducha o bañera", perfileria: "la perfilería", guia: "lo de sin guía abajo", color: "el color", vidrio: "el vidrio", medidas: "las medidas",
};
const cm = (mm: number) => `${Math.round(mm / 10)} cm`;

export function textoMedidas(foto: Pick<FotoConocimiento, "medidas" | "alto_mm" | "alto_max_mm" | "a_medida">): string {
  const m = foto.medidas;
  const partes: string[] = [];
  if (m?.tipo === "frontal") partes.push(`de ${cm(m.min)} a ${cm(m.max)} de ancho`);
  else if (m?.tipo === "angular") partes.push(`cada lado de ${cm(m.lado_min)} a ${cm(m.lado_max)}`);
  else if (m?.tipo === "angular_suma") partes.push(`de ${cm(m.min)} a ${cm(m.max)} sumando los dos lados`);
  if (foto.alto_mm) partes.push(`${cm(foto.alto_mm)} de alto${foto.alto_max_mm && foto.alto_max_mm > foto.alto_mm ? ` (hasta ${cm(foto.alto_max_mm)})` : ""}`);
  if (!partes.length) return "";
  return `${foto.a_medida ? "A medida, " : "Medidas: "}${partes.join(", ")}.`;
}

/** Descripción neutra (sin marca, modelo ni precio): texto alternativo de la foto y lo que lee la IA. */
export function describirFoto(foto: FotoConocimiento): string {
  if (foto.origen === "book" && !foto.apertura && !foto.color) return foto.titulo || "Mampara instalada por la cristalería";
  const tipo = [
    foto.ubicacion === "banera" ? "Mampara de bañera" : "Mampara de ducha",
    foto.configuracion && foto.configuracion !== "fijo" ? NOMBRE_CONFIG[foto.configuracion] : "",
    foto.apertura ? NOMBRE_APERTURA[foto.apertura] : "",
  ].filter(Boolean).join(" ");
  const det = [
    foto.color ? `perfil ${NOMBRE_COLOR[foto.color]}` : "",
    foto.perfileria ? NOMBRE_PERFIL[foto.perfileria] : "",
    foto.vidrio ? `vidrio ${NOMBRE_VIDRIO[foto.vidrio]}` : "",
  ].filter(Boolean).join(", ");
  return det ? `${tipo}, ${det}` : tipo;
}

/** Ficha de la foto para la IA: tipo, hojas, acabados, vidrios y medidas. */
export function fichaFoto(foto: FotoConocimiento, aMedias: Dimension[] = []): string {
  const lineas = [describirFoto(foto) + (foto.hojas ? ` (${foto.hojas})` : "") + "."];
  const acabados = (foto.acabados ?? []).map((a) => NOMBRE_COLOR[a]);
  if (acabados.length) lineas.push(`Acabados del perfil: ${acabados.join(", ")}.`);
  const vidrios = (foto.vidrios ?? []).map((v) => NOMBRE_VIDRIO[v]);
  if (vidrios.length) lineas.push(`Vidrios: ${vidrios.join(", ")}${foto.grosor_mm ? ` (${foto.grosor_mm} mm)` : ""}.`);
  if (foto.guia_inferior === false && foto.apertura === "corredera") lineas.push("Sin guía en el suelo: más fácil de limpiar.");
  const med = textoMedidas(foto);
  if (med) lineas.push(med);
  if (foto.extra) lineas.push(foto.extra);
  if (aMedias.length) lineas.push(`Ojo: cumple a medias ${aMedias.map((d) => NOMBRE_DIM[d]).join(" y ")}${aMedias.includes("color") ? " (la foto es de otro color, pero el modelo se hace en el que pide si está en sus acabados)" : ""}.`);
  return lineas.join(" ");
}

/** Bloque del mensaje de sistema con las fotos que verá el cliente (o null si no hay). */
export function bloqueFotos(e: Eleccion | null, fuente: FuenteFotos): string | null {
  if (!e || !e.fotos.length) return null;
  const n = e.fotos.length;
  const lista = e.fotos.map((f, i) => `${i + 1}. ${fichaFoto(f, e.aMedias[f.id])}`).join("\n");
  const aflojado = e.aflojado;
  return [
    `## FOTOS QUE VERÁ EL CLIENTE`,
    `Debajo de tu respuesta, el chat le enseña ${n === 1 ? "esta foto" : `estas ${n} fotos`}${fuente === "catalogos" ? " (solo la imagen, sin textos)" : " de trabajos de la cristalería"}. No las describas una a una ni pongas enlaces: preséntalas en una frase («te enseño algunas opciones…») y explica en 1 o 2 frases qué tienen en común o en qué se diferencian (apertura, perfilería, color). Si da medidas, di si encajan con los rangos de abajo. No digas marcas, nombres de modelo, referencias ni precios: todo es a medida y el precio se confirma tras la visita técnica gratuita en Crevillente (o la calculadora de /presupuesto para hacerse una idea).`,
    aflojado.length
      ? `No hay fotos que cumplan todo lo que pide: no encajan ${aflojado.map((d) => NOMBRE_DIM[d]).join(", ")}. Díselo con naturalidad y preséntalas como lo más parecido.`
      : "",
    lista,
  ].filter(Boolean).join("\n");
}

// ─── De la base a FotoConocimiento ──────────────────────────────────────────

const esObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const lista = <T extends string>(v: unknown, validos: readonly T[]): T[] => (Array.isArray(v) ? v.filter((x): x is T => validos.includes(x as T)) : []);
const uno = <T extends string>(v: unknown, validos: readonly T[]): T | null => (validos.includes(v as T) ? (v as T) : null);
const COLORES_V = ["negro", "blanco", "plata", "cromo", "oro", "terracota"] as const;
const VIDRIOS_V = ["transparente", "satinado", "wavy", "acrilico", "acido", "gris", "imagik"] as const;
const APERTURAS_V = ["corredera", "abatible", "fija", "pivotante", "plegable"] as const;
const CONFIG_V = ["frontal", "angular", "curva", "fijo"] as const;
const PERFIL_V = ["minima", "reducida", "completa"] as const;

function leerMedidas(v: unknown): Medidas | null {
  if (!esObj(v)) return null;
  if (v.tipo === "frontal" && num(v.min) && num(v.max)) return { tipo: "frontal", min: v.min as number, max: v.max as number };
  if (v.tipo === "angular" && num(v.lado_min) && num(v.lado_max)) return { tipo: "angular", lado_min: v.lado_min as number, lado_max: v.lado_max as number };
  if (v.tipo === "angular_suma" && num(v.min) && num(v.max)) return { tipo: "angular_suma", min: v.min as number, max: v.max as number };
  return null;
}

/** Fila de chat_fotos_conocimiento → foto del chat. */
export function fotoDeCatalogo(fila: Record<string, unknown>): FotoConocimiento | null {
  const id = str(fila.id);
  const url = str(fila.imagen);
  if (!id || !url) return null;
  const a = esObj(fila.atributos) ? fila.atributos : {};
  return {
    id, origen: "catalogo", url, titulo: null,
    categoria: str(fila.categoria) ?? "mamparas",
    grupo: str(a.modelo_id) ?? str(fila.modelo) ?? id,
    proveedor: str(fila.proveedor), modelo: str(fila.modelo), coleccion: str(a.coleccion),
    serie: str(a.serie),
    orden: num(fila.orden) ?? 0,
    ancho: num(fila.ancho), alto: num(fila.alto),
    color: uno(a.color, COLORES_V), acabados: lista(a.acabados, COLORES_V),
    vidrio: uno(a.vidrio, VIDRIOS_V), vidrios: lista(a.vidrios, VIDRIOS_V),
    apertura: uno(a.apertura, APERTURAS_V), configuracion: uno(a.configuracion, CONFIG_V),
    ubicacion: a.ubicacion === "banera" ? "banera" : a.ubicacion === "ducha" ? "ducha" : null,
    perfileria: uno(a.perfileria, PERFIL_V),
    guia_inferior: typeof a.guia_inferior === "boolean" ? a.guia_inferior : null,
    hojas: str(a.hojas), grosor_mm: str(a.grosor_mm),
    medidas: leerMedidas(a.medidas), alto_mm: num(a.alto_mm), alto_max_mm: num(a.alto_max_mm),
    a_medida: typeof a.a_medida === "boolean" ? a.a_medida : null,
    extra: str(a.extra),
    palabras: Array.isArray(fila.palabras_clave) ? (fila.palabras_clave as unknown[]).filter((x): x is string => typeof x === "string") : [],
  };
}

/**
 * Foto de un book de la web → foto del chat. Sus atributos salen de su título y descripción (y los del book) con las
 * mismas reglas que la pregunta del cliente: «Mampara corredera negra» puntúa como corredera y negra.
 */
export function fotoDeBook(
  foto: { id: string; url: string; titulo?: string | null; alt?: string | null; orden?: number | null; ancho?: number | null; alto?: number | null },
  book: { id: string; titulo?: string | null; descripcion?: string | null; servicio?: string | null },
): FotoConocimiento {
  const texto = [foto.titulo, foto.alt, book.titulo, book.descripcion].filter(Boolean).join(". ");
  const f = extraerFiltros(texto);
  return {
    id: `book-${foto.id}`, origen: "book", url: foto.url,
    titulo: (foto.titulo ?? "").trim() || (book.titulo ?? "").trim() || null,
    categoria: book.servicio === "mamparas" || f.categoria === "mamparas" ? "mamparas" : book.servicio ?? "otros",
    grupo: `book-${foto.id}`, serie: book.id, orden: foto.orden ?? 0,
    ancho: foto.ancho ?? null, alto: foto.alto ?? null,
    color: f.colores[0] ?? null, acabados: f.colores,
    vidrio: f.vidrio, vidrios: f.vidrio ? [f.vidrio] : [],
    apertura: f.apertura, configuracion: f.configuracion,
    ubicacion: f.ubicacion, perfileria: f.perfileria,
    medidas: null, alto_mm: null, alto_max_mm: null, a_medida: true,
    palabras: [],
  };
}

/**
 * Producto de una foto, para que la web lleve al cliente al presupuesto con él ya cargado. Son los datos tal cual
 * (la web los traduce a los campos de su calculadora): referencia, atributos del modelo y las medidas que el cliente
 * ha dicho en el chat. Sin precios: el precio lo calcula la web con las tarifas del panel. No se enseña en el chat.
 */
export interface ProductoWeb {
  categoria: string;
  referencia: string;
  proveedor?: string;
  modelo?: string;
  coleccion?: string;
  color?: Color;
  vidrio?: Vidrio;
  apertura?: Apertura;
  configuracion?: Configuracion;
  ubicacion?: Ubicacion;
  perfileria?: Perfileria;
  guia_inferior?: boolean;
  grosor_mm?: string;
  alto_mm?: number;
  medidas?: Medidas;
  /** Lo que el cliente ha dicho en el chat (mm). */
  pedido?: { anchos_mm: number[]; alto_mm?: number };
}

export function productoParaWeb(foto: FotoConocimiento, filtros?: Pick<Filtros, "anchos" | "alto"> | null): ProductoWeb | null {
  const referencia = foto.origen === "catalogo"
    ? [foto.proveedor, foto.modelo].filter(Boolean).join(" · ")
    : (foto.titulo ?? "").trim();
  if (!referencia || !foto.categoria) return null;
  const p: ProductoWeb = { categoria: foto.categoria, referencia };
  const poner = <K extends keyof ProductoWeb>(k: K, v: ProductoWeb[K] | null | undefined) => {
    if (v !== null && v !== undefined && v !== "") p[k] = v;
  };
  if (foto.origen === "catalogo") {
    poner("proveedor", foto.proveedor ?? undefined);
    poner("modelo", foto.modelo ?? undefined);
    poner("coleccion", foto.coleccion ?? undefined);
  }
  poner("color", foto.color); poner("vidrio", foto.vidrio); poner("apertura", foto.apertura);
  poner("configuracion", foto.configuracion); poner("ubicacion", foto.ubicacion); poner("perfileria", foto.perfileria);
  poner("guia_inferior", foto.guia_inferior); poner("grosor_mm", foto.grosor_mm); poner("alto_mm", foto.alto_mm);
  poner("medidas", foto.medidas);
  if (filtros && (filtros.anchos.length || filtros.alto)) {
    p.pedido = { anchos_mm: filtros.anchos.slice(0, 2) };
    if (filtros.alto) p.pedido.alto_mm = filtros.alto;
  }
  return p;
}

/** Lo que recibe la web por cada foto: la URL y el texto alternativo; el título solo en los books; y su producto. */
export function fotoParaWeb(foto: FotoConocimiento, filtros?: Pick<Filtros, "anchos" | "alto"> | null) {
  const salida: { url: string; alt: string; titulo?: string; ancho?: number; alto?: number; producto?: ProductoWeb } = {
    url: foto.url, alt: describirFoto(foto),
  };
  if (foto.origen === "book" && foto.titulo) salida.titulo = foto.titulo;
  if (foto.ancho && foto.alto) { salida.ancho = foto.ancho; salida.alto = foto.alto; }
  const producto = productoParaWeb(foto, filtros);
  if (producto) salida.producto = producto;
  return salida;
}
