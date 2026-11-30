-- ============================================================================
--  Vuelta atrás de 20261130100000_web_asistente.sql (Web › Asistente)
-- ----------------------------------------------------------------------------
--  Quita los ajustes y el registro del asistente con IA. La web sigue
--  funcionando: sin la función ni las tablas responde en local con las FAQ.
--  El gasto ya registrado en ia_uso (función «web-chat») se conserva.
--  Después, borrar la Edge Function: supabase functions delete web-chat.
-- ============================================================================

drop function if exists public.web_asistente_resumen();
drop function if exists public.web_asistente_marcar(bigint, text);
drop function if exists public.web_asistente_reservar(text, boolean);
drop function if exists public.web_asistente_gasto_mes();
drop table if exists public.web_asistente_peticiones;
drop table if exists public.web_asistente;
drop function if exists public.web_asistente_al_editar();
drop function if exists public.web_asistente_inicio(text);

do $$
begin
  if to_regclass('public.ia_funciones') is not null then
    update public.ia_funciones set activo = false where funcion = 'web-chat';
  end if;
end;
$$;
