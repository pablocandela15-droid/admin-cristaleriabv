-- Vuelta atrás de 20261215180000_ventas_codigo_cliente_9xxxx.sql: el código automático de cliente vuelve a ser el
-- mayor + 1 (la función como en 20261215160000_ventas_codigos_automaticos.sql). Los códigos ya puestos se quedan.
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
