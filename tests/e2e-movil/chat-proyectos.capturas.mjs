// Capturas del chat de Proyectos (Proyectos › Chat) con el Supabase falso de esta carpeta: nada sale a Supabase ni a
// Internet. La función «proyectos-chat» se simula aquí: contesta con una tabla, transcribe el «dictado» (el micrófono
// es el falso de Chromium) y «lee» las fotos. Datos inventados.
//
//   VITE_SUPABASE_URL=https://e2e-falso.supabase.co VITE_SUPABASE_ANON_KEY=anon-falsa npx vite build
//   npx vite preview --port 4173 --strictPort --host 127.0.0.1 &
//   node tests/e2e-movil/chat-proyectos.capturas.mjs [carpeta-de-capturas]
//
// Saca escritorio (1440×900), tablet (768×1024) y móvil (375×812 y 320×640): la bienvenida, una respuesta con tabla,
// un archivo adjunto, el dictado grabando, el historial y la pantalla completa. Avisa si algo se desborda en
// horizontal o si un botón táctil mide menos de 44 px. No entra en `npm test`.
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { instalarSupabaseFalso, USER_ID } from "./supabase-falso.mjs";
import { tablas, rpcSinteticas, funcionesSinteticas } from "./datos-sinteticos.mjs";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173";
const URL_SUPABASE = process.env.E2E_SUPABASE_URL ?? "https://e2e-falso.supabase.co";
const SALIDA = process.argv[2] ?? "capturas-chat";
const ahora = Date.now();
const hace = (horas) => new Date(ahora - horas * 3_600_000).toISOString();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const RESPUESTA_TABLA = [
  "En 2026 llevamos **18.432,60 €** (base imponible) en Hierros SIM, en 23 facturas. Mes a mes:",
  "",
  "| Mes | Facturas | Base imponible | Total con IVA |",
  "|---|---:|---:|---:|",
  "| Enero | 2 | 1.240,00 € | 1.500,40 € |",
  "| Febrero | 1 | 612,35 € | 740,94 € |",
  "| Marzo | 3 | 2.105,80 € | 2.548,02 € |",
  "| Abril | 2 | 1.480,10 € | 1.790,92 € |",
  "| Mayo | 3 | 2.960,00 € | 3.581,60 € |",
  "| Junio | 2 | 1.130,45 € | 1.367,84 € |",
  "| Septiembre | 4 | 3.870,20 € | 4.682,94 € |",
  "| Octubre | 3 | 2.790,70 € | 3.376,75 € |",
  "| Noviembre | 3 | 2.243,00 € | 2.714,03 € |",
  "| **Total** | **23** | **18.432,60 €** | **22.303,44 €** |",
  "",
  "- El mes más fuerte fue **septiembre** (4 facturas, 3.870,20 €).",
  "- En julio y agosto no hay facturas de este proveedor.",
  "",
  "¿Quieres que lo compare con 2025?",
].join("\n");

const RESPUESTA_ARCHIVO = [
  "He leído **presupuesto-vidrios-sim.pdf** (2 páginas, 6 líneas). Comparado con lo que hemos pagado este año:",
  "",
  "| Producto | En el archivo | Lo que pagamos | Diferencia |",
  "|---|---:|---:|---:|",
  "| Laminado 4+4 incoloro | 31,50 €/m² | 28,90 €/m² | +9,0 % |",
  "| Laminado 5+5 mate | 44,00 €/m² | 44,60 €/m² | −1,3 % |",
  "| Templado 10 mm | 62,00 €/m² | 58,75 €/m² | +5,5 % |",
  "| Canto pulido | 3,20 €/ml | 3,20 €/ml | igual |",
  "",
  "**Resumen:** el presupuesto sale un **4,8 % más caro** que nuestros precios medios. Lo que más sube es el laminado 4+4.",
].join("\n");

const conversaciones = () => [
  { id: uuid(901), user_id: USER_ID, titulo: "¿Cuánto llevamos gastado en Hierros SIM este año, mes a mes?", actualizado_en: hace(1), mensajes: [] },
  { id: uuid(902), user_id: USER_ID, titulo: "Manillas oscilobatientes con llave", actualizado_en: hace(5), mensajes: [] },
  { id: uuid(903), user_id: USER_ID, titulo: "Presupuesto de vidrios comparado con las facturas", actualizado_en: hace(26), mensajes: [] },
  { id: uuid(904), user_id: USER_ID, titulo: "Facturas de más de 3.000 € sin verificar", actualizado_en: hace(70), mensajes: [] },
  { id: uuid(905), user_id: USER_ID, titulo: "Precio del templado de 10 mm", actualizado_en: hace(200), mensajes: [] },
  { id: uuid(906), user_id: USER_ID, titulo: "Resumen del proyecto de la galería", actualizado_en: hace(900), mensajes: [] },
  { id: uuid(907), user_id: USER_ID, titulo: "Mamparas de ducha: perfiles en negro", actualizado_en: hace(1300), mensajes: [] },
];

