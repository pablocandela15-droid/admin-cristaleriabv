-- Fotos de páginas de catálogo para el chat de Proyectos (caché de 1 hora).
-- El navegador pinta la página del PDF (pasarela catalogo-pdf + pdf.js) y la guarda aquí para no repintarla.
-- Nombre: <catalogo_id>--p<página>--<huella de lo resaltado>.png, en la raíz del cubo.
-- Pasada 1 hora se considera caducada: se vuelve a pintar (se sobrescribe) y quien guarda una foto borra las caducadas.
-- Lo usa quien ve Proyectos o Facturas (como el chat).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('chat-fotos', 'chat-fotos', false, 5242880, array['image/png'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                   allowed_mime_types = excluded.allowed_mime_types;
  end if;
end;
$$;

create or replace function public.chat_foto_ruta_valida(p_nombre text)
returns boolean language sql immutable set search_path = ''
as $$ select coalesce(p_nombre ~ '^[a-z0-9][a-z0-9-]{1,120}--p[0-9]{1,4}--[a-z0-9]{1,16}\.png$', false) $$;

create or replace function public.chat_fotos_permitido()
returns boolean language sql stable set search_path = ''
as $$
  select (coalesce(public.can_read_section('proyectos'), false) or coalesce(public.can_read_section('facturas'), false))
     and coalesce(private.sesion_panel_permitida(), false)
$$;

do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists chat_fotos_select on storage.objects';
    execute $p$create policy chat_fotos_select on storage.objects for select to authenticated
      using (bucket_id = 'chat-fotos' and (select public.chat_fotos_permitido()))$p$;
    execute 'drop policy if exists chat_fotos_insert on storage.objects';
    execute $p$create policy chat_fotos_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'chat-fotos' and (select public.chat_fotos_permitido()) and public.chat_foto_ruta_valida(name))$p$;
    execute 'drop policy if exists chat_fotos_update on storage.objects';
    execute $p$create policy chat_fotos_update on storage.objects for update to authenticated
      using (bucket_id = 'chat-fotos' and (select public.chat_fotos_permitido()))
      with check (bucket_id = 'chat-fotos' and (select public.chat_fotos_permitido()) and public.chat_foto_ruta_valida(name))$p$;
    execute 'drop policy if exists chat_fotos_delete on storage.objects';
    execute $p$create policy chat_fotos_delete on storage.objects for delete to authenticated
      using (bucket_id = 'chat-fotos' and (select public.chat_fotos_permitido()) and created_at < now() - interval '1 hour')$p$;
  end if;
end;
$$;
