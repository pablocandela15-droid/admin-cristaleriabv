-- ============================================================================
--  Vuelta atrás de 20261204200000_web_simulador.sql
-- ----------------------------------------------------------------------------
--  Quita el simulador «Así quedará tu baño»: ajustes, peticiones y funciones.
--  La web deja de ofrecerlo en cuanto la función web-simulador no responde o
--  dice apagado. Se conservan las filas de ia_uso (gasto ya hecho) y las
--  tarifas de ia_precios (no molestan y sirven a otras funciones).
-- ============================================================================

drop function if exists public.web_simulador_resumen();
drop function if exists public.web_simulador_marcar(bigint, text);
drop function if exists public.web_simulador_reservar(text, boolean);
drop function if exists public.web_simulador_estado();
drop function if exists public.web_simulador_gasto_mes();
drop table if exists public.web_simulador_peticiones;
drop table if exists public.web_simulador;
drop function if exists public.web_simulador_al_editar();
drop function if exists public.web_simulador_inicio(text);

do $$
begin
  if to_regclass('public.ia_funciones') is not null then
    execute $q$ update public.ia_funciones set activo = false where funcion = 'web-simulador' $q$;
  end if;
end;
$$;
