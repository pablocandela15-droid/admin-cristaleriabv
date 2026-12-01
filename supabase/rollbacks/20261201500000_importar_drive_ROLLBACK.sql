-- Vuelta atrás de 20261201500000_importar_drive.sql (Facturas › Importar desde Drive).
-- Borra las importaciones y el registro de los ficheros importados de Drive. Las facturas leídas, los ficheros de la
-- carpeta original y las copias ya guardadas en FACTURAS NO se tocan. Deja correo_disparar() como estaba.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'correo_adjuntos' and column_name = 'origen') then
    delete from public.correo_adjuntos where origen = 'drive';
  end if;
end;
$$;
drop index if exists public.uq_correo_adjuntos_drive_origen;
drop index if exists public.idx_correo_adjuntos_importacion;
alter table public.correo_adjuntos drop constraint if exists correo_adjuntos_importacion_fk;
alter table public.correo_adjuntos drop constraint if exists correo_adjuntos_uid_check;
alter table public.correo_adjuntos drop constraint if exists correo_adjuntos_drive_origen_check;
alter table public.correo_adjuntos drop constraint if exists correo_adjuntos_origen_check;
alter table public.correo_adjuntos drop column if exists drive_origen_id;
alter table public.correo_adjuntos drop column if exists importacion_id;
alter table public.correo_adjuntos drop column if exists origen;
alter table public.correo_adjuntos alter column uid set not null;
drop function if exists public.drive_reclamar_importacion(uuid, integer);
drop table if exists public.drive_importaciones;

create or replace function public.correo_disparar()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secreto text;
begin
  if not exists (select 1 from public.correo_cuentas where activa)
     and not exists (select 1 from public.correo_adjuntos where estado = 'leyendo') then
    return 'sin_cuentas';
  end if;
  if to_regclass('vault.decrypted_secrets') is null or not exists (select 1 from pg_namespace where nspname = 'net') then
    return 'sin_vault';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''project_url'' limit 1' into v_url;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''ocr_trabajos_secret'' limit 1' into v_secreto;
  if coalesce(v_url, '') = '' or coalesce(v_secreto, '') = '' then
    return 'sin_vault';
  end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 150000)'
    using rtrim(v_url, '/') || '/functions/v1/correo-facturas',
          jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
          jsonb_build_object('modo', 'revisar');
  return 'llamada';
end;
$$;
revoke all on function public.correo_disparar() from public, anon, authenticated;
grant execute on function public.correo_disparar() to service_role;
