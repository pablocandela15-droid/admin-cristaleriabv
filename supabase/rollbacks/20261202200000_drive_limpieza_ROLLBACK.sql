-- Vuelta atrás de 20261202200000_drive_limpieza.sql. NO devuelve en Drive lo ya movido:
-- antes, poner clase = 'devolver' en drive_inventario y esperar a que el cron lo devuelva.
drop table if exists public.correo_remitentes_excluidos;
drop table if exists public.drive_limpieza_carpetas;
drop index if exists public.idx_drive_inventario_por_mover;
alter table public.drive_inventario drop constraint if exists drive_inventario_destino_check;
alter table public.drive_inventario drop column if exists destino;
alter table public.drive_inventario drop column if exists movido_a;
alter table public.drive_inventario drop column if exists error_mov;
create or replace function public.correo_disparar()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secreto text;
begin
  if not exists (select 1 from public.correo_cuentas where activa)
     and not exists (select 1 from public.correo_adjuntos where estado = 'leyendo')
     and not exists (select 1 from public.drive_importaciones where estado in ('pendiente', 'leyendo')) then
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
