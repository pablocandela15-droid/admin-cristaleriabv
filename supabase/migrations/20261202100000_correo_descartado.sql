-- ============================================================================
--  Facturas › Correo y Drive: estado «descartado»
-- ----------------------------------------------------------------------------
--  Lo que el OCR dice que NO es una factura de proveedor (publicidad,
--  promociones, presupuestos…) ya no se guarda en FACTURAS / Sin proveedor:
--  queda como «descartado» en correo_adjuntos y su copia se borra.
--  Vuelta atrás: supabase/rollbacks/20261202100000_correo_descartado_ROLLBACK.sql
-- ============================================================================
alter table public.correo_adjuntos drop constraint if exists correo_adjuntos_estado_check;
alter table public.correo_adjuntos add constraint correo_adjuntos_estado_check
  check (estado in ('leyendo', 'guardado', 'repetido', 'error', 'descartado'));
comment on column public.correo_adjuntos.estado is
  'leyendo (OCR en marcha o falta Drive), guardado (en Drive), repetido (el mismo fichero ya había llegado), '
  'error, descartado (el OCR dijo que no es una factura: no va a Drive).';

-- ============================================================================
--  Inventario de una carpeta de Drive (sin IA)
-- ----------------------------------------------------------------------------
--  Una fila de drive_importaciones con modo = 'inventario' recorre la carpeta
--  y sus subcarpetas como una importación, pero NO lee nada con el OCR: solo
--  apunta cada carpeta y fichero (nombre, tipo, tamaño, md5) en
--  drive_inventario, para decidir qué limpiar antes de importar.
-- ============================================================================
alter table public.drive_importaciones add column if not exists modo text not null default 'importar';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'drive_importaciones_modo_check') then
    alter table public.drive_importaciones add constraint drive_importaciones_modo_check check (modo in ('importar', 'inventario'));
  end if;
end;
$$;
grant select (modo) on table public.drive_importaciones to authenticated;

create table if not exists public.drive_inventario (
  id             text primary key check (id ~ '^[A-Za-z0-9_-]{10,200}$'),
  importacion_id uuid not null references public.drive_importaciones(id) on delete cascade,
  padre          text,
  nombre         text not null,
  mime           text not null,
  es_carpeta     boolean not null default false,
  bytes          bigint,
  md5            text,
  creado         timestamptz,
  descripcion    text,
  clase          text,
  movido_at      timestamptz,
  created_at     timestamptz not null default now()
);
comment on table public.drive_inventario is
  'Lo que hay en una carpeta de Drive inventariada (drive_importaciones.modo = inventario): carpetas y ficheros, sin leer '
  'nada con IA. clase = lo que se decida (factura, promocion, foto, duplicado…); movido_at = si se apartó a _NO_FACTURAS.';
create index if not exists idx_drive_inventario_importacion on public.drive_inventario (importacion_id);
create index if not exists idx_drive_inventario_padre on public.drive_inventario (padre);
alter table public.drive_inventario enable row level security;
revoke all on table public.drive_inventario from public, anon, authenticated;
grant all on table public.drive_inventario to service_role;
drop trigger if exists trg_auditoria on public.drive_inventario;
