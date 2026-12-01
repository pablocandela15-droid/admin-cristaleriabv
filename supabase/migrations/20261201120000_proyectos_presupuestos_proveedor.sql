-- Proyectos · presupuestos de proveedores (01/12/2026)
--
-- Los presupuestos que mandan los proveedores para un proyecto (p. ej. el vidrio de Sedatec y de
-- F. Sola para Sant Antoni del Plà), para compararlos línea a línea y elegir uno. Las líneas van en
-- jsonb: [{ref, descripcion, cantidad, unidad, importe}], tal como vienen en el papel; el elegido
-- se marca con «elegido» (uno por proyecto). Mismos permisos que el resto de Proyectos.
-- Vuelta atrás: supabase/rollbacks/20261201120000_proyectos_presupuestos_proveedor_ROLLBACK.sql

create or replace function public.proyectos_lineas_proveedor_validas(l jsonb)
returns boolean
language sql immutable set search_path = public
as $$
  select jsonb_typeof(l) = 'array'
     and jsonb_array_length(l) <= 300
     and not exists (
       select 1 from jsonb_array_elements(l) e
        where jsonb_typeof(e) <> 'object'
           or coalesce(jsonb_typeof(e->'descripcion'), '') <> 'string'
           or coalesce(char_length(e->>'descripcion'), 0) not between 1 and 300
           or (e ? 'importe' and jsonb_typeof(e->'importe') not in ('number', 'null'))
           or (e ? 'cantidad' and jsonb_typeof(e->'cantidad') not in ('number', 'null'))
           or (e ? 'ref' and jsonb_typeof(e->'ref') not in ('string', 'null'))
           or (e ? 'unidad' and jsonb_typeof(e->'unidad') not in ('string', 'null'))
     )
$$;

create table if not exists public.proyecto_presupuestos_proveedor (
  id            uuid primary key default gen_random_uuid(),
  proyecto_id   uuid not null references public.proyectos(id) on delete cascade,
  proveedor_id  bigint not null references public.proveedores(id) on delete restrict,
  partida       text not null default 'vidrio' check (partida ~ '^[a-z_]{1,30}$'),
  numero        text check (numero is null or char_length(numero) <= 60),
  fecha         date,
  validez_dias  integer check (validez_dias is null or validez_dias between 1 and 365),
  condiciones   text check (condiciones is null or char_length(condiciones) <= 500),
  base          numeric(12,2) not null default 0 check (base >= 0 and base < 10000000),
  iva_pct       numeric(4,1) not null default 21 check (iva_pct in (0, 10, 21)),
  total         numeric(12,2) check (total is null or (total >= 0 and total < 20000000)),
  lineas        jsonb not null default '[]'::jsonb check (public.proyectos_lineas_proveedor_validas(lineas)),
  elegido       boolean not null default false,
  notas         text check (notas is null or char_length(notas) <= 2000),
  creado_por    uuid default auth.uid(),
  creado_en     timestamptz not null default now()
);
comment on table public.proyecto_presupuestos_proveedor is
  'Presupuestos de proveedores de un proyecto, con sus líneas (jsonb) para compararlos; «elegido» marca el que se usa (uno por proyecto y partida).';
create index if not exists proyecto_presupuestos_proveedor_proyecto_idx on public.proyecto_presupuestos_proveedor (proyecto_id, creado_en);
create unique index if not exists proyecto_presupuestos_proveedor_un_elegido
  on public.proyecto_presupuestos_proveedor (proyecto_id, partida) where elegido;

alter table public.proyecto_presupuestos_proveedor enable row level security;
revoke all on table public.proyecto_presupuestos_proveedor from public, anon, authenticated;
grant all on table public.proyecto_presupuestos_proveedor to service_role;
grant select, insert, update, delete on table public.proyecto_presupuestos_proveedor to authenticated;

drop policy if exists "acceso_panel_no_bloqueado" on public.proyecto_presupuestos_proveedor;
create policy "acceso_panel_no_bloqueado" on public.proyecto_presupuestos_proveedor as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists proyecto_presupuestos_proveedor_lectura on public.proyecto_presupuestos_proveedor;
create policy proyecto_presupuestos_proveedor_lectura on public.proyecto_presupuestos_proveedor for select to authenticated
  using ((select public.can_read_section('proyectos')));
drop policy if exists proyecto_presupuestos_proveedor_alta on public.proyecto_presupuestos_proveedor;
create policy proyecto_presupuestos_proveedor_alta on public.proyecto_presupuestos_proveedor for insert to authenticated
  with check ((select public.can_edit_section('proyectos')));
drop policy if exists proyecto_presupuestos_proveedor_cambio on public.proyecto_presupuestos_proveedor;
create policy proyecto_presupuestos_proveedor_cambio on public.proyecto_presupuestos_proveedor for update to authenticated
  using ((select public.can_edit_section('proyectos'))) with check ((select public.can_edit_section('proyectos')));
drop policy if exists proyecto_presupuestos_proveedor_baja on public.proyecto_presupuestos_proveedor;
create policy proyecto_presupuestos_proveedor_baja on public.proyecto_presupuestos_proveedor for delete to authenticated
  using ((select public.can_edit_section('proyectos')));

revoke all on function public.proyectos_lineas_proveedor_validas(jsonb) from public, anon;
grant execute on function public.proyectos_lineas_proveedor_validas(jsonb) to authenticated, service_role;

-- Dar de alta un proveedor desde Proyectos (la tabla proveedores es de Facturas): solo con «Editar»
-- en Proyectos; si ya existe uno con el mismo nombre, devuelve ese.
create or replace function public.proyectos_crear_proveedor(p_nombre text)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_nombre text := btrim(coalesce(p_nombre, ''));
begin
  if not public.can_edit_section('proyectos') then
    raise exception 'Sin permiso para editar Proyectos' using errcode = '42501';
  end if;
  if char_length(v_nombre) not between 2 and 150 then
    raise exception 'Nombre de proveedor no válido' using errcode = '22023';
  end if;
  select id into v_id from public.proveedores where lower(nombre) = lower(v_nombre) or lower(nombre_comercial) = lower(v_nombre) limit 1;
  if v_id is null then
    insert into public.proveedores (nombre, origen) values (v_nombre, 'manual') returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.proyectos_crear_proveedor(text) from public, anon;
grant execute on function public.proyectos_crear_proveedor(text) to authenticated, service_role;
