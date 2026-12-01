-- ============================================================================
--  Facturas › Correo: leer las facturas que llegan por correo
-- ----------------------------------------------------------------------------
--  Varias cuentas de correo (Gmail con contraseña de aplicación o de dominio
--  propio, por IMAP). Cada 5 minutos la Edge Function `correo-facturas` mira
--  los correos nuevos; si el asunto o el texto dicen «adjunto», «adjuntado» o
--  «factura», pasa sus adjuntos (PDF o imagen) por el OCR de Facturas y, al
--  terminar, guarda el original en Google Drive en
--  FACTURAS / <Proveedor> / AAAA-MM Mes / <archivo> (como en el restaurante).
--
--  · correo_cuentas           lo que ve el panel (sin contraseña). Solo escribe
--                             la Edge Function (service role).
--  · correo_cuentas_secretos  la contraseña CIFRADA (AES-GCM, la clave vive en
--                             los secretos de las funciones). Solo service role.
--  · correo_adjuntos          cada adjunto leído: de qué correo, su trabajo de
--                             OCR, su factura y dónde quedó en Drive.
--  Lectura en el panel: «Editar» en Facturas. Vuelta atrás:
--  supabase/rollbacks/20261201400000_correo_facturas_ROLLBACK.sql
-- ============================================================================

