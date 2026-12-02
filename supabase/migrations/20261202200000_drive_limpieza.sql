-- ============================================================================
--  Facturas › Drive: apartar lo que no es factura (sin IA)
-- ----------------------------------------------------------------------------
--  Tras inventariar una carpeta (drive_inventario), se decide con SQL qué
--  apartar poniendo `destino` (p. ej. '_NO_FACTURAS', '_CATALOGOS_Y_TARIFAS').
--  La Edge Function correo-facturas (limpiar-drive.ts) lo MUEVE en Drive a esa
--  carpeta, creada junto a la inventariada, sin borrar nada:
--    · movido_at / movido_a = cuándo y a qué carpeta se movió.
--    · clase = 'devolver' → vuelve a su carpeta original (padre).
--    · error_mov = por qué no se pudo mover (no se reintenta).
--  drive_limpieza_carpetas guarda las carpetas destino creadas (una por
--  destino y una por cada subcarpeta de origen), para no duplicarlas.
--  Vuelta atrás: supabase/rollbacks/20261202200000_drive_limpieza_ROLLBACK.sql
-- ============================================================================
alter table public.drive_inventario add column if not exists destino text;
alter table public.drive_inventario add column if not exists movido_a text;
alter table public.drive_inventario add column if not exists error_mov text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'drive_inventario_destino_check') then
    alter table public.drive_inventario add constraint drive_inventario_destino_check
      check (destino is null or destino ~ '^_[A-Z0-9_]{3,60}$');
  end if;
end;
$$;
comment on column public.drive_inventario.destino is
  'Carpeta a la que se aparta (junto a la inventariada): _NO_FACTURAS, _CATALOGOS_Y_TARIFAS… null = se queda.';
comment on column public.drive_inventario.movido_a is 'Id de la carpeta de Drive a la que se movió (para devolverlo).';
comment on column public.drive_inventario.error_mov is 'Por qué no se pudo mover o devolver.';
create index if not exists idx_drive_inventario_por_mover on public.drive_inventario (padre)
  where destino is not null and movido_at is null and error_mov is null;

create table if not exists public.drive_limpieza_carpetas (
  clave       text primary key check (length(clave) between 10 and 500),
  carpeta_id  text not null check (carpeta_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  created_at  timestamptz not null default now()
);
comment on table public.drive_limpieza_carpetas is
  'Carpetas de Drive creadas al apartar lo que no es factura. clave = <carpeta inventariada>:<destino>[:<subcarpeta de origen>].';
alter table public.drive_limpieza_carpetas enable row level security;
revoke all on table public.drive_limpieza_carpetas from public, anon, authenticated;
grant all on table public.drive_limpieza_carpetas to service_role;
drop trigger if exists trg_auditoria on public.drive_limpieza_carpetas;

-- El cron también llama mientras quede algo por mover o devolver.
create or replace function public.correo_disparar()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secreto text;
begin
  if not exists (select 1 from public.correo_cuentas where activa)
     and not exists (select 1 from public.correo_adjuntos where estado = 'leyendo')
     and not exists (select 1 from public.drive_importaciones where estado in ('pendiente', 'leyendo'))
     and not exists (select 1 from public.drive_inventario
                      where error_mov is null
                        and ((destino is not null and movido_at is null) or (clase = 'devolver' and movido_at is not null))) then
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
comment on function public.correo_disparar() is
  'Cron correo-facturas (cada 5 min): POST a la Edge Function con x-ocr-secret. Sin cuentas activas, adjuntos '
  'pendientes, importaciones de Drive en marcha ni nada por apartar no llama. Sin project_url u ocr_trabajos_secret en Vault devuelve sin_vault.';

-- ============================================================================
--  Remitentes que el lector del correo no mira (avisos de Google, ChatGPT…)
-- ----------------------------------------------------------------------------
--  patron = una dirección (avisos@x.com), un dominio (google.com, que cubre
--  también sus subdominios) o @dominio. Se edita desde el panel con «Editar»
--  en Facturas; la Edge Function lo lee al empezar cada vuelta.
-- ============================================================================
create table if not exists public.correo_remitentes_excluidos (
  id          uuid primary key default gen_random_uuid(),
  patron      text not null unique check (patron = lower(patron) and patron ~ '^@?[a-z0-9._+-]+(@[a-z0-9.-]+)?$' and length(patron) between 3 and 200),
  creado_por  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
comment on table public.correo_remitentes_excluidos is
  'Remitentes cuyos correos no lee correo-facturas: dirección, dominio (con subdominios) o @dominio.';
insert into public.correo_remitentes_excluidos (patron, creado_por)
  values ('google.com', null), ('openai.com', null), ('chatgpt.com', null)
  on conflict (patron) do nothing;
alter table public.correo_remitentes_excluidos enable row level security;
revoke all on table public.correo_remitentes_excluidos from public, anon, authenticated;
grant all on table public.correo_remitentes_excluidos to service_role;
drop trigger if exists trg_auditoria on public.correo_remitentes_excluidos;
grant select, delete on table public.correo_remitentes_excluidos to authenticated;
grant insert (patron) on table public.correo_remitentes_excluidos to authenticated;
drop policy if exists "acceso_panel_no_bloqueado" on public.correo_remitentes_excluidos;
create policy "acceso_panel_no_bloqueado" on public.correo_remitentes_excluidos as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists correo_remitentes_excluidos_editar on public.correo_remitentes_excluidos;
create policy correo_remitentes_excluidos_editar on public.correo_remitentes_excluidos for all to authenticated
  using ((select public.can_edit_section('facturas'))) with check ((select public.can_edit_section('facturas')));
