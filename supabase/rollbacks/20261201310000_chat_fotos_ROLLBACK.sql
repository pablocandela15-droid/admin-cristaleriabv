-- Vuelta atrás de 20261201310000_chat_fotos.sql. El cubo se vacía antes desde el panel de Supabase (Storage) si tiene fotos.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists chat_fotos_select on storage.objects';
    execute 'drop policy if exists chat_fotos_insert on storage.objects';
    execute 'drop policy if exists chat_fotos_update on storage.objects';
    execute 'drop policy if exists chat_fotos_delete on storage.objects';
  end if;
  if to_regclass('storage.buckets') is not null then
    delete from storage.buckets where id = 'chat-fotos' and not exists (select 1 from storage.objects where bucket_id = 'chat-fotos');
  end if;
end;
$$;
drop function if exists public.chat_fotos_permitido();
drop function if exists public.chat_foto_ruta_valida(text);
