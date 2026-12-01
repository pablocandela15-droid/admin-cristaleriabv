-- ============================================================================
--  Proyectos (fase 1): clientes, proyectos, presupuesto al cliente, horas y
--  facturas asignadas, con coste, precio y beneficio
-- ----------------------------------------------------------------------------
--  Diseño aprobado por el dueño (documento «Módulo Proyectos — diseño»,
--  01/12/2026). El proyecto es el centro: un cliente, su presupuesto al
--  cliente (las partes con coste, precio, descuento e IVA de cada una), las
--  horas reales de mano de obra, los viajes y las facturas de proveedor que se
--  le asignan. Con eso el panel calcula lo previsto y lo real.
--
--  Reglas del dueño (se guardan en proyectos_config y se cambian en Ajustes):
--   · Mano de obra por categoría (oficial, peón, aprendiz): coste y venta €/h.
--   · Desplazamiento: 10 € cada 10 km, por viaje.
--   · Material: se vende como mínimo al doble de su coste (×2). La mano de
--     obra va a su tarifa.
--   · Material general (siliconas, tornillos…): un % fijo (3 %) sobre el
--     material del proyecto, sin contar unidades.
--   · Cobro de visita y presupuesto: desplazamiento + presupuesto según su
--     complejidad (20, 50 u 80 €). Si el cliente acepta, se descuenta del
--     precio final. En la ficha del cliente se marca si se le cobra.
--   · IVA por partes: 21 %, 10 % (reforma de vivienda) o 0 % (inversión del
--     sujeto pasivo, con su motivo).
--
--  Tablas:
--   · proyectos_config (una fila): las reglas de arriba.
--   · clientes: ficha del cliente, con su descuento por tipo de partida.
--   · proyectos: cada proyecto, con su número PR-AAAA-NNNN y su estado.
--   · proyecto_lineas: las partes del presupuesto al cliente (lo previsto).
--   · proyecto_horas: las horas reales de mano de obra.
--   · proyecto_facturas: facturas de proveedor asignadas (enteras o una parte).
--   · facturas_stock: facturas marcadas como material de almacén.
--   · proyectos_numeracion: contador por año (solo lo toca la base).
--  Y las FK de visitas_tecnicas.cliente_id / proyecto_id (las dejó Visitas).
--
--  Permisos: sección «proyectos» («Ver» consulta; «Editar» cambia). Las
--  facturas se leen desde Proyectos con funciones propias, para no exigir
--  además el permiso de Facturas.
--
--  Vuelta atrás: supabase/rollbacks/20261201100000_proyectos_ROLLBACK.sql.
-- ============================================================================

