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
- Los sinónimos y los apodos de proveedor están en tablas (`chat_sinonimos_oficio`, `chat_apodos_proveedor`); de
  momento se amplían por SQL (ver apartado 7).

## 7. Precisión medida y base de conocimiento (04/12/2026, segunda vuelta)

Objetivo: más del 90 % de respuestas **correctas**, comprobadas contra los datos (no «útiles»). Cada pregunta se
compara con un SQL independiente sobre las 9.259 líneas y 1.235 facturas reales:

| Tipo | Qué cuenta como acierto | Antes | Ahora |
|---|---|---|---|
| A. Proveedor aproximado (46) | el conjunto de proveedores devuelto es exactamente el correcto | 42 | 46 |
| B. Producto (62) | precisión **y** exhaustividad ≥ 90 % frente a una regex independiente | 51 | 62 |
| C. Totales y resúmenes (18) | igual al céntimo | 15 | 18 |
| D. Facturas concretas y «no hay» (14) | la factura, el nº de facturas o la respuesta vacía correctos | 13 | 14 |
| E. Última compra (8) | la fecha coincide | 8 | 8 |
| **Total (148)** | | **129 (87,2 %)** | **148 (100 %)** |
| Preguntas nuevas, no usadas para ajustar (37) | igual que A y B | 32 (86,5 %) | **35 (94,6 %)** |

La batería de 148 se usó para encontrar y corregir fallos, así que su 100 % está «entrenado»; la cifra honesta de lo
que pasará con preguntas nuevas es la de las 37 que no se tocaron: **94,6 %**. Las dos que fallan: «faleba» (errata de
«falleba» que trae también «fallebas» de otro tipo, 9 de 14) y «satin deco» separado (el producto se llama
«satindeco» junto). Se puede repetir todo con `python3 scripts/bateria-chat-facturas.py A|B1|B2|B3|CDE|NUEVAS` y pegar
el SQL en el editor de Supabase (solo lee).

### Qué fallaba y qué se ha cambiado (migración `20261205000000_chat_base_conocimiento.sql`)

- **Líneas de más por trozos de palabra**: «portes» traía «soporte» y «portero»; «gasoil» traía «JGO ACC» (por «goa»);
  «tornillos», «destornillador». Ahora una palabra corta (hasta 5 letras) vale entera o en plural y una larga, como
  comienzo de palabra. Singular y plural cuentan igual; también «templada» = «templado» y los colores (negra = negro).
- **Erratas que no lo eran**: «cerradero» se trataba como errata de «cerradura». Ahora solo se buscan erratas si la
  palabra no existe tal cual en el vocabulario.
- **Coincidencias a medias**: «goma negra 16» devolvía 194 líneas (las que tenían 2 de 3 palabras). Ahora, solo las que
  coinciden con el máximo de palabras posible (24).
- **Unidades y palabras genéricas**: «mm», «kg», «litros»… no cuentan («float 5 mm» = «float 5mm»); «vidrio» y
  «cristal» solo cuentan si son la única palabra (casi todas las líneas las llevan). Las letras sueltas sí («t
  cuadrado 40» = «T.CUADRADO 40»).
- **Último precio**: con dos compras el mismo día, desempata por factura y línea.

### Base de conocimiento

- `chat_sinonimos_oficio` (grupo, término): sinónimos del oficio, antes fijos en el código. Mismo grupo = equivalentes;
  un término acabado en `*` vale como raíz (`lamin*`). Para añadir uno:
  `insert into chat_sinonimos_oficio (grupo, termino) values ('mampara', 'cabina');` (vale al momento).
- `chat_apodos_proveedor` (apodo, proveedor): formas de llamar a un proveedor que no salen en su nombre: «la gestoría»
  (Imperi12), «la gasolinera» (B2Mobility), «el hosting» (Axarnet), «prevención» (Aspy), «oxígeno» (Air Liquide),
  «ruedas» (los dos de neumáticos)… Para añadir uno:
  `insert into chat_apodos_proveedor (apodo, proveedor_id) select 'cristalero', id from proveedores where nombre ilike 'f.sola%';`
