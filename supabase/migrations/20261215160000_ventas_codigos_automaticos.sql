-- ============================================================================
-- Ventas: código de cliente y de artículo puesto a mano o automático — 15/12/2026
-- ----------------------------------------------------------------------------
-- Antes: el código de cliente solo lo traía Factusol (los creados en el panel se quedaban sin código) y el de
--   artículo había que teclearlo siempre.
-- Ahora: al crear un cliente o un artículo se puede poner el código o dejarlo vacío para que salga el siguiente
--   libre. Esta función da ese siguiente: el mayor código de cliente + 1 y, en artículos, el mayor código que sea
--   solo números + 1 (los códigos con letras no cuentan). Necesita «Ver» en Ventas; no cambia nada.
-- Vuelta atrás: supabase/rollbacks/20261215160000_ventas_codigos_automaticos_ROLLBACK.sql
-- ============================================================================
create or replace function public.ventas_siguiente_codigo(p_que text)
returns text language plpgsql stable security definer set search_path = public
as $$
begin
  if not coalesce(public.can_read_section('ventas') and (select private.sesion_panel_permitida()), false) then
    raise exception 'ventas_sin_permiso: hace falta «Ver» en Ventas' using errcode = '42501';
  end if;
  if p_que = 'cliente' then
    return (select (coalesce(max(codigo), 0) + 1)::text from public.clientes);
  elsif p_que = 'articulo' then
    return (select (coalesce(max(codigo::numeric), 0) + 1)::text from public.ventas_articulos where codigo ~ '^[0-9]{1,29}$');
  end if;
  raise exception 'ventas_codigo_tipo: solo hay códigos automáticos de «cliente» y de «articulo»' using errcode = '22023';
end;
$$;
comment on function public.ventas_siguiente_codigo(text) is
  'Siguiente código libre de cliente (mayor + 1) o de artículo (mayor código solo de números + 1) para darlos de alta en Ventas.';
revoke all on function public.ventas_siguiente_codigo(text) from public, anon;
grant execute on function public.ventas_siguiente_codigo(text) to authenticated, service_role;

comment on column public.clientes.codigo is
  'Código de cliente: el de Factusol (CODCLI) en los importados; en los del panel, el que se pone al crearlo o el siguiente libre.';