-- ─── 1. Validaciones de los JSON ────────────────────────────────────────────
-- Descuentos del cliente: {"vidrio": 5, "aluminio": 3, …} con claves de partida y % entre 0 y 100.
create or replace function public.proyectos_descuentos_validos(p jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare
  k text;
  v jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then return false; end if;
  for k, v in select * from jsonb_each(p) loop
    if k !~ '^[a-z_]{1,30}$' or jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 0 and 100 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- Mano de obra: {"oficial": {"coste": 22, "venta": 30}, "peon": {…}, "aprendiz": {…}}.
create or replace function public.proyectos_mano_obra_valida(p jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare
  c text;
begin
  if jsonb_typeof(p) is distinct from 'object' then return false; end if;
  foreach c in array array['oficial', 'peon', 'aprendiz'] loop
    if jsonb_typeof(p->c) is distinct from 'object'
       or jsonb_typeof(p->c->'coste') is distinct from 'number' or jsonb_typeof(p->c->'venta') is distinct from 'number'
       or (p->c->>'coste')::numeric not between 0 and 500 or (p->c->>'venta')::numeric not between 0 and 500 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- Cobro del presupuesto según su complejidad: {"sencillo": 20, "medio": 50, "complejo": 80}.
create or replace function public.proyectos_cobro_valido(p jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare
  c text;
begin
  if jsonb_typeof(p) is distinct from 'object' then return false; end if;
  foreach c in array array['sencillo', 'medio', 'complejo'] loop
    if jsonb_typeof(p->c) is distinct from 'number' or (p->>c)::numeric not between 0 and 2000 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- ─── 2. Ajustes (una fila) ──────────────────────────────────────────────────
create table if not exists public.proyectos_config (
  id                    smallint primary key default 1 check (id = 1),
  mano_obra             jsonb not null default
    '{"oficial":{"coste":22,"venta":30},"peon":{"coste":15,"venta":20},"aprendiz":{"coste":10,"venta":15}}'::jsonb
                        check (public.proyectos_mano_obra_valida(mano_obra)),
  euros_cada_10km       numeric(8,2) not null default 10 check (euros_cada_10km between 0 and 1000),
  multiplicador_minimo  numeric(5,2) not null default 2 check (multiplicador_minimo between 1 and 10),
  material_general_pct  numeric(5,2) not null default 3 check (material_general_pct between 0 and 50),
  cobro_presupuesto     jsonb not null default '{"sencillo":20,"medio":50,"complejo":80}'::jsonb
                        check (public.proyectos_cobro_valido(cobro_presupuesto)),
  validez_dias          integer not null default 30 check (validez_dias between 1 and 365),
  actualizado_en        timestamptz not null default now(),
  actualizado_por       uuid
);
comment on table public.proyectos_config is
  'Proyectos (una fila, id = 1): €/h de coste y venta de oficial, peón y aprendiz; € de desplazamiento cada 10 km por '
  'viaje; multiplicador mínimo del material (×2); % fijo de material general; cobro del presupuesto según complejidad '
  '(sencillo, medio, complejo) y validez de los presupuestos. Se edita en Proyectos › Ajustes con «Editar».';
insert into public.proyectos_config (id) values (1) on conflict (id) do nothing;

create or replace function public.proyectos_config_al_editar()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), old.actualizado_por);
  return new;
end;
$$;
drop trigger if exists proyectos_config_al_editar on public.proyectos_config;
create trigger proyectos_config_al_editar before update on public.proyectos_config
  for each row execute function public.proyectos_config_al_editar();

-- ─── 3. Clientes ────────────────────────────────────────────────────────────
create table if not exists public.clientes (
  id               uuid primary key default gen_random_uuid(),
  nombre           text not null check (char_length(btrim(nombre)) between 1 and 200),
  nif              text check (nif is null or char_length(nif) <= 20),
  telefono         text check (telefono is null or char_length(telefono) <= 40),
  email            text check (email is null or char_length(email) <= 200),
  direccion        text check (direccion is null or char_length(direccion) <= 300),
  poblacion        text check (poblacion is null or char_length(poblacion) <= 120),
  tipo             text not null default 'particular'
                   check (tipo in ('particular', 'constructora', 'administrador_fincas', 'interiorista', 'comunidad', 'empresa', 'otro')),
  que_hace         text check (que_hace is null or char_length(que_hace) <= 2000),
  condiciones_pago text check (condiciones_pago is null or char_length(condiciones_pago) <= 300),
  origen           text check (origen is null or origen in ('web', 'recomendacion', 'recurrente', 'otro')),
  descuentos       jsonb not null default '{}'::jsonb check (public.proyectos_descuentos_validos(descuentos)),
  cobra_visita     boolean not null default true,
  notas            text check (notas is null or char_length(notas) <= 5000),
  activo           boolean not null default true,
  creado_por       uuid default auth.uid(),
  creado_en        timestamptz not null default now(),
  actualizado_en   timestamptz not null default now()
);
comment on table public.clientes is
  'Clientes de Proyectos: datos, tipo (particular, constructora…), «qué hace», condiciones de pago, descuento por tipo '
  'de partida (descuentos = {"vidrio": 5, …}) y si se le cobra la visita y el presupuesto. No se borran si tienen '
  'proyectos: activo = false.';
create index if not exists clientes_nombre_idx on public.clientes (lower(nombre));

-- ─── 4. Proyectos ───────────────────────────────────────────────────────────
create table if not exists public.proyectos_numeracion (
  anio   smallint primary key check (anio between 2000 and 2999),
  ultimo integer not null default 0 check (ultimo >= 0)
);
comment on table public.proyectos_numeracion is
  'Contador de la numeración de proyectos por año (PR-AAAA-NNNN). Nunca se reutiliza un número.';

create table if not exists public.proyectos (
  id                    uuid primary key default gen_random_uuid(),
  -- Lo pone proyecto_asignar_numero() al crearlo y no cambia.
  numero                text not null unique check (char_length(numero) between 1 and 40),
  nombre                text not null check (char_length(btrim(nombre)) between 1 and 200),
  cliente_id            uuid not null references public.clientes(id) on delete restrict,
  tipo_trabajo          text check (tipo_trabajo is null or tipo_trabajo ~ '^[a-z_]{1,30}$'),
  direccion             text check (direccion is null or char_length(direccion) <= 300),
  poblacion             text check (poblacion is null or char_length(poblacion) <= 120),
  -- Distancia de ida desde el taller (km): el desplazamiento cobra euros_cada_10km por cada 10 km o fracción.
  distancia_km          numeric(7,1) not null default 0 check (distancia_km between 0 and 2000),
  estado                text not null default 'iniciado' check (estado in (
                          'iniciado', 'cliente', 'medicion', 'presupuestos_proveedor', 'eleccion_proveedor', 'presupuesto',
                          'precio', 'presupuesto_pasado', 'esperando_material', 'en_curso', 'instalacion', 'finalizado',
                          'cobrado', 'perdido')),
  estado_en             timestamptz not null default now(),
  motivo_perdido        text check (motivo_perdido is null or char_length(motivo_perdido) <= 500),
  fecha_alta            date not null default current_date,
  fecha_visita          date,
  fecha_entrega         date,
  fecha_fin             date,
  responsable           text check (responsable is null or char_length(responsable) <= 120),
  notas                 text check (notas is null or char_length(notas) <= 10000),
  -- Cobro de visita y presupuesto (base sin IVA): desplazamiento + presupuesto según su complejidad. Si el cliente
  -- acepta, se descuenta del precio final.
  complejidad           text check (complejidad is null or complejidad in ('sencillo', 'medio', 'complejo')),
  visita_cobrada        numeric(10,2) not null default 0 check (visita_cobrada between 0 and 100000),
  visita_iva_pct        numeric(5,2) not null default 21 check (visita_iva_pct in (0, 10, 21)),
  -- Viajes de la obra: previstos (en el presupuesto, con su línea) y reales (para el coste real).
  viajes_reales         integer not null default 0 check (viajes_reales between 0 and 1000),
  validez_dias          integer not null default 30 check (validez_dias between 1 and 365),
  creado_por            uuid default auth.uid(),
  creado_en             timestamptz not null default now(),
  actualizado_en        timestamptz not null default now()
);
comment on table public.proyectos is
  'Proyectos: cliente, tipo de trabajo, obra (dirección y km desde el taller), estado del flujo (iniciado → … → '
  'cobrado, o perdido), fechas, cobro de visita y presupuesto (visita_cobrada, sin IVA: se descuenta del precio final) '
  'y viajes reales. Lo previsto está en proyecto_lineas; lo real, en proyecto_horas, proyecto_facturas y viajes_reales.';
create index if not exists proyectos_estado_idx on public.proyectos (estado, actualizado_en desc);
create index if not exists proyectos_cliente_idx on public.proyectos (cliente_id);

create or replace function public.proyecto_asignar_numero()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_anio integer;
  v_n integer;
begin
  if tg_op = 'UPDATE' then
    new.numero := old.numero;
    new.creado_en := old.creado_en;
    new.creado_por := old.creado_por;
    new.actualizado_en := now();
    if new.estado is distinct from old.estado then
      new.estado_en := now();
    end if;
    return new;
  end if;
  v_anio := extract(year from coalesce(new.fecha_alta, current_date))::integer;
  insert into public.proyectos_numeracion as c (anio, ultimo) values (v_anio, 1)
  on conflict (anio) do update set ultimo = c.ultimo + 1
  returning ultimo into v_n;
  new.numero := 'PR-' || v_anio::text || '-' || case when v_n < 10000 then lpad(v_n::text, 4, '0') else v_n::text end;
  new.estado_en := now();
  return new;
end;
$$;
drop trigger if exists proyecto_asignar_numero on public.proyectos;
create trigger proyecto_asignar_numero before insert or update on public.proyectos
  for each row execute function public.proyecto_asignar_numero();

create or replace function public.proyectos_marcar_actualizado()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.actualizado_en := now();
  return new;
end;
$$;
drop trigger if exists clientes_marcar_actualizado on public.clientes;
create trigger clientes_marcar_actualizado before update on public.clientes
  for each row execute function public.proyectos_marcar_actualizado();

-- ─── 5. Presupuesto al cliente (lo previsto) ────────────────────────────────
create table if not exists public.proyecto_lineas (
  id              uuid primary key default gen_random_uuid(),
  proyecto_id     uuid not null references public.proyectos(id) on delete cascade,
  orden           integer not null default 0,
  -- material (con proveedor y coste) · mano_obra (horas × €/h de su categoría) · desplazamiento (viajes) · otro
  tipo            text not null default 'material' check (tipo in ('material', 'mano_obra', 'desplazamiento', 'otro')),
  -- Partida para el descuento del cliente (vidrio, aluminio, mamparas…).
  partida         text not null default 'vidrio' check (partida ~ '^[a-z_]{1,30}$'),
  categoria_mo    text check (categoria_mo is null or categoria_mo in ('oficial', 'peon', 'aprendiz')),
  descripcion     text not null check (char_length(btrim(descripcion)) between 1 and 500),
  proveedor_id    bigint references public.proveedores(id) on delete set null,
  cantidad        numeric(10,2) not null default 1 check (cantidad >= 0 and cantidad <= 100000),
  unidad          text not null default 'ud' check (char_length(unidad) between 1 and 20),
  coste_unitario  numeric(12,2) not null default 0 check (coste_unitario >= 0),
  precio_unitario numeric(12,2) not null default 0 check (precio_unitario >= 0),
  descuento_pct   numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  iva_pct         numeric(5,2) not null default 21 check (iva_pct in (0, 10, 21)),
  motivo_iva      text check (motivo_iva is null or char_length(motivo_iva) <= 300),
  -- Aún sin presupuesto de proveedor: queda apuntada para no olvidarla y no suma.
  pendiente       boolean not null default false,
  creado_en       timestamptz not null default now(),
  constraint proyecto_lineas_iva_cero_motivo check (iva_pct <> 0 or char_length(btrim(coalesce(motivo_iva, ''))) > 0),
  constraint proyecto_lineas_mo_categoria check ((tipo = 'mano_obra') = (categoria_mo is not null))
);
comment on table public.proyecto_lineas is
  'Partes del presupuesto al cliente de un proyecto (lo previsto): coste y precio unitarios, descuento (por defecto el '
  'del cliente para su partida), IVA de la parte (0 % exige motivo: inversión del sujeto pasivo) y si está pendiente de '
  'presupuesto de proveedor. Los totales los calcula el panel (src/lib/proyectos/calculos.ts).';
create index if not exists proyecto_lineas_proyecto_idx on public.proyecto_lineas (proyecto_id, orden, creado_en);

-- ─── 6. Lo real: horas y facturas ───────────────────────────────────────────
create table if not exists public.proyecto_horas (
  id            uuid primary key default gen_random_uuid(),
  proyecto_id   uuid not null references public.proyectos(id) on delete cascade,
  categoria_mo  text not null check (categoria_mo in ('oficial', 'peon', 'aprendiz')),
  horas         numeric(6,2) not null check (horas > 0 and horas <= 1000),
  fecha         date not null default current_date,
  nota          text check (nota is null or char_length(nota) <= 300),
  creado_por    uuid default auth.uid(),
  creado_en     timestamptz not null default now()
);
comment on table public.proyecto_horas is 'Horas reales de mano de obra de un proyecto, por categoría (oficial, peón, aprendiz).';
create index if not exists proyecto_horas_proyecto_idx on public.proyecto_horas (proyecto_id, fecha);

create table if not exists public.proyecto_facturas (
  id           uuid primary key default gen_random_uuid(),
  proyecto_id  uuid not null references public.proyectos(id) on delete cascade,
  factura_id   bigint not null references public.facturas(id) on delete cascade,
  -- Parte de la base imponible que va a este proyecto; null = la factura entera.
  importe      numeric(12,2) check (importe is null or importe <> 0),
  nota         text check (nota is null or char_length(nota) <= 300),
  creado_por   uuid default auth.uid(),
  creado_en    timestamptz not null default now(),
  unique (proyecto_id, factura_id)
);
comment on table public.proyecto_facturas is
  'Facturas de proveedor asignadas a un proyecto: enteras (importe null = su base imponible) o una parte (importe, sin '
  'IVA). Una factura puede repartirse entre varios proyectos.';
create index if not exists proyecto_facturas_factura_idx on public.proyecto_facturas (factura_id);

create table if not exists public.facturas_stock (
  factura_id  bigint primary key references public.facturas(id) on delete cascade,
  marcado_por uuid default auth.uid(),
  marcado_en  timestamptz not null default now()
);
comment on table public.facturas_stock is
  'Facturas de material de almacén (no van a un proyecto): se cargan a los proyectos con el % fijo de material general.';

-- ─── 7. Enlace con Visitas técnicas ─────────────────────────────────────────
do $$
begin
  if to_regclass('public.visitas_tecnicas') is not null then
    update public.visitas_tecnicas v set cliente_id = null
     where v.cliente_id is not null and not exists (select 1 from public.clientes c where c.id = v.cliente_id);
    update public.visitas_tecnicas v set proyecto_id = null
     where v.proyecto_id is not null and not exists (select 1 from public.proyectos p where p.id = v.proyecto_id);
    if not exists (select 1 from pg_constraint where conname = 'visitas_tecnicas_cliente_fk') then
      alter table public.visitas_tecnicas add constraint visitas_tecnicas_cliente_fk
        foreign key (cliente_id) references public.clientes(id) on delete set null;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'visitas_tecnicas_proyecto_fk') then
      alter table public.visitas_tecnicas add constraint visitas_tecnicas_proyecto_fk
        foreign key (proyecto_id) references public.proyectos(id) on delete set null;
    end if;
  end if;
