-- ============================================================================
--  Vuelta atrás de 20261204100000_web_secciones.sql
-- ----------------------------------------------------------------------------
--  Quita el bloque 'secciones' de web_contenido: la web vuelve a enseñar el
--  botón del chat y la sección de presupuestos.
-- ============================================================================

delete from public.web_contenido where clave = 'secciones';
alter table public.web_contenido drop constraint if exists web_contenido_clave_check;
alter table public.web_contenido add constraint web_contenido_clave_check
  check (clave in ('negocio', 'servicios', 'faq', 'imagenes'));

comment on table public.web_contenido is
  'Bloques editables de la web (Web › Contenido del panel). La web mezcla valor sobre lo de su código: negocio '
  '(parcial de site), servicios ({slug: parcial de Service}), faq (lista completa; vacía = la del código) e imagenes '
  '({hero, heroHouse, about, aboutHands, contact}: {ruta, alt} en web-fotos).';