create table if not exists public.correo_cuentas (
  id               uuid primary key default gen_random_uuid(),
  nombre           text not null check (length(btrim(nombre)) between 1 and 80),
  email            text not null check (length(email) between 3 and 254 and email ~ '^[^@\s]+@[^@\s]+$'),
  servidor         text not null check (servidor ~ '^[A-Za-z0-9.-]{3,253}$'),
  puerto           integer not null default 993 check (puerto between 1 and 65535),
  usuario          text not null check (length(usuario) between 1 and 254),
  carpeta          text not null default 'INBOX' check (length(carpeta) between 1 and 200),
  activa           boolean not null default true,
  creado_por       uuid references auth.users(id) on delete set null,
  uid_validity     bigint,
  ultimo_uid       bigint,
  revisado_at      timestamptz,
  ultimo_ok_at     timestamptz,
  ultimo_error     text check (ultimo_error is null or length(ultimo_error) <= 500),
  correos_revisados integer not null default 0 check (correos_revisados >= 0),
  adjuntos_leidos  integer not null default 0 check (adjuntos_leidos >= 0),
  lease_hasta      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table public.correo_cuentas is
  'Cuentas de correo (IMAP) de las que se leen las facturas. Sin contraseña (va cifrada en correo_cuentas_secretos). '
  'Escribe solo la Edge Function correo-facturas. creado_por = a nombre de quién se suben las facturas al OCR.';
create unique index if not exists uq_correo_cuentas_email_carpeta on public.correo_cuentas (lower(email), carpeta);

create table if not exists public.correo_cuentas_secretos (
  cuenta_id   uuid primary key references public.correo_cuentas(id) on delete cascade,
  contrasena  text not null check (char_length(contrasena) <= 4000 and contrasena ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  updated_at  timestamptz not null default now()
);
comment on table public.correo_cuentas_secretos is
  'Contraseña de cada cuenta de correo, CIFRADA (formato v1.<iv>.<datos>). Solo service role: ni el panel ni la clave '
  'pública la leen. Fuera de la auditoría.';

create table if not exists public.correo_adjuntos (
  id           bigint generated always as identity primary key,
  cuenta_id    uuid references public.correo_cuentas(id) on delete set null,
  uid_validity bigint,
  uid          bigint not null,
  message_id   text check (message_id is null or length(message_id) <= 500),
  remitente    text check (remitente is null or length(remitente) <= 300),
  asunto       text check (asunto is null or length(asunto) <= 500),
  recibido_at  timestamptz not null default now(),
  palabra      text check (palabra is null or length(palabra) <= 40),
  nombre       text not null check (length(nombre) between 1 and 200),
  mime         text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  bytes        integer not null check (bytes > 0),
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  estado       text not null default 'leyendo' check (estado in ('leyendo', 'guardado', 'repetido', 'error')),
  trabajo_id   uuid references public.ocr_trabajos(id) on delete set null,
  factura_id   bigint references public.facturas(id) on delete set null,
  drive_id     text check (drive_id is null or drive_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  drive_ruta   text check (drive_ruta is null or length(drive_ruta) <= 600),
  copia_path   text check (copia_path is null or (copia_path like 'correo/%' and length(copia_path) <= 300)),
  error        text check (error is null or length(error) <= 500),
  intentos     smallint not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table public.correo_adjuntos is
  'Adjuntos leídos de los correos: su trabajo de OCR (ocr_trabajos), la factura que salió y dónde se guardó en Drive. '
  'estado: leyendo (OCR en marcha o falta Drive), guardado (en Drive), repetido (el mismo fichero ya había llegado), error.';
create unique index if not exists uq_correo_adjuntos_mensaje
  on public.correo_adjuntos (cuenta_id, coalesce(uid_validity, 0), uid, sha256);
create index if not exists idx_correo_adjuntos_sha on public.correo_adjuntos (sha256);
create index if not exists idx_correo_adjuntos_pendientes on public.correo_adjuntos (created_at) where estado = 'leyendo';
create index if not exists idx_correo_adjuntos_recientes on public.correo_adjuntos (created_at desc);
create index if not exists idx_correo_adjuntos_trabajo on public.correo_adjuntos (trabajo_id) where trabajo_id is not null;

-- updated_at
create or replace function public.correo_tocar_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_correo_cuentas_updated on public.correo_cuentas;
create trigger trg_correo_cuentas_updated before update on public.correo_cuentas
  for each row execute function public.correo_tocar_updated_at();
drop trigger if exists trg_correo_adjuntos_updated on public.correo_adjuntos;
create trigger trg_correo_adjuntos_updated before update on public.correo_adjuntos
  for each row execute function public.correo_tocar_updated_at();

-- ─── Reclamar una cuenta para revisarla (una revisión a la vez por cuenta) ──
create or replace function public.correo_reclamar_cuenta(p_id uuid, p_seg integer default 240)
returns setof public.correo_cuentas
language sql security definer set search_path = ''
as $$
  update public.correo_cuentas c
     set lease_hasta = now() + make_interval(secs => greatest(30, least(p_seg, 900)))
   where c.id = p_id and c.activa and (c.lease_hasta is null or c.lease_hasta < now())
  returning c.*;
$$;
comment on function public.correo_reclamar_cuenta(uuid, integer) is
  'Marca la cuenta como «revisándose» unos minutos si nadie la está revisando. Sin filas: ya la revisa otro.';

-- ─── La tarea programada: llama a la Edge Function con el secreto de Vault ──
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
comment on function public.correo_disparar() is
  'Cron correo-facturas (cada 5 min): POST a la Edge Function con x-ocr-secret. Sin cuentas activas ni adjuntos '
  'pendientes no llama. Sin project_url u ocr_trabajos_secret en Vault devuelve sin_vault.';

-- ─── Permisos ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['correo_cuentas', 'correo_cuentas_secretos', 'correo_adjuntos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  -- El panel solo LEE las cuentas (sin contraseña) y los adjuntos, con «Editar» en Facturas.
  foreach t in array array['correo_cuentas', 'correo_adjuntos'] loop
    execute format('drop policy if exists "acceso_panel_no_bloqueado" on public.%I', t);
    execute format('create policy "acceso_panel_no_bloqueado" on public.%I as restrictive for all to authenticated
                      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()))', t);
    execute format('drop policy if exists %I on public.%I', t || '_lectura', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_edit_section(''facturas'')))',
                   t || '_lectura', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end;
$$;

revoke all on function public.correo_tocar_updated_at() from public, anon, authenticated;
revoke all on function public.correo_reclamar_cuenta(uuid, integer) from public, anon, authenticated;
revoke all on function public.correo_disparar() from public, anon, authenticated;
grant execute on function public.correo_reclamar_cuenta(uuid, integer) to service_role;
grant execute on function public.correo_disparar() to service_role;

-- Fuera de la auditoría: la contraseña cifrada y lo que escribe la tarea cada 5 minutos.
drop trigger if exists trg_auditoria on public.correo_cuentas_secretos;
drop trigger if exists trg_auditoria on public.correo_cuentas;
drop trigger if exists trg_auditoria on public.correo_adjuntos;

-- ─── Tarea programada ───────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname = 'correo-facturas';
    perform cron.schedule('correo-facturas', '*/5 * * * *', $cron$ select public.correo_disparar(); $cron$);
  else
    raise notice 'Sin pg_cron: la tarea correo-facturas NO se ha instalado.';
  end if;
end;
$$;
