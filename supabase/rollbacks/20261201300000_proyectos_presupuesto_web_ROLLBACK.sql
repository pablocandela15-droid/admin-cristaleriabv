-- ============================================================================
--  Vuelta atrás de 20261201300000_proyectos_presupuesto_web.sql
-- ----------------------------------------------------------------------------
--  Quita proyectos.presupuesto_id. Los proyectos y las solicitudes se quedan;
--  solo se pierde qué proyecto salió de qué solicitud de la web.
-- ============================================================================

drop index if exists public.proyectos_presupuesto_id_key;
alter table if exists public.proyectos drop column if exists presupuesto_id;
