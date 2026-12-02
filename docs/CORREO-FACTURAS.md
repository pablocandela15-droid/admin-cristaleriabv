# Facturas que llegan por correo (y desde una carpeta de Drive)

*Facturas › Correo y Drive* (solo con «Editar» en Facturas). Se conectan varias cuentas de correo y cada hora se miran los correos nuevos:

1. Si el **asunto o el texto** dicen **adjunto**, **adjuntado** o **factura** (y familia: adjunta, adjuntamos, facturas…; sin importar tildes ni mayúsculas), se cogen **solo sus adjuntos PDF** de hasta 10 MB (las fotos no, desde el 2-dic-2026). Las **promociones** se saltan: correo cuyo asunto, o PDF cuyo nombre, dice «promoción», «oferta», «descuento», «newsletter», «catálogo», «folleto», «rebajas»…
2. Cada adjunto pasa por el **OCR de Facturas** igual que si se subiera en *Cargar*, a nombre de quien dio de alta la cuenta (lo ve en su lista de Cargar; las repetidas quedan en *Pendientes de decidir*).
3. Cuando el OCR termina, el original se guarda en **Google Drive** con la misma estructura que el restaurante:

   ```
   FACTURAS / <Proveedor> / 2026-11 Noviembre / R1865.pdf
   ```

   Proveedor y mes salen de la factura leída. Si el OCR no puede leerla, va a `Sin proveedor / <mes en que llegó el correo>`. Si el OCR dice que **no es una factura** (publicidad, presupuesto…), no va a Drive: queda «No es factura» (`descartado`). Si era una factura repetida, a la carpeta del proveedor de la que ya existía.
4. Un fichero idéntico que ya había llegado (por otra cuenta o reenviado) no se vuelve a leer: sale como «Repetido».

Nada se marca como leído ni se borra del buzón (se abre en solo lectura). La primera vez se miran los correos de los **últimos 7 días**; después, solo los nuevos.

## Importar desde Drive

*Facturas › Correo y Drive › Importar desde Drive*: se pega el **enlace de una carpeta** de Google Drive (`https://drive.google.com/drive/folders/…`) y se pulsa *Importar*.

1. El panel comprueba que la cuenta de Google conectada puede ver la carpeta y la apunta.
2. La recorre **con sus subcarpetas** en tandas (una al pulsar y luego cada 5 minutos, hasta 60 ficheros por tanda, leídos de 5 en 5 a la vez, o lo que quepa en el tiempo de la vuelta): cada **PDF** de hasta 10 MB pasa por el OCR (fotos, promociones y carpetas de promociones se saltan) a nombre de quien pegó el enlace (lo ve en *Cargar*). Documentos de Google, hojas de cálculo, etc. se ignoran.
3. Al terminar el OCR, una **copia** va a `FACTURAS / <Proveedor> / <mes>` exactamente igual que los adjuntos del correo (descripción «Importada de Drive»).
4. La carpeta original **no se toca**: ni se mueve ni se borra nada. Cada fichero de Drive se importa una sola vez; uno idéntico a otro ya leído sale como «Repetido». Las copias que el panel deja en FACTURAS no se vuelven a importar.

El avance (leídas de encontradas, repetidas, con error) se ve en la misma pestaña; *Parar* corta la importación (lo leído se queda). Tope: 2000 carpetas y 5000 ficheros por importación.

**Inventario sin IA**: una fila de `drive_importaciones` con `modo = 'inventario'` recorre la carpeta igual pero no lee nada con el OCR: apunta cada carpeta y fichero (nombre, tipo, tamaño, md5) en `drive_inventario`, para decidir qué limpiar antes de importar. Se crea a mano (SQL) y avanza con la misma tarea de cada 5 minutos.

**Remitentes que no se leen**: `correo_remitentes_excluidos` (de serie google.com, openai.com y chatgpt.com) se edita en el panel, en «Remitentes que no se leen». Cada patrón es una dirección, un dominio (incluye subdominios) o `@dominio`; esos correos se saltan aunque digan «factura».

**Apartar lo que no es factura (sin IA)**: tras el inventario, se pone con SQL `drive_inventario.destino` (`_NO_FACTURAS`, `_CATALOGOS_Y_TARIFAS`…) en lo que hay que quitar de en medio. En cada vuelta, `limpiar-drive.ts` lo **mueve** (no borra nada) a esa carpeta, creada junto a la inventariada; lo que estaba en una subcarpeta va a otra con el mismo nombre dentro del destino. Se apunta `movido_at` y `movido_a`; con `clase = 'devolver'` vuelve a su sitio. Si una carpeta entera se aparta, sus hijos no se marcan (se van con ella).

