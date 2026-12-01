-- ============================================================================
--  Facturas › Importar desde Drive: leer todas las facturas de una carpeta
-- ----------------------------------------------------------------------------
--  En Facturas › Correo y Drive se pega el enlace de una carpeta de Google
--  Drive. La Edge Function `correo-facturas` la recorre (con sus subcarpetas)
--  en tandas, pasa cada PDF o foto por el OCR a nombre de quien la pidió y, al
--  terminar, guarda una COPIA en FACTURAS / <Proveedor> / AAAA-MM Mes, igual
--  que los adjuntos del correo. La carpeta original no se toca.
--
--  · drive_importaciones  cada carpeta pedida: su cola (subcarpetas por mirar
--                         y ficheros por leer) y cuántos lleva.
--  · correo_adjuntos      gana `origen` ('correo' | 'drive'), `importacion_id`
--                         y `drive_origen_id` (el fichero de origen: cada uno
--                         se importa una sola vez). `uid` pasa a admitir null.
--  · correo_disparar()    el cron también llama si hay importaciones en marcha.
--  Lectura en el panel: «Editar» en Facturas. Vuelta atrás:
--  supabase/rollbacks/20261201500000_importar_drive_ROLLBACK.sql
-- ============================================================================

create table if not exists public.drive_importaciones (
  id           uuid primary key default gen_random_uuid(),
  carpeta_id   text not null check (carpeta_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  nombre       text not null check (length(nombre) between 1 and 300),
  creado_por   uuid references auth.users(id) on delete set null,
  estado       text not null default 'pendiente' check (estado in ('pendiente', 'leyendo', 'terminada', 'error', 'cancelada')),
  carpetas     jsonb not null default '[]'::jsonb check (jsonb_typeof(carpetas) = 'array'),
  ficheros     jsonb not null default '[]'::jsonb check (jsonb_typeof(ficheros) = 'array'),
  carpetas_vistas integer not null default 0 check (carpetas_vistas >= 0),
  encontrados  integer not null default 0 check (encontrados >= 0),
  leidos       integer not null default 0 check (leidos >= 0),
  repetidos    integer not null default 0 check (repetidos >= 0),
  saltados     integer not null default 0 check (saltados >= 0),
  errores      integer not null default 0 check (errores >= 0),
  ultimo_error text check (ultimo_error is null or length(ultimo_error) <= 500),
  lease_hasta  timestamptz,
  terminada_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table public.drive_importaciones is
  'Carpetas de Google Drive cuyas facturas se importan al OCR. carpetas/ficheros = lo que queda por mirar/leer. '
  'Escribe solo la Edge Function correo-facturas. creado_por = a nombre de quién se suben al OCR.';
create index if not exists idx_drive_importaciones_activas on public.drive_importaciones (created_at)
  where estado in ('pendiente', 'leyendo');
create index if not exists idx_drive_importaciones_recientes on public.drive_importaciones (created_at desc);

alter table public.correo_adjuntos add column if not exists origen text not null default 'correo';
alter table public.correo_adjuntos add column if not exists importacion_id uuid;
alter table public.correo_adjuntos add column if not exists drive_origen_id text;
alter table public.correo_adjuntos alter column uid drop not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'correo_adjuntos_origen_check') then
    alter table public.correo_adjuntos add constraint correo_adjuntos_origen_check check (origen in ('correo', 'drive'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'correo_adjuntos_drive_origen_check') then
    alter table public.correo_adjuntos add constraint correo_adjuntos_drive_origen_check
      check (drive_origen_id is null or drive_origen_id ~ '^[A-Za-z0-9_-]{10,200}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'correo_adjuntos_uid_check') then
    alter table public.correo_adjuntos add constraint correo_adjuntos_uid_check check (origen = 'drive' or uid is not null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'correo_adjuntos_importacion_fk') then
    alter table public.correo_adjuntos add constraint correo_adjuntos_importacion_fk
      foreign key (importacion_id) references public.drive_importaciones(id) on delete set null;
  end if;
end;
$$;
create unique index if not exists uq_correo_adjuntos_drive_origen on public.correo_adjuntos (drive_origen_id)
  where drive_origen_id is not null;
create index if not exists idx_correo_adjuntos_importacion on public.correo_adjuntos (importacion_id)
  where importacion_id is not null;

drop trigger if exists trg_drive_importaciones_updated on public.drive_importaciones;
create trigger trg_drive_importaciones_updated before update on public.drive_importaciones
  for each row execute function public.correo_tocar_updated_at();

-- ─── Reclamar una importación (una tanda a la vez por carpeta) ──────────────
create or replace function public.drive_reclamar_importacion(p_id uuid, p_seg integer default 240)
returns setof public.drive_importaciones
language sql security definer set search_path = ''
as $$
  update public.drive_importaciones i
     set lease_hasta = now() + make_interval(secs => greatest(30, least(p_seg, 900))),
         estado = 'leyendo'
   where i.id = p_id and i.estado in ('pendiente', 'leyendo') and (i.lease_hasta is null or i.lease_hasta < now())
  returning i.*;
$$;
comment on function public.drive_reclamar_importacion(uuid, integer) is
  'Marca la importación como «leyéndose» unos minutos si nadie la está leyendo. Sin filas: ya la lee otro o terminó.';

-- ─── El cron también llama si hay importaciones en marcha ───────────────────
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
comment on function public.correo_disparar() is
  'Cron correo-facturas (cada 5 min): POST a la Edge Function con x-ocr-secret. Sin cuentas activas, adjuntos '
  'pendientes ni importaciones de Drive en marcha no llama. Sin project_url u ocr_trabajos_secret en Vault devuelve sin_vault.';

-- ─── Permisos ───────────────────────────────────────────────────────────────
alter table public.drive_importaciones enable row level security;
revoke all on table public.drive_importaciones from public, anon, authenticated;
grant all on table public.drive_importaciones to service_role;
drop policy if exists "acceso_panel_no_bloqueado" on public.drive_importaciones;
create policy "acceso_panel_no_bloqueado" on public.drive_importaciones as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists drive_importaciones_lectura on public.drive_importaciones;
create policy drive_importaciones_lectura on public.drive_importaciones for select to authenticated
  using ((select public.can_edit_section('facturas')));
-- El panel ve el avance, no la cola (ids de Drive) entera.
grant select (id, carpeta_id, nombre, creado_por, estado, carpetas_vistas, encontrados, leidos, repetidos, saltados, errores,
              ultimo_error, terminada_at, created_at, updated_at)
  on table public.drive_importaciones to authenticated;

revoke all on function public.drive_reclamar_importacion(uuid, integer) from public, anon, authenticated;
revoke all on function public.correo_disparar() from public, anon, authenticated;
grant execute on function public.drive_reclamar_importacion(uuid, integer) to service_role;
grant execute on function public.correo_disparar() to service_role;

-- Fuera de la auditoría: lo escribe la tarea cada 5 minutos.
drop trigger if exists trg_auditoria on public.drive_importaciones;
