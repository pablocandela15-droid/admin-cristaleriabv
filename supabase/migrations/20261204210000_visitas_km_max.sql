-- ============================================================================
--  Visitas técnicas · tope de km entre visitas seguidas de una franja
-- ----------------------------------------------------------------------------
--  km_max_entre_visitas: la web (y el panel) solo ofrecen una hora si la
--  visita nueva queda a esos km por carretera como mucho de la anterior y de
--  la siguiente de la misma franja. Así cada franja queda en una zona. 0 = sin
--  tope. Se cambia en Visitas técnicas › Ajustes.
-- ============================================================================

alter table public.visitas_config
  add column if not exists km_max_entre_visitas integer not null default 15;

alter table public.visitas_config drop constraint if exists visitas_config_km_max;
alter table public.visitas_config add constraint visitas_config_km_max check (km_max_entre_visitas between 0 and 200);

comment on column public.visitas_config.km_max_entre_visitas is
  'Km por carretera como mucho entre visitas seguidas de una franja (0 = sin tope).';

grant update (km_max_entre_visitas) on public.visitas_config to authenticated;
