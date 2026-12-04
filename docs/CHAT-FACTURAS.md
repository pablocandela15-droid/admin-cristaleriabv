# Chat de facturas: análisis y mejoras (04/12/2026)

Análisis del chat de **Proyectos › Chat** en lo que toca a las facturas de proveedores, con preguntas reales de la
cristalería, dónde fallaba y qué se ha cambiado. Datos de producción en ese momento: **1.235 facturas** (2019–2026),
**9.259 líneas**, **80 proveedores**.

## 1. Cómo funcionaba

La IA tenía una sola herramienta para facturas, `chat_buscar_facturas(texto, proveedor, desde, hasta)`:

- Devolvía **líneas** cuyo nombre contenía **todas** las palabras escritas, tal cual (solo sin acentos ni mayúsculas).
- El proveedor tenía que ser una **subcadena exacta** del nombre fiscal.
- Como mucho **40 filas**, ordenadas por fecha. No había forma de sumar ni de contar.
- No veía las facturas como documento (número, importe, verificada, alertas) ni las facturas sin líneas.
- La fecha de «hoy» era la UTC y las fechas relativas («el trimestre pasado») las calculaba la IA de cabeza.

## 2. Qué preguntaría alguien de la cristalería

| Tipo | Ejemplos |
|---|---|
| Precio de un producto | «¿A cuánto nos cobra F. Sola el laminar 4+4?», «precio del vidrio laminado 4+4», «¿cuánto vale la silicona negra?», «tubo cuadrado 80x3 de Hierros Játiva» |
| Última compra | «¿Cuándo compramos tornillos de broca por última vez?», «¿qué fue lo último que le compramos a Aramar?» |
| Evolución de precios | «¿Ha subido la cámara 6/14?», «precio del gasoil por meses», «¿cuánto pagábamos el templado de 8 hace un año?» |
| Gasto y totales | «¿Cuánto llevamos gastado en Hierros Játiva este año?», «¿a quién le compramos más?», «gasto por meses», «¿cuánto IVA soportado tuvimos el tercer trimestre?», «¿cuánto pagamos a la asesoría?» |
| Contar | «¿Cuántas facturas de Aramar hay de noviembre?», «¿cuántas facturas sin verificar quedan?» |
| Una factura concreta | «búscame la factura 412 de hierros», «la factura más cara de F Sola», «facturas de más de 3.000 €» |
| Revisión | «facturas sin verificar de noviembre», «facturas con alertas del OCR» |
| Gastos generales | «facturas de teléfono», «¿cuánto gastamos de gasolina en 2025?», «¿cuánto nos cuesta la prevención de riesgos?» |
| Proveedores | «¿qué proveedores de herrajes tenemos?», «el de los hierros», «herrajes elx» |
| Patrones | «siliconas N-16 o N-25», «gomas negras del 12 al 16», «FSConfort con argón» |
| Seguimiento | «¿y el año pasado?», «¿y de Aramar?» (la pregunta anterior con un filtro distinto) |

Preguntas reales que ya se habían hecho en el chat: «Pinzas para maparas», «DIME EL PRECIO DEPINZA ARAMAR»,
«dME LA FOTO DE MGQPSK22SAL37M»: erratas, mayúsculas y palabras pegadas son lo normal.

## 3. Dónde fallaba (medido con los datos reales)

| Pregunta | Antes | Por qué |
|---|---|---|
| tornillos | 1 línea de 116 | «tornillos» no es subcadena de «tornillo» |
| gasoil | 1 línea de 477 | en las facturas pone «Diesel» o «Ultim GOA» |
| laminado 4+4 | 73 de 253 | casi todas dicen «laminar» |
| vidrio laminado 4+4 | 1 | «vidrio» no aparece en el nombre de la línea |
| sikicona negra, pinzas para maparas | 0 | erratas |
| tubo cuadrado 80x3 | 0 | en la factura pone «80 X 3» |
| cristal templado de 8 | 77 (casi todo ruido) | «de» y «8» casaban con cualquier cosa (18, 28…) |
| Proveedor «Hierros Jativa SL», «F Sola», «aramr», «herrajes elx», «asesoria» | 0 | subcadena exacta del nombre fiscal |
| ¿Cuánto llevamos gastado…? ¿A quién le compramos más? IVA del trimestre | imposible | 40 filas como mucho y la IA tendría que sumarlas |
| Factura por número, la más cara, más de 3.000 €, sin verificar | imposible | no había búsqueda de facturas enteras |

## 4. Qué se ha cambiado

**Base de datos** (`supabase/migrations/20261204200000_chat_facturas_inteligente.sql`):

- **Búsqueda tolerante de productos**: cada palabra vale si aparece tal cual, sin espacios ni puntos, por un sinónimo
  del oficio o con una errata, plural o cambio de género (distancia de edición). Basta con que encajen 3 de cada 5
  palabras; las de relleno («de», «para», «precio», «factura»…) no cuentan. Si nada encaja del todo, devuelve lo que
  encaja a medias marcado (`coincidencia` «1/2»). Las cifras sueltas no casan dentro de otra cifra.
- **Patrones regex** sobre el nombre de la línea (`patron`).
- **Proveedores aproximados**: sin S.L./S.A., puntos ni acentos, con erratas y con los alias que ya tiene el panel.
  Si uno destaca, solo ese; si empatan («hierros»), todos.
