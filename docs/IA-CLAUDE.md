# La IA del panel con la API de Claude

Desde el 10/12/2026 toda la IA de **texto y lectura** del panel y de la web puede funcionar con la API de Claude (Anthropic). Lo pidió el dueño. Este documento explica qué hace cada pieza, qué tiene que crear el dueño y cómo se vuelve atrás.

## En una frase

Con el secreto `ANTHROPIC_API_KEY` puesto en Supabase, las funciones de IA usan Claude. Sin él, todo sigue en OpenAI como antes: desplegar el código no cambia nada por sí solo.

## Qué modelo usa cada función

El reparto está en un único sitio: `supabase/functions/_shared/ia/modelos.ts` (`MODELO_CLAUDE_POR_FUNCION`).

| Función (nombre en Costes) | Para qué | Modelo de Claude | Sin la clave de Claude |
| --- | --- | --- | --- |
| `procesar-factura`, `ocr-trabajo` | Leer facturas y albaranes | Haiku 5.5 | gpt-5.6-luna |
| `clasificar-productos` | Ordenar los productos nuevos | Haiku 5.5 | gpt-5.6-luna |
| `procesar-logs-web`, `resumen-logs-web` | Explicar incidencias y resumir la web | Haiku 5.5 | gpt-4.1-mini |
| `web-simulador` (solo el análisis de la foto) | Comprobar que la foto es de un baño | Haiku 5.5 | gpt-5.4-mini |
| `web-chat` | Asistente de la web | Sonnet 5.5 (se elige en *Web › Asistente*) | gpt-5.4-mini |
| `chat-facturas` | Chat de Facturas y Proyectos | Sonnet 5.5 | gpt-5.4-mini |
| `rrss-ia`, `newsletter-ia` | Redactar publicaciones y newsletters | Sonnet 5.5 | gpt-4.1-mini |
| `analizar-peticion` | Analizar los tickets | Sonnet 5.5 | gpt-4.1-mini |
| `visitas-ia` | Mensajes de las visitas | Sonnet 5.5 | gpt-5.4-mini |
| `conta-cuentas-ia` | ContaGlass › Traer facturas: cuentas contables de cada factura | Sonnet 5.5 | gpt-5.4-mini |

Haiku 5.5 es el barato y rápido (tareas mecánicas con mucho volumen). Sonnet 5.5 conversa y redacta mejor (poco volumen, se nota la calidad). Para cambiar una función concreta sin tocar código: *Super Admin › Servicios › Modelos*, que sigue mandando sobre el reparto.

### Lo que sigue en OpenAI

Claude no genera imágenes ni pasa voz a texto. Siguen en OpenAI y necesitan `OPENAI_API_KEY`:

- Las **imágenes del simulador** «Así quedará tu baño» (modelo en *Web › Simulador*).
- El **dictado por voz** del chat de Facturas y Proyectos.

## Lo que tiene que hacer el dueño

1. Crear una cuenta en la consola de Claude (platform.claude.com), añadir saldo y crear una clave en *API keys*.
2. Guardarla en Supabase › *Edge Functions › Secrets* con el nombre `ANTHROPIC_API_KEY`. La clave no se escribe en ningún otro sitio (ni en chats, ni en el código, ni en Vercel).
3. En *Super Admin › Servicios › Modelos*, pulsar **Actualizar lista**: aparecen los modelos de Claude de la cuenta. Con **Probar** se comprueba que la clave funciona.

A partir de ese momento cada función usa Claude en su siguiente llamada (no hace falta desplegar nada).

## Si Claude falla

- **Respaldo automático.** Mientras exista `OPENAI_API_KEY`, la lectura de facturas, los dos chats (el del panel y el de la web), el análisis de tickets y los logs de la web reintentan con el modelo de OpenAI de antes si Claude rechaza la petición o está caído. El resto (clasificar productos, newsletter, RRSS y mensajes de visitas) enseña el error y se vuelve a intentar a mano o en la siguiente pasada.
- **Vuelta atrás sin desplegar.** Poner el secreto `IA_PROVEEDOR` = `openai` (o borrar `ANTHROPIC_API_KEY`) devuelve todo a OpenAI al momento.
- La vuelta atrás de la base de datos está en `supabase/rollbacks/20261210400000_ia_claude_ROLLBACK.sql` (no hace falta para volver a OpenAI: basta el secreto).

## El gasto

- Cada llamada a Claude se apunta en `ia_uso` igual que las de OpenAI, con sus tokens de entrada, de salida y de caché. El coste lo calcula la base con las tarifas de `ia_precios` (migración `20261210400000_ia_claude`). Sale en *Super Admin › Servicios › Costes* y en *Modelos*, por función y por modelo, y cuenta para el tope de gasto de IA del mes.
- Tarifas de Claude (dólares por millón de tokens, entrada / salida): Haiku 5.5 0,10 / 0,50 · Sonnet 5.5 2 / 10 · Opus 5.5 4 / 20 · Fable 5.2 8 / 40. Si Anthropic las cambia, se corrigen en `ia_precios`.
- El **cuadre con la factura de OpenAI** compara solo lo gastado con modelos de OpenAI; lo de Claude sale en una línea aparte, porque lo cobra Anthropic.
- **Pendiente (segunda fase).** El gasto de Claude es el calculado con los tokens de cada llamada (muy cercano a la factura, pero no es la factura). Descargar el gasto facturado por Anthropic, como ya se hace con OpenAI, necesita una clave de administración de la organización (`ANTHROPIC_ADMIN_KEY`) y todavía no está hecho. Mientras tanto, si algún día se marcan los proyectos de OpenAI por proceso en Costes, el bloque «real» contará solo lo de OpenAI en los días ya cerrados.

## Cómo está hecho (para quien toque el código)

- `supabase/functions/_shared/ia/claude.ts`: traduce la petición interna (la misma forma que ya usaban las funciones) a la API de Claude y la respuesta de vuelta. Sin red ni Deno: se prueba con vitest.
- `supabase/functions/_shared/ia/proveedor.ts`: `crearFetchIA()` devuelve un `fetch` que manda los modelos `claude-…` a Claude con el **SDK oficial** (`@anthropic-ai/sdk`) y deja pasar el resto a OpenAI. Es el único fichero que importa el SDK.
- `supabase/functions/_shared/ia/modelos.ts`: el reparto, los ajustes por función (esfuerzo de razonamiento, caché) y qué modelo se puede usar según las claves que existan.
- Diferencias de Claude que ya están resueltas ahí: no admite `temperature`; razona siempre (se deja margen de tokens y se regula con el esfuerzo); las salidas con esquema usan `output_config.format` y, si el esquema pasa de los límites de Claude, va en las instrucciones; un rechazo de seguridad llega como respuesta sin texto, no como error.
- La clave de Claude solo viaja a `api.anthropic.com` y nunca se escribe en los registros.