end;
$$;

-- ─── 8. Facturas vistas desde Proyectos ─────────────────────────────────────
-- Las facturas asignadas a un proyecto, con su proveedor y base (quien ve Proyectos, sin pedir el permiso de Facturas).
create or replace function public.proyecto_facturas_detalle(p_proyecto uuid)
returns table (asignacion_id uuid, factura_id bigint, numero_documento text, fecha date, proveedor text,
               subtotal numeric, total numeric, importe numeric, importe_proyecto numeric, nota text, compartida boolean)
language sql stable security definer set search_path = public
as $$
  select a.id, f.id, f.numero_documento::text, f.fecha,
         coalesce(p.nombre_comercial, p.nombre, f.proveedor)::text,
         f.subtotal, f.total, a.importe,
         coalesce(a.importe, f.subtotal, f.total, 0),
         a.nota,
         exists (select 1 from public.proyecto_facturas o where o.factura_id = f.id and o.proyecto_id <> a.proyecto_id)
    from public.proyecto_facturas a
    join public.facturas f on f.id = a.factura_id
    left join public.proveedores p on p.id = f.proveedor_id
   where a.proyecto_id = p_proyecto
     and public.can_read_section('proyectos')
   order by f.fecha desc, f.id desc
$$;

-- Buscar facturas para asignar (por proveedor, número o fecha), con a qué proyectos van ya y si son de stock.
create or replace function public.proyectos_buscar_facturas(p_texto text default null, p_solo_sin_asignar boolean default false, p_limite integer default 40)
returns table (factura_id bigint, numero_documento text, fecha date, proveedor text, subtotal numeric, total numeric,
               asignada numeric, proyectos text[], stock boolean)
