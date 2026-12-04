# Proyectos (fase 1)

Página `/proyectos` del panel. Migración `supabase/migrations/20261201100000_proyectos.sql` (vuelta atrás en `supabase/rollbacks/`). Diseño aprobado por el dueño el 01/12/2026 («Módulo Proyectos — diseño»).

## Qué hay

- **Proyectos**: tablero con columnas *Futuros* (de «Proyecto iniciado» a «Presupuesto pasado»), *En curso* (esperando material, trabajo en curso, instalación), *Hechos* (finalizado, cobrado) y, si se marca, *Perdidos* (con el motivo). Cada proyecto tiene número `PR-AAAA-NNNN`.
- **Ficha del proyecto** (`/proyectos?id=<uuid>`):
  - *Resumen*: datos, estado, obra y km desde el taller, fechas, cobro de visita y presupuesto, notas.
  - *Presupuesto al cliente*: partes de material (con proveedor y coste), mano de obra (horas × €/h de oficial, peón o aprendiz), desplazamiento (viajes) y otras. Cada parte con su descuento (por defecto, el del cliente para esa partida) y su IVA (21 %, 10 % o 0 % con motivo). Totales por tipo de IVA, «Sin IVA / Con IVA», y lo ya cobrado en la visita se descuenta del total. Avisa si una parte de material no llega al mínimo ×2.
  - *Facturas*: las facturas de proveedor asignadas (enteras o una parte de la base) y un buscador para asignar o marcar como stock.
  - *Coste y beneficio*: previsto (presupuesto) frente a real (facturas, horas apuntadas y viajes reales), beneficio y margen, y si el material se queda por debajo de ×2 con el coste real.
- **Clientes**: ficha con tipo, contacto, qué hace, condiciones de pago, descuento por tipo de trabajo y si se le cobra la visita.
- **Ajustes**: €/h de coste y venta por categoría, € cada 10 km, multiplicador mínimo del material, % de material general y cobro del presupuesto por complejidad.

## Reglas de cálculo (src/lib/proyectos/calculos.ts)

| Regla | Valor de partida |
|---|---|
| Mano de obra (coste / venta €/h) | oficial 22/30, peón 15/20, aprendiz 10/15 |
| Desplazamiento | 10 € cada 10 km de ida (o fracción), por viaje |
| Material | se vende como mínimo ×2 de su coste (la mano de obra va a su tarifa) |
| Material general | 3 % fijo del material previsto (igual en previsto y real) |
| Cobro de visita y presupuesto | desplazamiento + 20 / 50 / 80 € según complejidad; se descuenta del precio final |
| IVA | por parte: 21 %, 10 % o 0 % (inversión del sujeto pasivo, con motivo) |

Lo real: material = facturas asignadas; mano de obra = horas apuntadas × coste/h; desplazamiento = viajes reales × precio del viaje.

## Permisos

Sección `proyectos`: «Ver» consulta todo (también costes y beneficio); «Editar» cambia. Las facturas se ven desde Proyectos con funciones propias (`proyecto_facturas_detalle`, `proyectos_buscar_facturas`) sin pedir el permiso de Facturas.

## Siguientes fases

2. Proveedores y comparativa de presupuestos de proveedor leídos con IA; facturado frente a presupuestado.
3. Avisos al 5 % con Telegram e impacto en proyectos; chat con su propia clave de OpenAI.
4. Importación de la base de datos, facturas antiguas y libros de referencia; recordatorios e informes.

## Chat de facturas y proyectos (01/12/2026)

Pestaña **Proyectos › Chat**. La IA (Edge Function `proyectos-chat`, función de IA `chat-facturas`) busca con tres
herramientas: páginas de los catálogos de proveedores (`catalogos_paginas`, buscador en español sin acentos), líneas de
facturas de proveedores y proyectos (`chat_buscar_*`, solo service role). Cita proveedor, catálogo y página, con enlace
al PDF. Clave `OPENAI_API_KEY_CHAT` (si falta, `OPENAI_API_KEY`); modelo en Super Admin › Servicios › Modelos (por
defecto gpt-5.4-mini). Migración `20261201140000_proyectos_chat.sql`.

Los textos de los catálogos (`/mnt/project-files/proyectos/catalogos-texto/<id>.md`, una fila por página) entran con
una migración generada: `node scripts/catalogos-a-sql.mjs <carpeta> supabase/migrations/<versión>_catalogos_textos_<tema>.sql
supabase/rollbacks/<versión>_catalogos_textos_<tema>_ROLLBACK.sql`. Hace upsert, así que repetir un catálogo lo
actualiza. Los `gme--…` quedan marcados de uso interno. La primera carga es `20261201150000_catalogos_textos.sql`.

En las respuestas, la IA marca con `[c1]`, `[c2]`… lo que saca de cada página (la herramienta `buscar_catalogos` da la
referencia) y el panel pone el enlace a esa página justo debajo del punto. Si se pide una foto, la herramienta
`mostrar_foto` marca la página y el panel la pinta con pdf.js (resaltando las palabras del producto): el PDF llega por la
función `catalogo-pdf` (solo URLs de `catalogos_paginas`, con rangos) y la imagen se guarda 1 hora en el cubo privado
`chat-fotos` (migración `20261201410000_chat_fotos.sql`); al guardar una foto se borran las de más de 1 hora.

