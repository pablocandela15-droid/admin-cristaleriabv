-- Vuelta atrás de 20261201400000_correo_facturas.sql (Facturas › Correo).
-- Borra las cuentas de correo, sus contraseñas cifradas y el registro de adjuntos. Las facturas leídas y los ficheros
-- ya guardados en Google Drive NO se tocan.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname = 'correo-facturas';
  end if;
end;
$$;
drop function if exists public.correo_disparar();
drop function if exists public.correo_reclamar_cuenta(uuid, integer);
drop table if exists public.correo_adjuntos;
drop table if exists public.correo_cuentas_secretos;
drop table if exists public.correo_cuentas;
drop function if exists public.correo_tocar_updated_at();