language sql stable security definer set search_path = public
as $$
  select f.id, f.numero_documento::text, f.fecha,
         coalesce(p.nombre_comercial, p.nombre, f.proveedor)::text,
         f.subtotal, f.total,
         coalesce((select sum(coalesce(a.importe, f.subtotal, f.total, 0)) from public.proyecto_facturas a where a.factura_id = f.id), 0),
         coalesce((select array_agg(pr.numero order by pr.numero) from public.proyecto_facturas a
                     join public.proyectos pr on pr.id = a.proyecto_id where a.factura_id = f.id), '{}'),
         exists (select 1 from public.facturas_stock s where s.factura_id = f.id)
    from public.facturas f
    left join public.proveedores p on p.id = f.proveedor_id
   where public.can_read_section('proyectos')
     and (p_texto is null or btrim(p_texto) = ''
          or f.numero_documento ilike '%' || btrim(p_texto) || '%'
          or coalesce(p.nombre_comercial, p.nombre, f.proveedor, '') ilike '%' || btrim(p_texto) || '%'
          or to_char(f.fecha, 'DD/MM/YYYY') like '%' || btrim(p_texto) || '%')
     and (not p_solo_sin_asignar
          or (not exists (select 1 from public.proyecto_facturas a where a.factura_id = f.id)
              and not exists (select 1 from public.facturas_stock s where s.factura_id = f.id)))
   order by f.fecha desc, f.id desc
   limit greatest(1, least(coalesce(p_limite, 40), 200))