Referencias: la IA da siempre la referencia (código de artículo) de cada producto tal como sale en el catálogo o la
factura, y nunca se la inventa. Si el usuario escribe un código, usa `buscar_referencia`, que busca ese código exacto en
los catálogos (`chat_buscar_referencia`: sin mayúsculas y sin guiones, puntos, barras ni espacios; primero donde aparece
como palabra suelta) y en las facturas. Migración `20261201600000_chat_referencias.sql`. Las marcas `[cN]` son de página,
no referencias de producto.

Historial: cada conversación se guarda en `chat_conversaciones` (una fila por conversación, mensajes en jsonb) al
recibir cada respuesta. El botón «Historial» lista las del usuario para abrirlas o borrarlas; «Nueva conversación» no
borra nada. La RLS deja a cada uno ver y tocar solo las suyas (y solo con Proyectos o Facturas); la tabla no se audita.
Migración `20261201610000_chat_conversaciones.sql`.

Facturas «inteligentes» (04/12/2026, migración `20261204200000_chat_facturas_inteligente.sql`): el chat entiende
preguntas imprecisas sobre las facturas sin que haya que escribir los nombres exactos.
- **Productos tolerantes** (`chat_lineas_coincidentes`): cada palabra vale tal cual, sin espacios ni puntos («80x3» =
  «80 X 3»), por sinónimo del oficio (`chat_sinonimos`: gasoil = diésel = GOA, laminado = laminar, templado = securit,
  cámara = FSConfort/Climalit…) o con una errata/plural/género (levenshtein: «sikicona», «maparas», «tornillos»).
  Basta con 3 de cada 5 palabras (si nada llega, la mitad, marcado con `coincidencia` «1/2»). Las cifras sueltas no valen
  dentro de otra cifra («8» no es «18»). Acepta además un patrón regex (`p_patron`).
- **Proveedores aproximados** (`chat_proveedores_coinciden`): sin forma jurídica, puntos ni acentos, con erratas y con
  los alias de `proveedores_alias`. Si uno destaca, solo ese; si empatan («hierros»), todos.
- **Herramientas de la IA**: `buscar_facturas` (líneas, `chat_buscar_lineas`, con precio y orden), `buscar_documentos`
  (facturas enteras, también sin líneas: número parcial, importe, estado sin verificar/con alertas), `resumen_facturas`
  (totales en la base, sin recortes, con fila TOTAL, por proveedor/mes/trimestre/año/producto; con producto, cantidades y
  precio medio/mín./máx./último) y `buscar_proveedores`. La IA tiene prohibido sumar listados a mano.
- **Fechas relativas**: el mensaje de sistema trae calculados esta semana, la pasada, este mes, el pasado, los
  trimestres y los años, con la fecha de España (no UTC). Hasta 8 llamadas por pregunta.
- **Índices** (GIN de trigramas): nombre de línea y su forma compacta, número de factura compacto y nombre de
  proveedor; y `(proveedor_id, fecha)` e importe en facturas. Supabase no deja bajar `pg_trgm.word_similarity_threshold`
  dentro de una función, así que la parte de erratas compara sin índice (milisegundos con miles de líneas).
- `chat_buscar_facturas` mantiene su firma y usa la búsqueda nueva. Pruebas: `scripts/test-chat-facturas.mjs` (en
  `npm run test:nucleo:db`). Análisis con las preguntas de prueba y el antes/después: `docs/CHAT-FACTURAS.md`.
- **Base de conocimiento** (04/12/2026): sinónimos del oficio (`chat_sinonimos_oficio`) y apodos de proveedor
  (`chat_apodos_proveedor`) en tablas, y vocabulario de productos (`chat_vocabulario`, al día por disparador). Palabras
  enteras o comienzo de palabra, singular = plural, erratas solo si la palabra no existe y solo las líneas que coinciden
  con más palabras. Precisión medida contra los datos: 148/148 en la batería y 94,6 % en preguntas nuevas
  (`docs/CHAT-FACTURAS.md`, apartado 7; `scripts/bateria-chat-facturas.py`).

Conocimiento (Chat › Conocimiento): lista los proveedores y, al pulsar uno, sus catálogos y tarifas (enlace, páginas,
uso interno), con `chat_catalogos_resumen()`. Quien edita Proyectos importa textos `.md` (mismo formato que
`scripts/catalogos-a-sql.mjs`; el parser del navegador está en `src/lib/proyectos/catalogosTexto.ts`) con
`chat_catalogos_importar` y los quita con `chat_catalogos_quitar`. **Las tarifas con precios propios se importan así, nunca
como migración en el repositorio.** `catalogos_paginas` sale de la auditoría. Migración `20261202210000_catalogos_conocimiento.sql`.

Facturas es una pestaña de Proyectos (para quien tiene permiso de Facturas) y ya no sale en el menú lateral si se ve Proyectos;
`/facturas` redirige a `/proyectos?pestana=facturas` conservando la URL (`RutaFacturas`). La pestaña muestra `ContenidoFacturas`, lo
mismo que `/facturas`, que sigue existiendo para los enlaces y para quien solo tiene Facturas.
