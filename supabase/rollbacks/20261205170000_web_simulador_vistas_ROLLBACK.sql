-- ============================================================================
--  Vuelta atrás de 20261205170000_web_simulador_vistas.sql
-- ----------------------------------------------------------------------------
--  Quita las vistas por color del simulador. La web vuelve a enseñar solo las
--  fotos reales del catálogo (con el aviso del color). Las fotos del cubo
--  simulador-vistas se quedan (bórralas en Storage si hace falta: el cubo no
--  se puede borrar desde SQL con objetos dentro).
-- ============================================================================
drop function if exists public.web_simulador_vistas_lanzar(integer);
drop function if exists public.web_simulador_vista_guardar(text, text, text, integer, integer, text);
drop function if exists public.web_simulador_vista_reclamar(text, text, text);
drop table if exists public.web_simulador_vistas;

-- El tope de gasto vuelve a contar todo el gasto de web-simulador.
create or replace function public.web_simulador_gasto_mes()
returns numeric language plpgsql stable security definer set search_path = ''
as $$
declare
  v numeric := 0;
begin
  if to_regclass('public.ia_uso') is not null then
    execute 'select coalesce(sum(coste_usd), 0) from public.ia_uso where funcion = $1 and created_at >= $2'
      into v using 'web-simulador', public.web_simulador_inicio('month');
  end if;
  return coalesce(v, 0);
end;
$$;