function datos() {
  const t = tablas();
  for (const [i, s] of ["proyectos", "facturas"].entries()) t.user_permissions.push({ id: uuid(390 + i), user_id: USER_ID, section_key: s, can_view: true, can_edit: true });
  return { ...t, proyectos_config: [], proyectos: [], clientes: [], proyecto_lineas: [], chat_conversaciones: conversaciones() };
}

const funciones = {
  ...funcionesSinteticas,
  "proyectos-chat": async (req) => {
    let cuerpo = {};
    try { cuerpo = JSON.parse(req.postData() || "{}"); } catch { /* sin cuerpo */ }
    if (cuerpo.accion === "transcribir") return { texto: "¿A cuánto hemos pagado el laminado cuatro más cuatro este año?", modelo: "sim" };
    if (cuerpo.accion === "leer_imagen") return { texto: "PRESUPUESTO SIM 2026-014\nLaminado 4+4 incoloro | 12 m² | 31,50 € | 378,00 €", cortado: false, modelo: "sim" };
    await new Promise((ok) => setTimeout(ok, 700));
    const conArchivo = (cuerpo.mensajes ?? []).some((m) => m.adjuntos?.length);
    return { respuesta: conArchivo ? RESPUESTA_ARCHIVO : RESPUESTA_TABLA, fuentes: [] };
  },
};

