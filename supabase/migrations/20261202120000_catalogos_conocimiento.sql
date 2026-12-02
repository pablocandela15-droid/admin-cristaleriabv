-- Chat de Proyectos › Conocimiento: lista de proveedores y catálogos que conoce el chat, e importación de textos
-- desde el panel. Las tarifas con precios propios NO se suben al repositorio (es público): se importan aquí.
--
--   chat_catalogos_resumen()                 → un renglón por catálogo (proveedor, título, enlace, páginas, uso interno)
--   chat_catalogos_importar(catálogo jsonb)  → sustituye las páginas de un catálogo (quien puede editar Proyectos)
--   chat_catalogos_quitar(id)                → borra un catálogo (quien puede editar Proyectos)

-- Fuera de la auditoría: son textos largos que se cargan a cientos de páginas de golpe.
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid) from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in ('instalar_auditoria_panel', 'fn_audit_nueva_tabla')
  loop
    if position('''catalogos_paginas''' in v_def) = 0 and position('''chat_conversaciones'')' in v_def) > 0 then
      execute replace(v_def, '''chat_conversaciones'')', '''chat_conversaciones'',''catalogos_paginas'')');
    end if;
  end loop;
end;
$$;
drop trigger if exists trg_auditoria on public.catalogos_paginas;

create or replace function public.chat_catalogos_resumen()
returns table (catalogo_id text, proveedor text, titulo text, url text, uso_interno boolean, paginas integer, actualizado timestamptz)
language sql stable set search_path = public
as $$
  -- security invoker: la RLS de catalogos_paginas decide quién ve qué.
  select c.catalogo_id, min(c.proveedor), min(c.titulo), min(c.url), bool_or(c.uso_interno), count(*)::int, max(c.creado_en)
    from public.catalogos_paginas c
   group by c.catalogo_id
   order by min(c.proveedor), min(c.titulo)
$$;

create or replace function public.chat_catalogos_importar(p_catalogo jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id text := p_catalogo->>'catalogo_id';
  v_n integer;
begin
  if not (select public.can_edit_section('proyectos')) or not (select private.sesion_panel_permitida()) then
    raise exception 'Hace falta poder editar Proyectos para importar catálogos' using errcode = '42501';
  end if;
  if v_id is null or v_id !~ '^[a-z0-9][a-z0-9-]{1,120}$' then
    raise exception 'Identificador de catálogo no válido: %', coalesce(v_id, '(vacío)') using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_catalogo->>'proveedor', '')), '') is null or nullif(btrim(coalesce(p_catalogo->>'titulo', '')), '') is null then
    raise exception 'Falta el proveedor o el título' using errcode = '22023';
  end if;
  if jsonb_typeof(p_catalogo->'paginas') <> 'array' or jsonb_array_length(p_catalogo->'paginas') = 0 or jsonb_array_length(p_catalogo->'paginas') > 2000 then
    raise exception 'El catálogo necesita entre 1 y 2000 páginas' using errcode = '22023';
  end if;

  delete from public.catalogos_paginas where catalogo_id = v_id;
  insert into public.catalogos_paginas (catalogo_id, proveedor, titulo, url, pagina, texto, uso_interno)
  select v_id, left(btrim(p_catalogo->>'proveedor'), 120), left(btrim(p_catalogo->>'titulo'), 250),
         nullif(left(btrim(coalesce(p_catalogo->>'url', '')), 1000), ''),
         (p->>'pagina')::int, left(p->>'texto', 60000), coalesce((p_catalogo->>'uso_interno')::boolean, false)
    from jsonb_array_elements(p_catalogo->'paginas') p
   where (p->>'pagina') ~ '^[0-9]{1,5}$' and nullif(btrim(coalesce(p->>'texto', '')), '') is not null
  on conflict (catalogo_id, pagina) do update set texto = excluded.texto;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.chat_catalogos_quitar(p_catalogo_id text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  if not (select public.can_edit_section('proyectos')) or not (select private.sesion_panel_permitida()) then
    raise exception 'Hace falta poder editar Proyectos para quitar catálogos' using errcode = '42501';
  end if;
  delete from public.catalogos_paginas where catalogo_id = p_catalogo_id;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.chat_catalogos_resumen() from public, anon;
revoke all on function public.chat_catalogos_importar(jsonb) from public, anon;
revoke all on function public.chat_catalogos_quitar(text) from public, anon;
grant execute on function public.chat_catalogos_resumen() to authenticated, service_role;
grant execute on function public.chat_catalogos_importar(jsonb) to authenticated, service_role;
grant execute on function public.chat_catalogos_quitar(text) to authenticated, service_role;
