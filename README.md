# Panel de gestión · Cristalería Baix Vinalopó

Panel de administración interno de Cristalería Baix Vinalopó (Cristalería BV), hecho a partir del panel de referencia de OficiosOsIA: **el mismo login, el mismo Admin Panel y el mismo Super Admin**, sin nada de restaurante.

## Qué tiene

**Admin Panel** (lo que ve el equipo, según sus permisos):

- **Dashboard**: accesos rápidos a las secciones que puede abrir cada uno y los avisos.
- **Facturas**: facturas de proveedores que se leen solas con IA (foto o PDF), con Compras por documentos, productos y proveedores, avisos de subida de precio y el original a mano ([docs/FACTURAS.md](docs/FACTURAS.md)).
- **Web**: la web de la cristalería editable desde el panel: books de fotos de los trabajos, precios y opciones de la calculadora de presupuestos (con «Probar») y textos e imágenes ([docs/WEB.md](docs/WEB.md)). Las solicitudes de presupuesto de la web llegan al panel como presupuestos. En **Web › Simulador**, el simulador «Así quedará tu baño»: el cliente sube una foto de su baño y ve en ella la mampara del catálogo que elige ([docs/SIMULADOR.md](docs/SIMULADOR.md)).
- **Presupuestos**: presupuestos con la calculadora de la web y sus tarifas (líneas recalculables, descuento e IVA), estados de solicitud a aceptado, PDF con la marca y envío por WhatsApp o correo; aquí se atienden las solicitudes de la web ([docs/PRESUPUESTOS.md](docs/PRESUPUESTOS.md)).
- **Proyectos**: cada obra en un sitio (cliente, presupuesto al cliente con descuento por tipo de trabajo e IVA por partes, facturas de proveedor asignadas, horas y viajes) con el coste y el beneficio previsto y real; avisa si el material no se vende al menos al doble de su coste ([docs/PROYECTOS.md](docs/PROYECTOS.md)).
- **Visitas técnicas**: los clientes reservan en la web una visita en las franjas del jefe (teniendo en cuenta duración y desplazamiento), cada visita va a Google Calendar y, una semana antes, se calcula la ruta más corta del día y se propone el cambio de hora al cliente por WhatsApp (solo cambia si acepta) ([docs/VISITAS.md](docs/VISITAS.md)).
- **Tráfico web**: visitas de la web (Vercel Web Analytics, copiadas cada noche), tendencia, días raros, páginas más vistas, procedencia, estimación de transferencia y lo que hacen los visitantes: calculadora, solicitudes de presupuesto, WhatsApp, teléfono y formulario de contacto ([docs/TRAFICO-WEB.md](docs/TRAFICO-WEB.md)).
- **Newsletter** (Marketing): suscriptores con doble opt-in (desde el pie de la web, al pedir presupuesto, a mano o por CSV), creador por bloques con plantillas de cristalería y «Crear con IA», prueba, envío a los confirmados por Resend, historial y estadísticas; enlace de baja y pie con los datos del negocio en cada correo ([docs/NEWSLETTER.md](docs/NEWSLETTER.md)).
- **RRSS** (Marketing): publicar en Instagram y en la página de Facebook (foto, carrusel, reel e historia) con las fotos de Web › Fotos o subidas, recorte al formato, vista previa, ayuda de la IA para textos y hashtags, programación (salen solas), ideas, fechas y campañas, y métricas con lo que mejor funciona; se conecta desde el panel con una app de Meta y sin ella no llama a nada ([docs/RRSS.md](docs/RRSS.md)).
- **Usuarios**: consulta de usuarios y de sus permisos por sección.
- **Nueva petición**: reportar errores, pedir mejoras o preguntar dudas, y seguir cómo van.
- **Ayuda**: guías paso a paso y recorridos guiados sobre la pantalla real.
- **Avisos** (la campana), **Mi cuenta** (datos y cambio de contraseña), aviso de versión nueva, sin conexión y sesión caducada.

**Super Admin** (`/super-admin`, solo super admins):

- **Control del Panel**: encender y apagar módulos para el equipo.
- **Usuarios**: altas, permisos por sección («Ver» / «Editar»), roles preconfigurados, contraseñas, bloquear accesos y super admins.
- **Auditoría**: todo lo que se hace en el panel (quién, qué, cuándo, desde dónde), por día o por mes, y revertir cambios.
- **Informes**: informe mensual de costes y de auditoría (PDF y CSV).
- **Tickets**: las peticiones del equipo, analizadas por la IA (y envío a Linear).
- **Gestor Gasto**: recibos de OficiosOsIA, tarifas y Excel de control.
- **Servicios**: servicios contratados, su consumo y sus costes (incluido el gasto de IA), modelos de IA y avisos por Telegram.
- **Logs**: la actividad de la web (recorridos de las visitas, sin cookies), sus errores agrupados en incidencias con ticket en Linear (o en el destino de pruebas) y las estadísticas de comportamiento ([docs/LOGS-WEB.md](docs/LOGS-WEB.md)).

## Marca

Sigue el manual de identidad corporativa v1.0 (noviembre 2026):

- **Logotipo** original (sacado en vectorial del manual, sin redibujar) en `public/marca/`: horizontal en positivo y negativo y la cúpula sola. Se pone con `<Logotipo variante="…" />` (`src/components/marca/Logotipo.tsx`).
- **Colores**: azul marino `#062C4C`, crema `#F6E9C6`, azul claro `#8FC4E4` y los neutros (marfil, niebla, acero, tinta), como variables en `src/index.css` y como `marca-*` en Tailwind. Crema y azul claro, solo de fondo con texto marino encima.
- **Tipografías**: Lexend para titulares e Inter para textos, autoalojadas (`@fontsource-variable`, funcionan sin conexión).
- **Elementos gráficos**: el óculo, el reflejo y los gajos (`src/components/marca/ElementosMarca.tsx`).
- Iconos de la app (`public/icon-*.png`, `apple-touch-icon.png`, `favicon.ico`): la cúpula en crema sobre marino.

Nombre, lema y rutas del logotipo: `src/config/negocio.ts`.

## Tecnología

Vite + React + TypeScript + Tailwind/shadcn en el frontend; Supabase (Postgres con RLS, Auth, Storage, Edge Functions en Deno y pg_cron) en el backend; despliegue en Vercel.

## Puesta en marcha

1. Supabase y Vercel: sigue [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md) (migraciones, secretos, Vault, primer super admin).
2. En local:

```sh
cp .env.example .env   # rellena la URL y la clave pública de Supabase
npm ci
npm run dev            # http://localhost:8080
```

## Pruebas

```sh
npm test                    # tests unitarios y de componentes (Vitest)
npm run test:nucleo:db      # esquema de BD, RLS y vuelta atrás en Postgres en memoria (PGlite)
npx tsc --noEmit -p tsconfig.app.json
npm run build
```

## Cómo se trabaja

Ramas, demo, releases y producción: [docs/PROCESO-DE-CAMBIOS.md](docs/PROCESO-DE-CAMBIOS.md). El nombre del negocio y su marca viven en `src/config/negocio.ts`.