/** Un PDF mínimo con texto (dos páginas), hecho a mano: es lo que «sube» la prueba. */
function pdfDePrueba() {
  const paginas = [
    ["PRESUPUESTO SIM 2026-014", "Vidrios Simulados S.L. - Tarifa para Cristaleria BV", "Laminado 4+4 incoloro   12 m2   31,50   378,00", "Laminado 5+5 mate   6 m2   44,00   264,00"],
    ["Templado 10 mm   8 m2   62,00   496,00", "Canto pulido   40 ml   3,20   128,00", "Base imponible 1.266,00   IVA 21 %   Total 1.531,86"],
  ];
  const objetos = [];
  const anadir = (cuerpo) => objetos.push(cuerpo) && objetos.length;
  const fuente = anadir("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const idPaginas = objetos.length + 1 + paginas.length * 2;
  const hijos = [];
  for (const lineas of paginas) {
    const flujo = `BT /F1 12 Tf 60 760 Td 16 TL ${lineas.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ")} ET`;
    const contenido = anadir(`<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`);
    hijos.push(anadir(`<< /Type /Page /Parent ${idPaginas} 0 R /MediaBox [0 0 595 842] /Contents ${contenido} 0 R /Resources << /Font << /F1 ${fuente} 0 R >> >> >>`));
  }
  anadir(`<< /Type /Pages /Kids [${hijos.map((h) => `${h} 0 R`).join(" ")}] /Count ${hijos.length} >>`);
  const catalogo = anadir(`<< /Type /Catalog /Pages ${idPaginas} 0 R >>`);
  let pdf = "%PDF-1.4\n";
  const posiciones = [];
  objetos.forEach((o, i) => {
    posiciones.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posiciones.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const VISTAS = [
  { nombre: "escritorio-1440", viewport: { width: 1440, height: 900 }, dpr: 2 },
  { nombre: "tablet-768", viewport: { width: 768, height: 1024 }, dpr: 2, movil: true },
  { nombre: "movil-375", viewport: { width: 375, height: 812 }, dpr: 3, movil: true },
  { nombre: "movil-320", viewport: { width: 320, height: 640 }, dpr: 2, movil: true },
];

await mkdir(SALIDA, { recursive: true });
const rutaPdf = path.join(os.tmpdir(), "presupuesto-vidrios-sim.pdf");
await writeFile(rutaPdf, pdfDePrueba());
const navegador = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
let fallos = 0;

for (const v of VISTAS) {
  const context = await navegador.newContext({
    viewport: v.viewport, deviceScaleFactor: v.dpr, isMobile: !!v.movil, hasTouch: !!v.movil, locale: "es-ES", timezoneId: "Europe/Madrid", permissions: ["microphone"],
  });
  const { sinMock } = await instalarSupabaseFalso(context, { urlSupabase: URL_SUPABASE, tablas: datos(), rpc: rpcSinteticas, funciones });
  const page = await context.newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/net::ERR_|Failed to load resource/.test(m.text())) errores.push(m.text()); });
  const foto = (nombre) => page.screenshot({ path: path.join(SALIDA, `${nombre}-${v.nombre}.png`) });
  const revisar = async (paso) => {
    const [ancho, visible] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (ancho > visible) { fallos++; console.log(`✗ ${v.nombre}/${paso}: la página se desborda en horizontal (${ancho} px de ${visible})`); }
    if (v.movil) {
      const pequenos = await page.evaluate(() => [...document.querySelectorAll("[data-chat-proyectos] button, [data-chat-proyectos] a")]
        .filter((b) => b.offsetParent && !b.closest("table"))
        .map((b) => ({ nombre: (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 40), ...(({ width, height }) => ({ ancho: Math.round(width), alto: Math.round(height) }))(b.getBoundingClientRect()) }))
        .filter((b) => b.alto < 36 || b.ancho < 36));
      for (const b of pequenos) console.log(`  · ${v.nombre}/${paso}: botón pequeño «${b.nombre}» ${b.ancho}×${b.alto}`);
    }
  };

  await page.goto(`${BASE}/proyectos?pestana=chat`);
  await page.getByLabel("Pregunta").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(900);
  await foto("1-bienvenida");
  await revisar("bienvenida");

  // Pregunta con tabla.
  await page.getByLabel("Pregunta").fill("¿Cuánto llevamos gastado en Hierros SIM este año, mes a mes?");
  await page.getByRole("button", { name: "Enviar" }).click();
  await page.waitForTimeout(250);
  await foto("2-escribiendo");
  await page.getByRole("table").first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await foto("3-respuesta-tabla");
  await revisar("respuesta");

  // Archivo adjunto.
  await page.getByLabel("Archivo para adjuntar").setInputFiles(rutaPdf);
  await page.getByText(/PDF · 2 páginas/).first().waitFor({ timeout: 20_000 }).catch(() => { fallos++; console.log(`✗ ${v.nombre}: el PDF no se ha leído`); });
  await page.getByLabel("Pregunta").fill("Compáralo con lo que hemos pagado este año");
  await page.waitForTimeout(300);
  await foto("4-archivo-adjunto");
  await revisar("adjunto");
  await page.getByRole("button", { name: "Enviar" }).click();
  await page.getByText("Resumen:").first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await foto("5-respuesta-archivo");
  await revisar("respuesta-archivo");

  // Dictado.
  const micro = page.getByRole("button", { name: "Dictar por voz" });
  if (await micro.count()) {
    await micro.click();
    await page.getByRole("button", { name: "Listo" }).waitFor({ timeout: 10_000 }).catch(() => { fallos++; console.log(`✗ ${v.nombre}: el dictado no ha empezado`); });
    await page.waitForTimeout(1800);
    await foto("6-dictando");
    await revisar("dictando");
    await page.getByRole("button", { name: "Listo" }).click().catch(() => {});
    await page.waitForFunction(() => /laminado cuatro/.test(document.querySelector("textarea[aria-label='Pregunta']")?.value ?? ""), null, { timeout: 15_000 })
      .catch(() => { fallos++; console.log(`✗ ${v.nombre}: el dictado no ha llegado al cuadro de escribir`); });
    await page.waitForTimeout(300);
    await foto("7-dictado-en-el-cuadro");
  } else {
    console.log(`  · ${v.nombre}: sin botón de dictado`);
  }

  // Historial.
  await page.getByRole("button", { name: /^Historial/ }).click();
  await page.getByText("Conversaciones", { exact: true }).waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await foto("8-historial");
  await revisar("historial");
  await page.getByRole("button", { name: "Cerrar el historial" }).click();

  // Pantalla completa: en el móvil ya se ha abierto sola al tocar el cuadro de escribir.
  const ampliar = page.getByRole("button", { name: "Ampliar el chat a toda la pantalla" });
  if (await ampliar.count()) {
    if (v.movil && v.viewport.width < 768) { fallos++; console.log(`✗ ${v.nombre}: en el móvil el chat no se ha puesto a toda la pantalla al usarlo`); }
    await ampliar.click();
  }
  await page.getByRole("button", { name: "Reducir el chat" }).waitFor({ timeout: 5_000 });
  await page.waitForTimeout(400);
  await foto("9-pantalla-completa");
  await revisar("pantalla-completa");
  const cubre = await page.evaluate(() => {
    const r = document.querySelector("[data-chat-proyectos]").getBoundingClientRect();
    return r.left <= 0 && r.top <= 0 && r.right >= window.innerWidth && r.bottom >= window.innerHeight - 1;
  });
  if (!cubre) { fallos++; console.log(`✗ ${v.nombre}: a pantalla completa no cubre toda la ventana`); }
  // El botón «atrás» del navegador la cierra sin salir de la página ni perder la conversación.
  await page.goBack();
  await page.getByRole("button", { name: "Ampliar el chat a toda la pantalla" }).waitFor({ timeout: 5_000 })
    .catch(() => { fallos++; console.log(`✗ ${v.nombre}: «atrás» no ha cerrado la pantalla completa`); });
  if (!/\/proyectos\?pestana=chat/.test(page.url()) || !(await page.getByText("Resumen:").count())) { fallos++; console.log(`✗ ${v.nombre}: «atrás» ha sacado de la página o ha perdido la conversación (${page.url()})`); }
  await page.waitForTimeout(300);
  await foto("10-reducido");

  if (errores.length) { fallos++; console.log(`✗ ${v.nombre}: errores de consola →`, [...new Set(errores)].slice(0, 5).join(" | ")); }
  const sin = [...sinMock].filter((s) => !/realtime/.test(s));
  if (sin.length) console.log(`  · ${v.nombre}: sin mock →`, sin.join(", "));
  await context.close();
}
await navegador.close();
console.log(fallos ? `\n${fallos} fallo(s). Capturas en ${SALIDA}/` : `\nTodo bien. Capturas en ${SALIDA}/`);
process.exit(fallos ? 1 : 0);
