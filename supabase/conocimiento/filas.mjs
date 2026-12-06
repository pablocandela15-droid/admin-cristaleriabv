// Base de conocimiento de fotos del chat de la web: de los JSON de esta carpeta (uno por catálogo) a las filas de
// public.chat_fotos_conocimiento. Lo usan scripts/conocimiento-a-sql.mjs (genera la migración) y las pruebas de
// supabase/functions/web-chat (eligen fotos con los datos reales). Sin precios: solo lo que sirve para elegir foto.

/** Palabras clave de una foto (ayudan a buscar en el panel; la elección usa los atributos). */
function palabrasClave(m, f) {
  const p = new Set(["mampara", m.ubicacion === "banera" ? "bañera" : "ducha", m.apertura, m.configuracion, f.color, f.vidrio, `perfilería ${m.perfileria}`]);
  if (m.perfileria === "minima") ["perfilería mínima", "minimalista", "sin marco", "poco perfil"].forEach((x) => p.add(x));
  if (m.guia_inferior === false) p.add("sin guía inferior");
  if (m.apertura === "fija") ["walk-in", "ducha abierta", "panel fijo"].forEach((x) => p.add(x));
  if (m.configuracion === "angular") ["esquina", "rinconera"].forEach((x) => p.add(x));
  if (m.configuracion === "curva") ["semicircular", "redonda"].forEach((x) => p.add(x));
  if (m.a_medida) p.add("a medida");
  return [...p].filter(Boolean);
}

/** Filas de chat_fotos_conocimiento para un catálogo (el JSON de supabase/conocimiento/<catalogo>.json). */
export function filasCatalogo(cat) {
  const modelos = new Map(cat.modelos.map((m) => [m.id, m]));
  return cat.fotos.map((f, i) => {
    const m = modelos.get(f.modelo);
    if (!m) throw new Error(`La foto ${f.id} apunta a un modelo que no existe: ${f.modelo}`);
    const atributos = {
      modelo_id: m.id, serie: m.nombre.split(" ")[0], coleccion: m.serie, color: f.color, acabados: m.acabados, vidrio: f.vidrio, vidrios: m.vidrios,
      apertura: m.apertura, configuracion: m.configuracion, ubicacion: m.ubicacion, perfileria: m.perfileria,
      guia_inferior: m.guia_inferior, hojas: m.hojas, grosor_mm: m.grosor_mm, medidas: m.medidas ?? null,
      alto_mm: m.alto_mm, alto_max_mm: m.alto_max_mm, a_medida: m.a_medida, ...(m.extra ? { extra: m.extra } : {}),
    };
    return {
      id: f.id,
      catalogo_id: cat.catalogo_id,
      catalogo_titulo: cat.titulo,
      proveedor: cat.proveedor,
      categoria: cat.categoria,
      modelo: m.nombre,
      atributos,
      palabras_clave: palabrasClave(m, f),
      // Por categoría, sin la marca del fabricante (no se le enseña al cliente, ni en la ruta de la foto).
      imagen: `/conocimiento/${cat.categoria}/${f.id}.webp`,
      ancho: f.ancho ?? null,
      alto: f.alto ?? null,
      pagina: f.pagina ?? null,
      orden: i + 1,
    };
  });
}
