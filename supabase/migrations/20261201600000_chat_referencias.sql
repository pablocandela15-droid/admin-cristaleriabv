-- Chat de Proyectos: búsqueda por referencia (código de artículo del proveedor) en los catálogos.
-- La búsqueda de texto normal parte los códigos («ES-0750/2013», «G800») y ordena por parecido;
-- aquí se busca el código tal cual, sin distinguir mayúsculas y sin tener en cuenta guiones, puntos,
-- barras ni espacios. Primero las páginas donde aparece como palabra suelta, luego las que lo contienen.
-- Devuelve un trozo del texto alrededor de donde aparece, para que la IA vea la fila de la tabla.

create or replace function public.chat_buscar_referencia(p_ref text, p_n integer default 6)
returns table (catalogo_id text, proveedor text, titulo text, url text, pagina integer, uso_interno boolean, texto text, exacta boolean)
language sql stable set search_path = public, extensions
as $$
  with n as (select regexp_replace(lower(left(coalesce(p_ref, ''), 60)), '[^a-z0-9]', '', 'g') as n),
       r as (select array_to_string(regexp_split_to_array(n, ''), '[^a-z0-9]{0,2}') as pat from n where char_length(n) >= 3),
       m as (
         select c.*, regexp_instr(lower(c.texto), r.pat) as pos,
                lower(c.texto) ~ ('(^|[^a-z0-9])' || r.pat || '($|[^a-z0-9])') as exacta
           from public.catalogos_paginas c, r
          where lower(c.texto) ~ r.pat
       )
  select m.catalogo_id, m.proveedor, m.titulo, m.url, m.pagina, m.uso_interno,
         substr(m.texto, greatest(m.pos - 1200, 1), 3500), m.exacta
    from m
   order by m.exacta desc, m.catalogo_id, m.pagina
   limit least(greatest(coalesce(p_n, 6), 1), 12)
$$;

comment on function public.chat_buscar_referencia(text, integer) is
  'Chat de Proyectos: páginas de catálogo que contienen un código de artículo (sin mayúsculas ni separadores).';

revoke all on function public.chat_buscar_referencia(text, integer) from public, anon, authenticated;
grant execute on function public.chat_buscar_referencia(text, integer) to service_role;
