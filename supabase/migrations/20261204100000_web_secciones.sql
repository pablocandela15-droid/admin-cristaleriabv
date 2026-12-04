-- ============================================================================
--  Web: apagar el botón del chat y la sección de presupuestos desde el panel
-- ----------------------------------------------------------------------------
--  Nuevo bloque 'secciones' en web_contenido: {chat: boolean, presupuestos:
--  boolean}. La web lo lee con la clave pública (como el resto del bloque) y:
--    · chat = false        → no enseña el botón flotante del asistente;
--    · presupuestos = false → quita «Presupuesto» del menú, los botones que
--      llevan a la calculadora y la banda de la portada, y /presupuesto lleva
--      a /contacto.
--  Sin la fila (o sin la clave) todo sale como siempre. Lo cambia quien tiene
--  «Editar» en Web · Contenido (las políticas de web_contenido ya lo exigen).
-- ============================================================================

alter table public.web_contenido drop constraint if exists web_contenido_clave_check;
alter table public.web_contenido add constraint web_contenido_clave_check
  check (clave in ('negocio', 'servicios', 'faq', 'imagenes', 'secciones'));

insert into public.web_contenido (clave, valor)
values ('secciones', '{"chat": true, "presupuestos": true}'::jsonb)
on conflict (clave) do nothing;

comment on table public.web_contenido is
  'Bloques editables de la web (Web › Contenido del panel). La web mezcla valor sobre lo de su código: negocio '
  '(parcial de site), servicios ({slug: parcial de Service}), faq (lista completa; vacía = la del código), imagenes '
  '({hero, heroHouse, about, aboutHands, contact}: {ruta, alt} en web-fotos) y secciones ({chat, presupuestos}: '
  'false = no se enseña en la web).';