$$;

-- Proveedores para elegir en una línea de material (id y nombre).
create or replace function public.proyectos_proveedores()
returns table (id bigint, nombre text)
language sql stable security definer set search_path = public
as $$
  select p.id, coalesce(p.nombre_comercial, p.nombre)::text
    from public.proveedores p
   where public.can_read_section('proyectos') and coalesce(p.activo, true)
   order by 2
$$;

-- ─── 9. Permisos ────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['proyectos_config', 'clientes', 'proyectos', 'proyecto_lineas', 'proyecto_horas',
                           'proyecto_facturas', 'facturas_stock', 'proyectos_numeracion'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  foreach t in array array['proyectos_config', 'clientes', 'proyectos', 'proyecto_lineas', 'proyecto_horas',
                           'proyecto_facturas', 'facturas_stock'] loop
    execute format('drop policy if exists "acceso_panel_no_bloqueado" on public.%I', t);
    execute format('create policy "acceso_panel_no_bloqueado" on public.%I as restrictive for all to authenticated
                      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()))', t);
    execute format('drop policy if exists %I on public.%I', t || '_lectura', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_read_section(''proyectos'')))',
                   t || '_lectura', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
  -- Con «Editar»: crear, cambiar y borrar (los ajustes, solo cambiar).
  foreach t in array array['clientes', 'proyectos', 'proyecto_lineas', 'proyecto_horas', 'proyecto_facturas', 'facturas_stock'] loop
    execute format('drop policy if exists %I on public.%I', t || '_alta', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.can_edit_section(''proyectos'')))',
                   t || '_alta', t);
    execute format('drop policy if exists %I on public.%I', t || '_cambio', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.can_edit_section(''proyectos''))) with check ((select public.can_edit_section(''proyectos'')))',
                   t || '_cambio', t);
    execute format('drop policy if exists %I on public.%I', t || '_baja', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.can_edit_section(''proyectos'')))',
                   t || '_baja', t);
    execute format('grant insert, update, delete on table public.%I to authenticated', t);
  end loop;