- **Resúmenes en la base** (`chat_resumen_facturas`): totales sin recortes con fila TOTAL, agrupados por proveedor,
  mes, trimestre, año o producto; con producto, cantidades y precio medio, mínimo, máximo y último.
- **Facturas enteras** (`chat_buscar_documentos`): número parcial (da igual guiones o barras), importe, estado (sin
  verificar, con alertas), producto y orden; también las facturas sin líneas.
- **Proveedores** (`chat_buscar_proveedores`): candidatos con CIF, nº de facturas, gasto y fechas.
- **Índices** GIN de trigramas en el nombre de la línea (y su forma compacta), el número de factura y el nombre del
  proveedor, y `(proveedor_id, fecha)` e importe en facturas.

**La IA** (`supabase/functions/proyectos-chat/logica.ts`):

- Herramientas nuevas: `buscar_facturas` (ampliada con patrón, precios, orden y límite), `buscar_documentos`,
  `resumen_facturas` y `buscar_proveedores`.
- Instrucciones: no pedir que escriban exacto, pasar solo las palabras que importan, usar el resumen para cualquier
  total (prohibido sumar listados a mano), reintentar con menos palabras, sinónimos o patrón si no sale nada, reutilizar
  los filtros en las preguntas de seguimiento y decir de dónde sale cada dato.
- Fechas: «hoy» con la hora de España y los rangos ya calculados (esta semana, la pasada, este mes, el pasado, este
  trimestre, el pasado, este año, el pasado, últimos 12 meses).
- Hasta 8 llamadas por pregunta (antes 5) para poder reintentar.

## 5. Antes y después (mismas preguntas, datos reales)

Medido en las herramientas, con las mismas palabras que pasaría la IA.

| # | Pregunta | Antes | Después |
|---|---|---|---|
| 1 | ¿A cuánto nos cobró F. Sola el laminar 4+4 la última vez? | 0 (proveedor) | 77,98 €/m² y 49,12 €/m² (30/11/2026) |
| 2 | Precio del vidrio laminado 4+4 | 1 | 100+ líneas |
| 3 | Pinzas para maparas | 0 | En facturas solo hay una pinza: «Pinza V-V regulable» de Aramar, 38,84 € (marcada como coincidencia parcial; el chat mira además los catálogos) |
| 4 | sikicona negra | 0 | Silicona N-16 negra, 3,73–3,84 € |
| 5 | ¿Cuánto pagamos de gasoil este año? | 1 línea | 107 líneas, 4.229,26 € sin IVA, 2.893 l |
| 6 | tornillos de broca | 0 | 44 líneas |
| 7 | tubo cuadrado 80x3 de Hierros Jativa SL | 0 | Hierros Játiva no lo vende (solo parciales, marcados); sin el proveedor: Aceros y Perfiles Elche, 9,20 €/ml |
| 8 | ¿Ha subido la cámara 6/14? | 100 filas sin agrupar | por año: 49,95 € (2025) → media 45,17 € (2026) |
| 9 | cristal templado de 8 | 77 (ruido) | solo «Float 8 mm templado…» |
| 10 | Gasto en Hierros Játiva este año | 0 | 45 facturas, 96.531,36 € (79.777,95 € base) |
| 11 | ¿A quién le compramos más este año? | imposible | Hierros Játiva 96.531 €, F. Sola 81.331 €… |
| 12 | IVA soportado del 3er trimestre | 100 filas | 63 facturas, IVA 8.559,14 € |
| 13 | ¿Cuánto pagamos a la asesoría? | 0 | 53 facturas, 8.285,48 € |
| 14 | Facturas de «aramr» en noviembre | 0 | 2 facturas, 1.788,25 € |
| 15 | Factura por parte del número | imposible | encontrada |
| 16 | Facturas de más de 3.000 € | imposible | 77, de mayor a menor |
| 17 | Sin verificar de noviembre | imposible | 8 |
| 18 | La factura más cara de F Sola | 0 | 55.374,94 € (30/06/2025) |
| 19 | Facturas de teléfono | 0 | Avatel, Unión de Redes de Fibra… |
| 20 | herrajes elx | 0 | Herrajes Elche (102 facturas) |
| 21 | el de los hierros | — | Hierros Játiva y Hierros Granja |
| 22 | silicona n-(16\|25) (regex) | — | 82 líneas de N-16 y N-25 |
| 23 | fsconfort.*argon (regex) | — | 100+ líneas |
| 24 | Gasolina 2025 por meses | 0 | 9 meses, 401,02 € |
| 25 | Portes de Aramar | 8 | 25 (portes = transporte) |

De 25 preguntas, antes daban una respuesta útil 4; ahora las 25 (en la 3 y la 7 la respuesta correcta es «eso no se
ha comprado así» y lo que más se parece).

## 6. Límites conocidos

- Las líneas son las que leyó el OCR: si el nombre está mal leído o es muy genérico («EMB», «Material»), no hay
  búsqueda que lo arregle.
- El mismo proveedor puede estar dos veces con nombres distintos (p. ej. «F.SOLA CRISTALERÍA E SOLA» y
  «Cristalería F.Sola»): la búsqueda aproximada encuentra los dos, pero el resumen por proveedor los separa. Se
  arregla fusionándolos en Facturas › Proveedores.
- El precio medio de un producto mezcla unidades si el OCR las leyó distintas (m², ml, ud); la respuesta da la unidad
  más común.
- Los sinónimos son una lista corta en `chat_sinonimos`; se amplía con una migración.
