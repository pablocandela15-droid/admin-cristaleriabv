-- Vuelta atrás de 20261204200000_chat_facturas_inteligente.sql
-- Quita las búsquedas nuevas y sus índices y deja chat_buscar_facturas como en 20261201140000_proyectos_chat.sql.
-- Ojo: la Edge Function proyectos-chat de esta versión llama a las funciones nuevas; volver atrás también su código.
drop function if exists public.chat_buscar_proveedores(text, integer);
drop function if exists public.chat_resumen_facturas(text, text, text, text, date, date, integer);
drop function if exists public.chat_buscar_documentos(text, date, date, text, numeric, numeric, text, text, text, integer);

create or replace function public.chat_buscar_facturas(p_texto text default null, p_proveedor text default null,
                                                       p_desde date default null, p_hasta date default null, p_n integer default 40)
returns table (factura_id bigint, fecha date, proveedor text, numero text, producto text, cantidad numeric, unidad text,
               precio_unitario numeric, descuento_pct numeric, total_linea numeric, total_factura numeric)
language sql stable set search_path = public, extensions
as $$
  select f.id, f.fecha, coalesce(pr.nombre_comercial, pr.nombre, f.proveedor)::text, f.numero_documento::text, l.nombre::text,
         l.cantidad, l.unidad::text, l.precio_unitario, l.descuento_pct, l.total, f.total
    from public.facturas f
    join public.productos_factura l on l.factura_id = f.id
    left join public.proveedores pr on pr.id = f.proveedor_id
   where (p_desde is null or f.fecha >= p_desde)
     and (p_hasta is null or f.fecha <= p_hasta)
     and (nullif(btrim(coalesce(p_proveedor, '')), '') is null
          or public.texto_busqueda_compras(coalesce(pr.nombre_comercial, '') || ' ' || coalesce(pr.nombre, '') || ' ' || coalesce(f.proveedor, ''))
             like '%' || public.texto_busqueda_compras(p_proveedor) || '%')
     and (nullif(btrim(coalesce(p_texto, '')), '') is null
          or not exists (select 1 from unnest(string_to_array(public.texto_busqueda_compras(left(p_texto, 200)), ' ')) w
                          where char_length(w) >= 2 and l.nombre_busqueda not like '%' || w || '%'))
   order by f.fecha desc, f.id desc, l.orden nulls last, l.id
   limit least(greatest(coalesce(p_n, 40), 1), 100)
$$;
revoke all on function public.chat_buscar_facturas(text, text, date, date, integer) from public, anon, authenticated;
grant execute on function public.chat_buscar_facturas(text, text, date, date, integer) to service_role;

drop function if exists public.chat_buscar_lineas(text, text, text, date, date, numeric, numeric, text, integer);
drop function if exists public.chat_lineas_coincidentes(text, text);
drop function if exists public.chat_proveedores_coinciden(text);

drop index if exists public.productos_factura_nombre_trgm_idx;
drop index if exists public.productos_factura_compacto_trgm_idx;
drop index if exists public.facturas_numero_compacto_trgm_idx;
drop index if exists public.facturas_proveedor_fecha_idx;
drop index if exists public.facturas_total_idx;
drop index if exists public.proveedores_nombre_chat_trgm_idx;

drop function if exists public.chat_regex_palabra(text, boolean);
drop function if exists public.chat_palabra_parecida(text, text);
drop function if exists public.chat_palabras(text);
drop function if exists public.chat_sinonimos(text);
drop function if exists public.chat_nombre_proveedor(text);
drop function if exists public.chat_compacto(text);

update public.ia_funciones
   set descripcion = 'Chat de facturas y proyectos (Proyectos › Chat): busca en catálogos de proveedores, líneas de facturas y proyectos. '
                     'Hasta 5 llamadas de chat por pregunta. Clave OPENAI_API_KEY_CHAT.'
 where funcion = 'chat-facturas';
-- La extensión fuzzystrmatch se deja instalada (no molesta y otras cosas podrían usarla).