end;
$$;
drop policy if exists proyectos_config_editar on public.proyectos_config;
create policy proyectos_config_editar on public.proyectos_config for update to authenticated
  using ((select public.can_edit_section('proyectos'))) with check ((select public.can_edit_section('proyectos')));
grant update (mano_obra, euros_cada_10km, multiplicador_minimo, material_general_pct, cobro_presupuesto, validez_dias)
  on public.proyectos_config to authenticated;

revoke all on function public.proyectos_descuentos_validos(jsonb) from public, anon;
revoke all on function public.proyectos_mano_obra_valida(jsonb) from public, anon;
revoke all on function public.proyectos_cobro_valido(jsonb) from public, anon;
grant execute on function public.proyectos_descuentos_validos(jsonb) to authenticated, service_role;
grant execute on function public.proyectos_mano_obra_valida(jsonb) to authenticated, service_role;
grant execute on function public.proyectos_cobro_valido(jsonb) to authenticated, service_role;
-- Las de disparador, para quien escribe (como en Presupuestos).
revoke all on function public.proyecto_asignar_numero(), public.proyectos_marcar_actualizado(),
  public.proyectos_config_al_editar() from public, anon;
grant execute on function public.proyecto_asignar_numero(), public.proyectos_marcar_actualizado(),
  public.proyectos_config_al_editar() to authenticated, service_role;
revoke all on function public.proyecto_facturas_detalle(uuid) from public, anon;
revoke all on function public.proyectos_buscar_facturas(text, boolean, integer) from public, anon;
revoke all on function public.proyectos_proveedores() from public, anon;
grant execute on function public.proyecto_facturas_detalle(uuid) to authenticated, service_role;
grant execute on function public.proyectos_buscar_facturas(text, boolean, integer) to authenticated, service_role;
grant execute on function public.proyectos_proveedores() to authenticated, service_role;

-- El contador no se audita (lo toca solo el disparador del número).
drop trigger if exists trg_auditoria on public.proyectos_numeracion;
