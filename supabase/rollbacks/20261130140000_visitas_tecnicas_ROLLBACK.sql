-- ============================================================================
--  Vuelta atrás de 20261130140000_visitas_tecnicas.sql (Visitas técnicas)
-- ----------------------------------------------------------------------------
--  Quita las reservas de visitas técnicas, sus propuestas, la conexión con
--  Google Calendar y las tareas programadas. Los eventos ya creados en Google
--  Calendar NO se borran (quedan en el calendario de la cristalería).
--  ¡Borra las visitas guardadas! Si hay que conservarlas, expórtalas antes.
--  La web, sin la función visitas-web, vuelve sola a pedir la visita por WhatsApp.
--  Después, borrar las Edge Functions: visitas-web, visitas-panel,
--  visitas-google-oauth y visitas-programador.
-- ============================================================================

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') and to_regclass('cron.job') is not null then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname in ('visitas-programador', 'visitas-mantenimiento');
  end if;
end;
$$;

drop function if exists public.visitas_disparar();
drop function if exists public.visitas_purgar();
drop function if exists public.visitas_cerrar_propuestas();
drop function if exists public.visitas_responder_propuesta(uuid, boolean);
drop function if exists public.visitas_aplicar_propuestas(uuid[]);
drop function if exists public.visitas_crear(jsonb, uuid);
drop function if exists public.visitas_pasar_limite(text, text, integer, integer);

drop table if exists public.visitas_propuestas;
drop table if exists public.visitas_optimizaciones;
drop table if exists public.visitas_tecnicas;
drop sequence if exists public.visitas_referencia_seq;
drop table if exists public.visitas_google_tokens;
drop table if exists public.visitas_google;
drop table if exists public.visitas_oauth_estados;
drop table if exists public.visitas_geocache;
drop table if exists public.visitas_limite;
drop table if exists public.visitas_config;
drop function if exists public.visitas_al_actualizar();
drop function if exists public.visitas_config_al_editar();
drop function if exists public.visitas_franjas_validas(jsonb);
drop function if exists public.visitas_tipos_validos(jsonb);

drop policy if exists notificaciones_visitas_solo_seccion on public.notificaciones_dashboard;
-- seccion_aviso como la dejó RRSS (20261125100000).
create or replace function public.seccion_aviso(p_tipo text)
returns text language sql immutable set search_path = public
as $$
  select case
    when p_tipo like 'peticion\_%' then 'solo_super_admin'
    when p_tipo like 'facturas\_%' or p_tipo = 'subida_precio' then 'facturas'
    when p_tipo like 'presupuesto\_%' then 'presupuestos'
    when p_tipo like 'rrss\_%' then 'rrss'
    else 'dashboard'
  end
$$;

do $$
begin
  if to_regclass('public.avisos_telegram_config') is not null then
    update public.avisos_telegram_config
       set tipos_al_momento = array(select t from unnest(tipos_al_momento) t where t not in ('visita_nueva', 'visita_respuesta'));
  end if;
  if to_regclass('public.ia_funciones') is not null then
    update public.ia_funciones set activo = false where funcion = 'visitas-ia';
  end if;
end;
$$;