**Permiso de Google**: para leer una carpeta que no ha creado el panel, el token de `GOOGLE_REFRESH_TOKEN` tiene que tener el alcance **`drive.readonly`** (o `drive`), además de `drive.file` para subir las copias. Con solo `drive.file` el panel lo dice al pegar el enlace. Si la carpeta es de otra cuenta de Google, compártela con la cuenta del panel.

## Dar de alta una cuenta

*Facturas › Correo y Drive › Añadir cuenta*: correo, nombre para reconocerla y contraseña. «Probar conexión» entra sin guardar; «Guardar» prueba y guarda. La contraseña se guarda **cifrada** (AES-GCM, la clave vive en los secretos de las funciones) y no vuelve nunca al navegador.

| Tipo | Servidor | Contraseña |
|---|---|---|
| Gmail | `imap.gmail.com`, 993 (se rellena solo) | Una **contraseña de aplicación**: Cuenta de Google → Seguridad → Verificación en dos pasos (activada) → [Contraseñas de aplicaciones](https://myaccount.google.com/apppasswords). La normal no vale. |
| Dominio propio | Por defecto `imap.<dominio>`, 993. Si no conecta, el que diga el proveedor del correo (Hostinger: `imap.hostinger.com`; IONOS: `imap.ionos.es`; cPanel: `mail.<dominio>`) en «Servidor y carpeta» | La del buzón |
| Outlook / Hotmail | No admitido: Microsoft ya no deja entrar por IMAP con contraseña | — |

Solo IMAP con SSL/TLS (puerto 993).

## Piezas

- **Importar desde Drive**: [`supabase/migrations/20261201500000_importar_drive.sql`](../supabase/migrations/20261201500000_importar_drive.sql) (`drive_importaciones` con la cola de carpetas y ficheros; `correo_adjuntos` gana `origen`, `importacion_id` y `drive_origen_id`; el cron también llama si hay importaciones en marcha), `supabase/functions/correo-facturas/importar-drive.ts` (modos `importar_drive { url }` y `cancelar_importacion { id }`), `src/components/facturas/correo/ImportarDrive.tsx`.
- **Base de datos**: [`supabase/migrations/20261201400000_correo_facturas.sql`](../supabase/migrations/20261201400000_correo_facturas.sql) (vuelta atrás en `supabase/rollbacks/`). `correo_cuentas` (lo que ve el panel), `correo_cuentas_secretos` (contraseña cifrada, solo service role) y `correo_adjuntos` (cada adjunto: correo, trabajo de OCR, factura, ruta en Drive). Tarea `correo-facturas` cada 5 minutos (`correo_disparar`, con `project_url` y `ocr_trabajos_secret` de Vault). Pruebas: `node scripts/test-correo-facturas.mjs` (dentro de `npm run test:nucleo:db`).
- **Edge Function** `correo-facturas`: `imap.ts` (cliente IMAP mínimo), `filtro.ts` (palabras, adjuntos y carpetas), `motor.ts` (la vuelta: primero Drive, luego los buzones), `repositorio.ts` (Supabase; el OCR se arranca con `iniciarTrabajo` de `procesar-factura`), `cuentas.ts` (validación y cifrado). Pruebas en `supabase/functions/correo-facturas/__tests__/`.
- **Panel**: `src/components/facturas/correo/TabCorreo.tsx`, `src/hooks/useCorreoFacturas.ts`.

## Secretos (Supabase → Edge Functions → Secrets)

| Secreto | Para qué | Sin él |
|---|---|---|
| `OCR_TRABAJOS_SECRET` | Ya existe (OCR). Autentica el cron y, si no hay `CORREO_CLAVE_CIFRADO`, cifra las contraseñas | No funciona nada |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | Ya existen (Drive del panel) | Se lee con el OCR pero no se guarda en Drive (queda «Leyendo» hasta que se configuren) |
| `FACTURAS_DRIVE_CARPETA_ID` (opcional) | Id de la carpeta raíz en Drive | Se crea «FACTURAS» en Mi unidad de la cuenta de Google del panel |
| `CORREO_CLAVE_CIFRADO` (opcional) | Clave propia para cifrar las contraseñas | Clave derivada de `OCR_TRABAJOS_SECRET`. **Ojo**: si cambia la clave, hay que volver a escribir las contraseñas |

Con el permiso `drive.file` del token de Google, la app solo ve las carpetas que ha creado ella: por eso crea su propia «FACTURAS». *Importar desde Drive* necesita además `drive.readonly` (o `drive`). Para usar una carpeta hecha a mano hace falta un token con el permiso `drive` completo y poner su id en `FACTURAS_DRIVE_CARPETA_ID`.