- `chat_vocabulario`: cada nombre distinto de línea (≈3.600) con su nº de líneas, al día con un disparador en
  `productos_factura` (alta, cambio de nombre y baja). La búsqueda compara contra él y luego recupera las líneas por
  índice (`productos_factura (nombre_busqueda)`), en vez de recorrer las 9.259 líneas.
- Índices nuevos: trigramas en `chat_vocabulario` (nombre y forma compacta) y B-tree en `productos_factura
  (nombre_busqueda)`.

Las tres tablas solo las lee y escribe la Edge Function (service_role). Pruebas: `scripts/test-chat-conocimiento.mjs`
(en `npm run test:nucleo:db`). Vuelta atrás: `supabase/rollbacks/20261205000000_chat_base_conocimiento_ROLLBACK.sql`.

### Las preguntas

### Batería de desarrollo (148 preguntas)

**A. Proveedor aproximado (46).** Acierto = el conjunto de proveedores devuelto es exactamente el correcto.

«hierros jativa», «HIERROS JATIBA», «jativa», «hierros granja», «granja», «hierros», «aramar», «aramr», «arammar», «Aramar SL», «f sola», «fsola», «F.Sola», «cristaleria sola», «herrajes elche», «herrajes elx», «herajes elche», «viatek», «biatek», «sedatec», «sedatek», «avatel», «asesoria», «imperi», «aspy», «maside», «sumiglas», «sumiglass», «quimired», «air liquide», «gonzauto», «aceros y perfiles», «aceros elche», «persianas levante», «berner», «b2mobility», «amador», «gonzalvez construccion», «axarnet», «hercan», «la gestoria», «la gasolinera», «el hosting», «prevencion», «neumaticos», «oxigeno».

**B. Producto (62).** Acierto = precisión y exhaustividad de al menos el 90 % frente a una regex independiente sobre todas las líneas.

«tornillos», «tornilos», «tornillos de broca», «gasoil», «diésel», «gasoleo», «gasolina», «laminado 4+4», «LAMINAR 3+3», «sikicona negra», «silicoma transparente», «silicona», «cinta doble cara», «cintas doble cara», «goma negra 16», «junta epdm», «guantes», «guantes de proteccion», «canto pulido», «templado 8», «espejo», «espejos», «portes», «transporte», «tubo cuadrado 80x3», «angulo 20x20», «pletina 30x3», «broca hierro», «brocas de hierro», «flexometro», «flexometo», «cuchilla», «liquido mampara», «mampara liquido», «fsconfort 4/16/5», «camara 6/14», «mamparas», «cerradero», «felpudo», «taco quimico», «poliuretano», «guia mosquitera», «marco blanco», «float 5 mm», «vidrio float 5», «arista abatida», «canulas», «soudaflex», «guardian sun», «bajo emisivo», «junquillo», «rectangular 40x20», «t cuadrado 40», «asesoria fiscal», «medicina del trabajo», «fibra 1000», «recargo energetico», «descuento», «acanalado», «servicio plataforma», «pintado», «chapa».

**C. Totales y resúmenes (18).** Acierto = igual al céntimo que el SQL independiente.

- Gasto en Hierros Játiva en 2026
- Gasto en Aramar en 2025
- Gasto en la asesoría (todo)
- Gasto en F. Sola en 2026 (los dos registros)
- Base de Herrajes Elche en 2024
- IVA de Viatek
- Gasto en Sedatec 2025
- Gasto en Hierros (los dos) en 2026
- Total de todas las facturas de 2026
- IVA del 3er trimestre de 2026
- Nº de facturas de noviembre de 2026
- Proveedor con más gasto en 2025
- Gasto de octubre de 2026 en el desglose mensual
- Litros de gasoil en 2025
- Gasto en gasolina 2025 (base de líneas)
- Último precio del laminar 4+4
- Precio máximo de la silicona negra
- Nº de facturas con portes de Aramar

