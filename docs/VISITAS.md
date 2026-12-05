# Visitas técnicas

Los clientes reservan una visita técnica desde la web en las franjas que marca el jefe (por defecto martes 8–10, miércoles 9–11 y viernes 10–12). Cada visita va a Google Calendar de la cristalería y, unos días antes, el panel calcula el orden más corto de las visitas de cada franja (saliendo y volviendo al taller). Si se ahorra coche, propone a los clientes afectados una hora nueva por WhatsApp: **nada cambia hasta que el cliente acepta**.

Panel: **Visitas técnicas** (`/visitas`, sección de permisos `visitas`; «Ver» consulta y «Editar» todo lo demás).

- **Agenda**: vistas Semana (en el móvil, un día cada vez), Mes, Lista (con los km y minutos de coche entre visitas y los del día) y **Mapa** (cada visita numerada con el color de su día, el taller y la ruta de cada día por carretera; al lado, los km de cada tramo; fondo vectorial Liberty de OpenFreeMap, gratis y sin clave; si falla, el callejero de Esri). Semana a semana, con las franjas, cada visita, su estado en Google Calendar y «Optimizar ruta» en los días con 2 o más visitas. Se apunta una visita a mano (un cliente que llama), se cambia de hora, se marca hecha / no estaba o se cancela (se quita del calendario).
- **Cambios de hora**: lo que propone el optimizador y lo que responde cada cliente. Sin la API de WhatsApp, «Enviar por WhatsApp» abre el chat con el mensaje y el enlace ya escritos.
- **Ajustes**: encender las reservas de la web, franjas, tipos y duraciones (medición 30, cerramiento 45, obra 60: orientativas, se cambian aquí), antelación (de 2 días a 6 semanas), margen entre visitas, días bloqueados, optimizador (7 días antes, ahorro mínimo 10 min, 24 h para responder), WhatsApp y Google Calendar.

## Cómo se calculan los huecos

Una hora se ofrece si la visita entera cabe en la franja y, con las visitas ya reservadas ese día, da tiempo a llegar en coche (más el margen) desde la anterior y a la siguiente. Además, la visita nueva no puede quedar a más de `km_max_entre_visitas` km por carretera (15 por defecto, 0 = sin tope; Ajustes › «Distancia máxima entre visitas seguidas») de la anterior ni de la siguiente de la misma franja, para que cada franja quede en una zona. En el panel se puede forzar a mano. Los tiempos salen de OpenRouteService (con `ORS_API_KEY`), si no de OpenStreetMap (OSRM público) y, si nada responde, de una estimación por distancia (×1,3 a 50 km/h + 5 min). Las direcciones se buscan en CartoCiudad (IGN), Photon y Nominatim, en ese orden (Nominatim suele bloquear a la nube); si la calle no aparece se usa el centro de la población (aproximado) para no bloquear la reserva. Se guardan una vez (`visitas_geocache`). La web tiene «Usar mi ubicación» (acción `ubicacion` de `visitas-web`): de las coordenadas del móvil saca calle, número y población, que el cliente puede corregir. También se descuentan los eventos que ya tenga Google Calendar en esas horas.

Reservar es atómico (bloqueo por día): si dos clientes eligen la misma hora, el segundo recibe «esa hora ya no está libre».

## Optimizador de ruta y confirmación del cliente

Cada hora, `visitas-programador` mira los días que están a `dias_optimizacion` días vista (desde las 9:00 de Madrid). Para cada franja con 2 a 8 visitas prueba todos los órdenes y elige el de menos coche (a igualdad, el que mueve menos visitas). Si ahorra al menos `ahorro_minimo` minutos crea una propuesta por cada visita que cambia de hora, con un enlace propio (`<web>/visita/<código>`), que caduca en `horas_respuesta` horas.

- Con `envio_automatico` y la API de WhatsApp, se envía la plantilla `cambio_visita`. Si no, se envía a mano desde «Cambios de hora».
- El cliente pulsa el enlace y elige «Acepto la nueva hora» o «Prefiero mantener mi hora».
- Cuando ya han respondido todos los de la franja (o caducan), se aplican las aceptadas **solo si el día sigue cuadrando** con las que se quedan como estaban. Si no cuadra, no se cambia nada, la propuesta queda «sin aplicar» y llega un aviso para hablar con el cliente.
- Al aplicar, la visita cambia de hora en la agenda y en Google Calendar.

La automática optimiza cada franja una sola vez. A mano («Optimizar ruta») se puede repetir cuando la franja ya no tiene propuestas sin responder (o se anulan).

## Puesta en marcha

1. **Migración** `20261130140000_visitas_tecnicas.sql` y las funciones `visitas-web`, `visitas-panel`, `visitas-google-oauth` y `visitas-programador` (se despliegan solas al fusionar en `main`).
2. **Google Calendar** (en Google Cloud, el mismo proyecto de `GOOGLE_CLIENT_ID`):
   - Activar **Google Calendar API**.
   - En el cliente OAuth, añadir la URI de redirección que enseña Ajustes: `https://<ref>.supabase.co/functions/v1/visitas-google-oauth`.
   - En la pantalla de consentimiento, añadir el permiso `.../auth/calendar.events` y **publicar la app** (en «Pruebas» el permiso caduca a los 7 días).
   - En el panel: Ajustes › «Conectar Google Calendar» con la cuenta de la cristalería.
3. **WhatsApp** (opcional): sin API, los cambios de hora se envían a mano con un clic. Para que salgan solos: `WHATSAPP_TOKEN` y `WHATSAPP_PHONE_NUMBER_ID` (WhatsApp Cloud API) y una plantilla aprobada llamada `cambio_visita`, categoría *Utilidad*, en español, con 5 variables: `{{1}}` nombre, `{{2}}` día, `{{3}}` hora actual, `{{4}}` hora nueva y `{{5}}` enlace. Ejemplo: «Hola {{1}}, para organizar mejor la ruta del {{2}}, ¿te viene bien que pasemos a las {{4}} en lugar de a las {{3}}? Responde aquí: {{5}}. Si no te viene bien, mantenemos tu hora.»
4. **Rutas** (opcional): `ORS_API_KEY` de [OpenRouteService](https://openrouteservice.org) (gratis) para tiempos más fiables.
5. **Encender**: Ajustes › «Reservas desde la web» y comprobar la dirección de la web (para los enlaces).

## Datos y seguridad

- Tablas: `visitas_config` (fila única), `visitas_tecnicas`, `visitas_propuestas`, `visitas_optimizaciones`, `visitas_google`, `visitas_google_tokens` (permiso de Google cifrado con AES-GCM, sin acceso desde el panel), `visitas_oauth_estados`, `visitas_geocache` y `visitas_limite`.
- La web solo habla con `visitas-web` (sin sesión): consultar huecos (40/h por IP), reservar (5/h) y responder (20/h). El enlace del cliente lleva un código firmado: sin él no se ve ni se responde nada.
- El panel cambia las visitas por `visitas-panel` (para que Google Calendar quede al día); por la RLS solo se editan notas internas y enlaces.
- Avisos: `visita_nueva` (reserva de la web) y `visita_respuesta` (cliente que responde), también por Telegram.

## Vuelta atrás

`supabase/rollbacks/20261130140000_visitas_tecnicas_ROLLBACK.sql` (borra las tablas, funciones y tareas). La web vuelve sola a pedir la visita por WhatsApp cuando `visitas-web` dice que está apagado o no responde.
