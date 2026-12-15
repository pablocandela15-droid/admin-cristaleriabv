-- ============================================================================
-- Ventas: el código automático de cliente es 9XXXX — 15/12/2026
-- ----------------------------------------------------------------------------
-- Antes: un cliente nuevo con el código vacío cogía el mayor código de cliente + 1.
-- Ahora: coge el siguiente de la serie 9XXXX (de 90001 a 99999): el mayor código que ya esté entre 90000 y 99999,
--   + 1, o 90001 si aún no hay ninguno. Los códigos de fuera de esa serie (los de Factusol, los puestos a mano) no
--   cuentan. Con la serie llena, pide ponerlo a mano. Artículos, igual que antes.
-- Vuelta atrás: supabase/rollbacks/20261215180000_ventas_codigo_cliente_9xxxx_ROLLBACK.sql
-- ============================================================================
create or replace function public.ventas_siguiente_codigo(p_que text)
returns text language plpgsql stable security definer set search_path = public
as $$
declare
  v_cliente integer;
begin
  if not coalesce(public.can_read_section('ventas') and (select private.sesion_panel_permitida()), false) then
    raise exception 'ventas_sin_permiso: hace falta «Ver» en Ventas' using errcode = '42501';
  end if;
  if p_que = 'cliente' then
    select coalesce(max(codigo), 90000) + 1 into v_cliente from public.clientes where codigo between 90000 and 99999;
    if v_cliente > 99999 then
      raise exception 'ventas_codigos_agotados: ya están usados todos los códigos 9XXXX; pon el código a mano' using errcode = '22023';
    end if;
    return v_cliente::text;
  elsif p_que = 'articulo' then
    return (select (coalesce(max(codigo::numeric), 0) + 1)::text from public.ventas_articulos where codigo ~ '^[0-9]{1,29}$');
  end if;
  raise exception 'ventas_codigo_tipo: solo hay códigos automáticos de «cliente» y de «articulo»' using errcode = '22023';
end;
$$;
comment on function public.ventas_siguiente_codigo(text) is
  'Siguiente código libre de cliente (serie 9XXXX: 90001…99999) o de artículo (mayor código solo de números + 1) para darlos de alta en Ventas.';
revoke all on function public.ventas_siguiente_codigo(text) from public, anon;
grant execute on function public.ventas_siguiente_codigo(text) to authenticated, service_role;