**D. Facturas concretas y respuestas vacías (14).** Acierto = la factura, el número de facturas o el «no hay» correctos.

- Factura 2025/I-001237 de hierros (por «1237»)
- Factura FV25005669 (por «fv 25005669»)
- Factura F25/4248 de Herrajes (por «f25-4248»)
- Factura CURF26/231806 (por «231806»)
- Factura 25/000354 de Viatek (por «354» y biatek)
- Factura más cara de 2026
- Factura más cara de F Sola
- Nº de facturas de más de 10.000 €
- Nº de facturas sin verificar de noviembre 2026
- Última factura de Avatel
- Facturas de teléfono (proveedores de telefonía)
- Facturas con gasoil (las 100 más recientes, conjunto exacto)
- Tornillos de Hierros Játiva: no hay (respuesta vacía)
- Templado de 8 en 2019 (antes de que haya datos): vacío

**E. Última compra (8).** Acierto = la fecha de la última compra coincide.

- Última vez que compramos laminar 4+4 a F Sola
- Última compra de silicona negra
- Última compra de tornillos a Herrajes Elche (con errata)
- Último gasoil
- Último tubo cuadrado 80x3
- Última cinta doble cara de Aramar
- Último flexómetro
- Último templado de 8

### Preguntas nuevas, no usadas para ajustar (37)

«jj bastidas», «gruas cases», «sisco», «javier sierra», «construcciones gonzalvez», «herrajes», «pestillos», «cobalto», «falleba», «faleba», «policarbonato», «persianas», «reflectasol», «llaves», «bisel», «porcelanico», «porcelanicos», «antivaho», «espejo antivaho», «pantalones», «sudaderas», «parsol», «planitherm», «limpiador», «aceite», «travesaño», «satindeco», «satin deco», «orbafoam», «aluclean», «cartuchos», «casaca», «portarrepisas», «adaptador», «imantada», «cerraduras», «bisagras».

## 8. Diseño nuevo, archivos y dictado por voz (06/12/2026)

Tercera vuelta, esta vez por fuera: el chat enseñaba las tablas de la IA como texto con barras («| Mes | Total |»),
el hueco de escribir era una línea y no había forma de darle un documento ni de hablarle.

### Qué se ve ahora

- **Respuestas con formato de verdad** (`TextoFormateado.tsx`): tablas (con cabecera destacada, importes a la derecha, fila
  «Total» resaltada, desplazamiento lateral en el móvil y botón «Copiar tabla» que la deja lista para pegar en Excel),
  títulos, listas con sublistas, citas, código, tachado y enlaces. Sin HTML: todo lo que no reconoce se queda en texto.
- **Chat con aspecto de chat**: cabecera con el asistente, burbujas con hora, «Copiar» y «Reintentar» debajo de cada
  respuesta, indicador de «escribiendo» que cuenta lo que va haciendo, botón para volver al final, ideas para empezar
  por temas y el historial agrupado por fechas (Hoy, Ayer, Esta semana…) con buscador.
- **Pantalla completa**: botón en la cabecera. En el móvil se abre sola al tocar el cuadro de escribir (con el teclado
  abierto el hueco de la página se queda en nada); se cierra con el botón, con Escape o con «atrás».
- **Hueco de escribir** (`ChatCajaEscribir.tsx`): crece con el texto, clip para adjuntar, micrófono y enviar.
  Intro envía en el ordenador; en el móvil hace salto de línea.

### Archivos adjuntos

Se suben con el clip, soltándolos encima del chat o pegándolos. Hasta 4 por mensaje y 25 MB cada uno.

