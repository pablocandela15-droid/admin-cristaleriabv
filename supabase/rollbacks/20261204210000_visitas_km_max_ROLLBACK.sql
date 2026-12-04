-- ============================================================================
--  Vuelta atrás de 20261204210000_visitas_km_max.sql
-- ----------------------------------------------------------------------------
--  Quita el tope de km: las horas vuelven a ofrecerse solo por tiempo de coche.
-- ============================================================================

revoke update (km_max_entre_visitas) on public.visitas_config from authenticated;
alter table public.visitas_config drop constraint if exists visitas_config_km_max;
alter table public.visitas_config drop column if exists km_max_entre_visitas;
