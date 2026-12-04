# Simulador «Así quedará tu baño»

El cliente sube en la web (`/simulador`) una foto de su baño, elige una mampara del catálogo con su acabado y su vidrio, y le sale **su propia foto con la mampara puesta**. Debajo, «Pedir presupuesto de esta mampara» y WhatsApp.

Panel: **Web › Simulador** (sección de permisos `web_contenido`: «Ver» consulta; «Editar» cambia y prueba). Migración `20261204235000_web_simulador.sql` (vuelta atrás en `supabase/rollbacks/`), Edge Function `web-simulador`, prueba PGlite `scripts/test-web-simulador.mjs`.

## Cómo se consigue que parezca una foto real

1. **El navegador** reduce la foto a 2.048 px por el lado mayor (JPEG 90 %) y la gira según el EXIF.
2. **Análisis de la escena** (`gpt-5.4-mini` con visión, salida JSON estricta, unos céntimos de céntimo): ¿es un baño?, ¿sale alguien?, ¿hay plato, bañera o hueco de obra?, ¿hay ya mampara o cortina?, ¿es una esquina o un hueco entre tres paredes?, dónde está la zona en el encuadre, de dónde viene la luz y cómo es la cámara. Si la foto no vale (no es un baño, salen personas, no hay ducha, modelo de bañera en un plato…) se le dice al cliente por qué **sin gastar la imagen**. Si el análisis falla, la imagen se hace igual.
3. **Edición** con el modelo de imagen (por defecto `gpt-image-2.6-sunburst`, el de ediciones precisas; calidad «Alta»):
   - Imagen 1: la foto del cliente. Imágenes 2–4: las fotos del catálogo de ese modelo (la elegida primero), descargadas de la web (`/conocimiento/…`).
   - Ficha exacta del modelo (apertura, disposición, hojas, perfilería, con o sin guía inferior, acabado, vidrio, grosor y alto) y, si el cliente elige otro acabado u otro vidrio que el de la foto del catálogo, se le dice que cambie solo eso.
   - Dónde va (lo que dijo el análisis) y qué quitar (mampara vieja o cortina).
   - Reglas de fotorrealismo: mismo encuadre, mismo baño sin tocar nada más, perspectiva y escala con las baldosas como referencia, montaje físico (perfiles contra la pared, base sobre el plato), óptica real del vidrio (transparencia, reflejos, canto verdoso o mate según el vidrio), sombras de contacto con la luz de la foto, y el mismo grano y nitidez.
   - La salida tiene **la misma proporción que la foto** (≈1,6 Mpx, lados múltiplos de 16): así no recorta ni inventa bordes.
   Los textos están en `supabase/functions/web-simulador/prompt.ts`.

La foto del cliente no se guarda en ningún sitio: va a OpenAI y la imagen vuelve a su navegador. En la base solo queda una fila por imagen (huella de IP con HMAC, resultado y hora; 90 días).

## Ajustes (Web › Simulador)

- **Encendido / apagado** (arranca apagado). Apagado, la web enseña la página con un aviso y los botones de presupuesto, y no se gasta nada.
- **Modelo y calidad**: Media, Alta (recomendada), Muy alta, Máxima. Más calidad = más detalle, pero más lenta y más cara. El coste medio real por imagen sale en las cifras.
- **Catálogos** que se ofrecen (sin ninguno marcado, todos los que tienen fotos en la base de conocimiento: los mismos del chat).
- **Límites**: imágenes al día (todos), por visitante y día, y gasto máximo al mes en dólares (de `ia_uso`, función `web-simulador`). Las fotos rechazadas no cuentan como imagen, pero tienen su tope (el doble, mínimo 6).
- **Probar**: sube una foto, elige mampara, acabado y vidrio, y enseña el antes y el después con lo que se le pidió a la IA (análisis y prompt). Usa el modelo y la calidad del formulario aunque no estén guardados. Gasta una imagen.

## Edge Function `web-simulador` (pública, `verify_jwt = false`)

| Petición | Respuesta |
| --- | --- |
| `POST { accion: "catalogo" }` | `200 { activo, modelos: [{ id, nombre, coleccion, proveedor, apertura, configuracion, ubicacion, perfileria, guia_inferior, hojas, a_medida, acabados, vidrios, fotos: [{ id, url, color, vidrio, ancho, alto }] }] }` (apagado: `modelos: []`) |
| `POST { accion: "generar", foto, ancho, alto, foto_id, acabado?, vidrio?, nota? }` | `200 { imagen, modelo, acabado, vidrio, aviso? }` · `200 { ok: false, motivo, mensaje }` (apagado o límite) · `422 { error, rechazada: true }` (foto no válida) · `400/413/502 { error }` |
| Lo mismo con `prueba: true` (JWT + «Editar» en Contenido) | Aunque esté apagado y sin límites; admite `modelo` y `calidad`; devuelve además `prompt`, `escena` y `segundos` |

Secretos: `OPENAI_API_KEY_CHATWEB` (el proyecto de OpenAI de la web) o `OPENAI_API_KEY`. Opcional: `SIMULADOR_URL_WEB` (la web de la que se descargan las fotos del catálogo; por defecto `https://cristaleriabv.vercel.app`).

## Añadir mamparas

Son las fotos de la base de conocimiento del chat (`chat_fotos_conocimiento`, ver [WEB.md](WEB.md) › Base de conocimiento de fotos): al añadir un catálogo allí, sale también en el simulador.