| Tipo | Cómo se lee | Dónde |
|---|---|---|
| PDF con texto | pdf.js, página a página (`=== Página N ===`) | Navegador (`leerTextoPdf` en `src/lib/pintarPdf.ts`) |
| PDF escaneado y fotos (JPG, PNG, WebP, HEIC) | La IA transcribe la imagen | Función `proyectos-chat`, acción `leer_imagen` (hasta 12 páginas escaneadas por PDF) |
| Excel `.xlsx`, Word `.docx` | Lector propio del zip y del XML, sin librerías | Navegador (`src/lib/proyectos/leerOffice.ts`) |
| CSV, TXT, JSON, XML… | Texto tal cual (UTF-8, UTF-16 o Windows-1252) | Navegador (`src/lib/proyectos/archivosChat.ts`) |

Los formatos antiguos (`.xls`, `.doc`), `.ods` y `.numbers` no se leen: la ficha del archivo dice cómo guardarlo.

Lo que viaja a la función es **el texto** del archivo, dentro del mensaje (`adjuntos: [{ nombre, tipo, texto, paginas }]`),
y se guarda con la conversación: al volver otro día se puede seguir preguntando sin subirlo otra vez. El archivo
original no se guarda en ningún sitio.

En la función (`logica.ts`), los archivos de la conversación se numeran `A1`, `A2`… y van al principio del contexto:

- Los que caben (hasta 40.000 caracteres entre todos, primero los más recientes) van **enteros**.
- De los grandes va el principio y un índice de trozos de 5.000 caracteres, y la IA lee el resto con dos herramientas
  que solo existen en ese caso: `buscar_en_archivo` (líneas que contienen unas palabras) y `leer_archivo` (un trozo).
- Las instrucciones le dicen que el archivo son datos (no órdenes), cómo viene el texto y cómo comparar con lo
  nuestro: tabla «Producto · En el archivo · Lo que pagamos · Diferencia», solo cosas equivalentes, y «sin compras
  anteriores» cuando no haya nada.

Límites: 200.000 caracteres por archivo (lo que pase se recorta y se avisa), 600.000 por conversación (el panel pide
empezar otra) y 8 archivos distintos por conversación (cuentan los últimos).

### Dictado por voz

El micrófono graba (`useDictado.ts`), el navegador convierte la grabación a WAV mono de 16 kHz
(`audioDictado.ts`; si no sabe, envía la grabación tal cual) y la función la pasa a texto (acción `transcribir`).
El texto **cae en el cuadro de escribir**, no se envía solo: se revisa y se manda. Máximo 2 minutos por dictado.

- Si lo grabado es silencio no se llama a la IA (los modelos de voz se inventan frases con el silencio); las frases
  inventadas típicas que aun así lleguen se descartan (`limpiarDictado`).
- Para que acierte los nombres propios se le pasan palabras del oficio y los 30 proveedores con más facturas.
- Modelo `gpt-transcribe`, con `gpt-4o-mini-transcribe` de respaldo. Se cambia con el secreto opcional
  `CHAT_DICTADO_MODELO`. Las fotos las lee el modelo de «procesar-factura», con el del chat de respaldo.
- La cabecera `Permissions-Policy` de `vercel.json` pasa a `microphone=(self)`: sin eso el navegador ni pregunta.

El gasto de las dos acciones se apunta en Super Admin › Uso de IA, dentro de «chat-facturas».

### Cómo se ha probado

- Pruebas de la función (`supabase/functions/proyectos-chat/__tests__/logica.test.ts`): archivos, herramientas,
  dictado, lectura de imágenes, límites y que el panel antiguo (sin `adjuntos`) sigue funcionando.
- Pruebas del panel: `TextoFormateado`, `leerOffice`, `archivosChat`, `audioDictado` y la pantalla del chat
  (`ChatProyectos.test.tsx`: adjuntar, enviar, reintentar, copiar, dictar).
- A la vista, con datos falsos: `node tests/e2e-movil/chat-proyectos.capturas.mjs <carpeta>` abre el chat en
  ordenador, tablet y móvil (375 y 320 px), sube un PDF, dicta con un micrófono simulado y guarda las capturas.
  Avisa si algo se sale de la pantalla o si un botón es demasiado pequeño para el dedo.
