-- ============================================================================
--  ContaGlass (fase 1): plan de cuentas, diario, libros de IVA y enlace con
--  FactuGlass (Ventas), como ContaSOL con Factusol
-- ----------------------------------------------------------------------------
--  Petición del dueño (10/12/2026): una contabilidad propia que haga lo mismo
--  que su ContaSOL, dentro del panel, llamada «ContaGlass» y enlazada con
--  «FactuGlass» (el módulo Ventas) como se enlazan los dos programas de
--  verdad: las facturas emitidas y sus cobros se traspasan a la contabilidad
--  (un asiento por factura y por cobro, y su registro en el libro de IVA) y
--  quedan marcadas para no pasarlas dos veces (docs/VENTAS-FACTUSOL.md, §10).
--
--  Tablas:
--   · conta_config (una fila): dígitos de las cuentas y ajustes del enlace
--     (lo que Factusol guarda en F_ENL): cuentas de ventas, IVA, recargo,
--     retenciones, caja y banco, raíz de clientes, desglose y textos.
--   · conta_ejercicios: cada ejercicio con sus fechas y si está cerrado.
--   · conta_cuentas: el plan de cuentas. Las de menos dígitos que
--     conta_config.digitos son de grupo; las de esos dígitos son auxiliares y
--     son las únicas que admiten apuntes.
--   · conta_asientos y conta_apuntes: el diario. Un asiento siempre cuadra.
--   · conta_iva: libros de IVA repercutido y soportado.
--   · conta_numeracion: contadores (solo los toca la base).
--   · clientes, familias, artículos y formas de pago de FactuGlass ganan su
--     cuenta contable.
--
--  Reglas:
--   · Asientos, apuntes y registros de IVA solo se escriben con las funciones
--     de este fichero (conta_guardar_asiento, conta_borrar_asiento,
--     conta_traspasar_ventas, conta_importar_contasol…): así no puede quedar
--     un asiento descuadrado ni un apunte en una cuenta de grupo.
--   · En un ejercicio cerrado no se cambia nada.
--   · El traspaso crea solas las cuentas de los clientes (raíz + código).
--
--  Permisos: sección «contabilidad» («Ver» consulta; «Editar» cambia).
--
--  Vuelta atrás: supabase/rollbacks/20261210200000_contaglass_ROLLBACK.sql.
-- ============================================================================

-- ─── 1. Fuera de la auditoría y marcas internas ─────────────────────────────
-- Apuntes, contadores y ejercicios no se auditan (se audita su asiento).
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid) from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in ('instalar_auditoria_panel', 'fn_audit_nueva_tabla')
  loop
    if position('''conta_apuntes''' in v_def) = 0 and v_def ~ 'c\.relname NOT IN \(' then
      execute regexp_replace(v_def, 'c\.relname NOT IN \(', 'c.relname NOT IN (''conta_apuntes'',''conta_numeracion'',''conta_ejercicios'',');
    end if;
  end loop;
end;
$$;

create or replace function public.conta_importando()
returns boolean language sql stable set search_path = ''
as $$ select coalesce(current_setting('conta.importando', true), '') = '1' $$;

create or replace function public.conta_exigir_edicion()
returns void language plpgsql stable security definer set search_path = public
as $$
begin
  if not coalesce(public.can_edit_section('contabilidad'), false) or not coalesce((select private.sesion_panel_permitida()), false) then
    raise exception 'conta_sin_permiso: hace falta «Editar» en ContaGlass' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.conta_exigir_lectura()
returns void language plpgsql stable security definer set search_path = public
as $$
begin
  if not coalesce(public.can_read_section('contabilidad'), false) or not coalesce((select private.sesion_panel_permitida()), false) then
    raise exception 'conta_sin_permiso: hace falta «Ver» en ContaGlass' using errcode = '42501';
  end if;
end;
$$;

-- ─── 2. Ajustes (una fila) ──────────────────────────────────────────────────
create table if not exists public.conta_config (
  id                         smallint primary key default 1 check (id = 1),
  -- Dígitos de las cuentas auxiliares (las que admiten apuntes).
  digitos                    smallint not null default 8 check (digitos between 5 and 12),
  -- Enlace con FactuGlass. Las cuentas se pueden escribir cortas («700»): se completan con ceros.
  enlace_iva                 boolean not null default true,
  enlace_desglose            text not null default 'ninguno' check (enlace_desglose in ('ninguno', 'familia', 'articulo')),
  raiz_clientes              text not null default '430' check (raiz_clientes ~ '^[0-9]{3,4}$'),
  cuenta_ventas              text not null default '700' check (cuenta_ventas ~ '^[0-9]{3,12}$'),
  cuenta_devoluciones        text check (cuenta_devoluciones is null or cuenta_devoluciones ~ '^[0-9]{3,12}$'),
  cuenta_iva_repercutido     text not null default '477' check (cuenta_iva_repercutido ~ '^[0-9]{3,12}$'),
  cuenta_recargo_repercutido text check (cuenta_recargo_repercutido is null or cuenta_recargo_repercutido ~ '^[0-9]{3,12}$'),
  cuenta_retenciones         text not null default '473' check (cuenta_retenciones ~ '^[0-9]{3,12}$'),
  cuenta_caja                text not null default '570' check (cuenta_caja ~ '^[0-9]{3,12}$'),
  cuenta_banco               text not null default '572' check (cuenta_banco ~ '^[0-9]{3,12}$'),
  texto_factura              text not null default 'N/ Fra.' check (char_length(texto_factura) <= 40),
  texto_cobro                text not null default 'Cobro N/ Fra.' check (char_length(texto_cobro) <= 40),
  concepto_con_nombre        boolean not null default true,
  actualizado_en             timestamptz not null default now(),
  actualizado_por            uuid
);
comment on table public.conta_config is
  'ContaGlass (una fila, id = 1): dígitos de las cuentas auxiliares y ajustes del enlace con FactuGlass (lo que Factusol '
  'guarda en F_ENL): si crea el registro de IVA, desglose de las ventas (una cuenta, por familia o por artículo), raíz de '
  'las cuentas de clientes, cuentas de ventas, devoluciones, IVA y recargo repercutidos, retenciones, caja y banco, y '
  'textos de los conceptos. Se edita en ContaGlass › Ajustes con «Editar».';
insert into public.conta_config (id) values (1) on conflict (id) do nothing;

-- ─── 3. Ejercicios ──────────────────────────────────────────────────────────
create table if not exists public.conta_ejercicios (
  ejercicio  smallint primary key check (ejercicio between 1990 and 2999),
  inicio     date not null,
  fin        date not null,
  cerrado    boolean not null default false,
  creado_en  timestamptz not null default now(),
  check (fin > inicio)
);
comment on table public.conta_ejercicios is
  'Ejercicios contables de ContaGlass: fechas de inicio y fin y si está cerrado (en uno cerrado no se cambia nada). Se '
  'crean solos, del 1 de enero al 31 de diciembre, la primera vez que hace falta.';

-- ─── 4. Plan de cuentas ─────────────────────────────────────────────────────
create table if not exists public.conta_cuentas (
  codigo         text primary key check (codigo ~ '^[0-9]{1,12}$'),
  descripcion    text not null check (char_length(btrim(descripcion)) between 1 and 200),
  -- La pone la base: true si el código tiene los dígitos de conta_config.
  auxiliar       boolean not null default false,
  -- Datos del tercero (clientes, proveedores, acreedores): salen en los libros de IVA.
  nif            text check (nif is null or char_length(nif) <= 20),
  direccion      text check (direccion is null or char_length(direccion) <= 300),
  cp             text check (cp is null or char_length(cp) <= 12),
  poblacion      text check (poblacion is null or char_length(poblacion) <= 120),
  provincia      text check (provincia is null or char_length(provincia) <= 80),
  telefono       text check (telefono is null or char_length(telefono) <= 60),
  email          text check (email is null or char_length(email) <= 200),
  cliente_id     uuid references public.clientes(id) on delete set null,
  observaciones  text check (observaciones is null or char_length(observaciones) <= 5000),
  origen         text not null default 'panel' check (origen in ('panel', 'plan', 'factuglass', 'contasol')),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
comment on table public.conta_cuentas is
  'Plan de cuentas de ContaGlass. Las cuentas con menos dígitos que conta_config.digitos son de grupo (1, 2, 3… '
  'dígitos); las que tienen exactamente esos dígitos son auxiliares y son las únicas que admiten apuntes. origen: plan '
  '(el Plan General Contable de partida), panel (creada a mano), factuglass (creada por el traspaso) o contasol '
  '(importada).';
create index if not exists conta_cuentas_descripcion_idx on public.conta_cuentas (lower(descripcion));
create index if not exists conta_cuentas_cliente_idx on public.conta_cuentas (cliente_id) where cliente_id is not null;

create or replace function public.conta_cuenta_antes()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_dig smallint;
begin
  select digitos into v_dig from public.conta_config where id = 1;
  new.codigo := btrim(new.codigo);
  if char_length(new.codigo) > v_dig then
    raise exception 'conta_cuenta_larga: la cuenta % tiene más de % dígitos', new.codigo, v_dig using errcode = 'P0001';
  end if;
  new.auxiliar := char_length(new.codigo) = v_dig;
  new.actualizado_en := now();
  if tg_op = 'UPDATE' then
    new.creado_en := old.creado_en;
    if not public.conta_importando() then new.origen := old.origen; end if;
    if old.auxiliar and not new.auxiliar and exists (select 1 from public.conta_apuntes a where a.cuenta = old.codigo) then
      raise exception 'conta_cuenta_con_apuntes: la cuenta % tiene apuntes y tiene que seguir siendo auxiliar', old.codigo using errcode = 'P0001';
    end if;
  elsif not public.conta_importando() and coalesce(current_setting('conta.interno', true), '') <> '1' then
    new.origen := 'panel';
  end if;
  return new;
end;
$$;
drop trigger if exists conta_cuenta_antes on public.conta_cuentas;
create trigger conta_cuenta_antes before insert or update on public.conta_cuentas
  for each row execute function public.conta_cuenta_antes();

create or replace function public.conta_config_al_editar()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), old.actualizado_por);
  if new.digitos is distinct from old.digitos then
    if exists (select 1 from public.conta_apuntes) then
      raise exception 'conta_digitos_con_apuntes: los dígitos de las cuentas no se pueden cambiar cuando ya hay apuntes' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists conta_config_al_editar on public.conta_config;
create trigger conta_config_al_editar before update on public.conta_config
  for each row execute function public.conta_config_al_editar();

-- Al cambiar los dígitos (solo sin apuntes), se recalcula qué cuentas son auxiliares.
create or replace function public.conta_config_despues()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.digitos is distinct from old.digitos then
    update public.conta_cuentas set auxiliar = (char_length(codigo) = new.digitos) where auxiliar is distinct from (char_length(codigo) = new.digitos);
  end if;
  return null;
end;
$$;
drop trigger if exists conta_config_despues on public.conta_config;
create trigger conta_config_despues after update on public.conta_config
  for each row execute function public.conta_config_despues();

-- ─── 5. Diario ──────────────────────────────────────────────────────────────
create table if not exists public.conta_numeracion (
  ejercicio smallint not null,
  clave     text not null check (clave in ('asiento', 'iva_repercutido', 'iva_soportado')),
  ultimo    integer not null default 0 check (ultimo >= 0),
  primary key (ejercicio, clave)
);
comment on table public.conta_numeracion is 'Contadores de ContaGlass por ejercicio: número de asiento y de registro de cada libro de IVA.';

create table if not exists public.conta_asientos (
  id                   uuid primary key default gen_random_uuid(),
  ejercicio            smallint not null references public.conta_ejercicios(ejercicio) on delete restrict,
  -- Libro de diario (ContaSOL admite varios; lo normal es uno, el 1).
  diario               smallint not null default 1 check (diario between 0 and 999),
  numero               integer not null check (numero > 0),
  fecha                date not null,
  concepto             text not null default '' check (char_length(concepto) <= 200),
  tipo                 text not null default 'normal' check (tipo in ('normal', 'apertura', 'regularizacion', 'cierre')),
  origen               text not null default 'manual' check (origen in ('manual', 'factuglass', 'contasol')),
  -- Enlace con FactuGlass: la factura o el cobro del que sale el asiento (uno de los dos, o ninguno).
  ventas_documento_id  uuid references public.ventas_documentos(id) on delete set null,
  ventas_cobro_id      uuid references public.ventas_cobros(id) on delete set null,
  -- Total del debe (igual al del haber).
  importe              numeric(14,2) not null default 0,
  creado_por           uuid default auth.uid(),
  creado_en            timestamptz not null default now(),
  actualizado_en       timestamptz not null default now(),
  constraint conta_asientos_un_origen check (ventas_documento_id is null or ventas_cobro_id is null)
);
comment on table public.conta_asientos is
  'Asientos del diario de ContaGlass: número por ejercicio, fecha, concepto y de dónde sale (a mano, traspasado de '
  'FactuGlass o importado de ContaSOL). ventas_documento_id / ventas_cobro_id: la factura o el cobro de FactuGlass '
  'traspasado; mientras exista el asiento, no se vuelve a traspasar.';
create unique index if not exists conta_asientos_documento_uidx on public.conta_asientos (ventas_documento_id) where ventas_documento_id is not null;
create unique index if not exists conta_asientos_cobro_uidx on public.conta_asientos (ventas_cobro_id) where ventas_cobro_id is not null;
create index if not exists conta_asientos_fecha_idx on public.conta_asientos (ejercicio, fecha, numero);
-- El número no es único: en lo importado de ContaSOL un asiento es «diario + fecha + número» y puede repetirse.
create index if not exists conta_asientos_numero_idx on public.conta_asientos (ejercicio, numero);

create table if not exists public.conta_apuntes (
  id             uuid primary key default gen_random_uuid(),
  asiento_id     uuid not null references public.conta_asientos(id) on delete cascade,
  orden          integer not null,
  -- Copia del asiento, para que el mayor y los balances no tengan que cruzar tablas.
  ejercicio      smallint not null,
  fecha          date not null,
  cuenta         text not null references public.conta_cuentas(codigo) on update cascade on delete restrict,
  concepto       text not null default '' check (char_length(concepto) <= 200),
  documento      text check (documento is null or char_length(documento) <= 40),
  debe           numeric(14,2) not null default 0,
  haber          numeric(14,2) not null default 0,
  contrapartida  text check (contrapartida is null or contrapartida ~ '^[0-9]{1,12}$'),
  punteado       boolean not null default false,
  constraint conta_apuntes_un_lado check (debe = 0 or haber = 0)
);
comment on table public.conta_apuntes is
  'Apuntes de cada asiento: cuenta auxiliar, concepto, documento e importe al debe o al haber. Solo los escriben las '
  'funciones de ContaGlass (un asiento siempre cuadra).';
create index if not exists conta_apuntes_asiento_idx on public.conta_apuntes (asiento_id, orden);
create index if not exists conta_apuntes_cuenta_idx on public.conta_apuntes (cuenta, fecha);
create index if not exists conta_apuntes_ejercicio_idx on public.conta_apuntes (ejercicio, fecha);

-- ─── 6. Libros de IVA ───────────────────────────────────────────────────────
create table if not exists public.conta_iva (
  id               uuid primary key default gen_random_uuid(),
  libro            text not null check (libro in ('repercutido', 'soportado')),
  ejercicio        smallint not null references public.conta_ejercicios(ejercicio) on delete restrict,
  numero           integer not null check (numero > 0),
  fecha            date not null,
  fecha_operacion  date,
  cuenta           text references public.conta_cuentas(codigo) on update cascade on delete restrict,
  nombre           text not null default '' check (char_length(nombre) <= 200),
  nif              text check (nif is null or char_length(nif) <= 20),
  factura          text check (factura is null or char_length(factura) <= 40),
  tipo_operacion   text not null default 'interior'
                   check (tipo_operacion in ('interior', 'intracomunitaria', 'exportacion', 'importacion', 'inversion_sujeto_pasivo', 'exenta', 'no_sujeta')),
  -- [{"base": 100, "iva_pct": 21, "cuota": 21, "recargo_pct": 0, "recargo": 0}, …]
  lineas           jsonb not null default '[]'::jsonb check (jsonb_typeof(lineas) = 'array'),
  base             numeric(14,2) not null default 0,
  cuota            numeric(14,2) not null default 0,
  recargo          numeric(14,2) not null default 0,
  retencion_pct    numeric(5,2) not null default 0,
  retencion        numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  deducible        boolean not null default true,
  bien_inversion   boolean not null default false,
  en_347           boolean not null default true,
  asiento_id       uuid references public.conta_asientos(id) on delete cascade,
  origen           text not null default 'manual' check (origen in ('manual', 'factuglass', 'contasol')),
  creado_en        timestamptz not null default now()
);
comment on table public.conta_iva is
  'Libros de IVA de ContaGlass: repercutido (facturas emitidas) y soportado (facturas recibidas). Cada registro lleva '
  'el tercero, la factura, las bases con su tipo de IVA y de recargo, la retención y el asiento del que sale (si se '
  'borra el asiento, se va con él).';
create index if not exists conta_iva_fecha_idx on public.conta_iva (libro, ejercicio, fecha, numero);
create index if not exists conta_iva_numero_idx on public.conta_iva (libro, ejercicio, numero);
create index if not exists conta_iva_asiento_idx on public.conta_iva (asiento_id) where asiento_id is not null;

-- ─── 7. FactuGlass: la cuenta contable de cada cosa ─────────────────────────
alter table public.clientes
  add column if not exists cuenta_contable text check (cuenta_contable is null or cuenta_contable ~ '^[0-9]{3,12}$');
comment on column public.clientes.cuenta_contable is
  'Cuenta del cliente en ContaGlass (4300…). Vacía: el traspaso la crea con la raíz de clientes y su código.';
alter table public.ventas_familias
  add column if not exists cuenta_ventas text check (cuenta_ventas is null or cuenta_ventas ~ '^[0-9]{3,12}$');
alter table public.ventas_articulos
  add column if not exists cuenta_ventas text check (cuenta_ventas is null or cuenta_ventas ~ '^[0-9]{3,12}$');
alter table public.ventas_formas_pago
  add column if not exists cuenta_cobro text check (cuenta_cobro is null or cuenta_cobro ~ '^[0-9]{3,12}$');
comment on column public.ventas_familias.cuenta_ventas is 'Cuenta de ventas de la familia en ContaGlass (para el desglose por familia o por artículo).';
comment on column public.ventas_articulos.cuenta_ventas is 'Cuenta de ventas del artículo en ContaGlass (para el desglose por artículo).';
comment on column public.ventas_formas_pago.cuenta_cobro is
  'Cuenta de caja o banco de ContaGlass contra la que se apuntan los cobros con esta forma de pago. Vacía: la caja si es en efectivo y el banco si no.';

-- ─── 8. Funciones internas ──────────────────────────────────────────────────
-- «700» → 70000000 y «430.12» → 43000012 (con los dígitos de conta_config).
create or replace function public.conta_cuenta_completa(p text)
returns text language plpgsql stable security definer set search_path = public
as $$
declare
  v_dig smallint;
  v text := btrim(coalesce(p, ''));
  v_a text;
  v_b text;
begin
  select digitos into v_dig from public.conta_config where id = 1;
  if v ~ '^[0-9]+\.[0-9]*$' then
    v_a := split_part(v, '.', 1);
    v_b := split_part(v, '.', 2);
    if char_length(v_a) + char_length(v_b) >= v_dig then return v_a || v_b; end if;
    return v_a || lpad(v_b, v_dig - char_length(v_a), '0');
  end if;
  if v ~ '^[0-9]+$' and char_length(v) < v_dig then return rpad(v, v_dig, '0'); end if;
  return v;
end;
$$;

-- Devuelve la cuenta auxiliar completa y la crea si no existe (con la descripción dada o la de su cuenta de 3 dígitos).
create or replace function public.conta_asegurar_cuenta(p_codigo text, p_descripcion text, p_origen text)
returns text language plpgsql security definer set search_path = public
as $$
declare
  v text := public.conta_cuenta_completa(p_codigo);
begin
  if v !~ '^[0-9]{1,12}$' then
    raise exception 'conta_cuenta_no_valida: «%» no es una cuenta', coalesce(p_codigo, '') using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.conta_cuentas where codigo = v) then
    perform set_config('conta.interno', '1', true);
    insert into public.conta_cuentas (codigo, descripcion, origen)
    values (v, left(coalesce(nullif(btrim(p_descripcion), ''), (select c.descripcion from public.conta_cuentas c where c.codigo = left(v, 3)), 'Cuenta ' || v), 200), p_origen)
    on conflict (codigo) do nothing;
    perform set_config('conta.interno', '', true);
  end if;
  return v;
end;
$$;

-- El ejercicio de una fecha (lo crea, de enero a diciembre, si no hay ninguno). Falla si está cerrado.
create or replace function public.conta_ejercicio_de(p_fecha date)
returns smallint language plpgsql security definer set search_path = public
as $$
declare
  e record;
  v smallint;
begin
  select ejercicio, cerrado into e from public.conta_ejercicios where p_fecha between inicio and fin order by ejercicio desc limit 1;
  if not found then
    v := extract(year from p_fecha)::smallint;
    insert into public.conta_ejercicios (ejercicio, inicio, fin) values (v, make_date(v, 1, 1), make_date(v, 12, 31))
    on conflict (ejercicio) do nothing;
    select ejercicio, cerrado into e from public.conta_ejercicios where p_fecha between inicio and fin order by ejercicio desc limit 1;
    if not found then
      raise exception 'conta_fecha_sin_ejercicio: la fecha % no cae en ningún ejercicio', to_char(p_fecha, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
  end if;
  if e.cerrado and not public.conta_importando() then
    raise exception 'conta_ejercicio_cerrado: el ejercicio % está cerrado', e.ejercicio using errcode = 'P0001';
  end if;
  return e.ejercicio;
end;
$$;

create or replace function public.conta_siguiente(p_ejercicio smallint, p_clave text)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v integer;
begin
  insert into public.conta_numeracion as c (ejercicio, clave, ultimo) values (p_ejercicio, p_clave, 1)
  on conflict (ejercicio, clave) do update set ultimo = c.ultimo + 1
  returning ultimo into v;
  return v;
end;
$$;

-- Registro de IVA (alta si p_id es null). Las cuotas que no vengan se calculan de la base y el porcentaje.
create or replace function public.conta_escribir_iva(p_id uuid, p_asiento uuid, p_ejercicio smallint, p_fecha date, p jsonb, p_origen text)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_libro text := coalesce(nullif(p->>'libro', ''), 'repercutido');
  v_lineas jsonb := '[]'::jsonb;
  l jsonb;
  b numeric; pct numeric; c numeric; rp numeric; r numeric;
  v_base numeric := 0; v_cuota numeric := 0; v_rec numeric := 0;
  v_retpct numeric := coalesce(nullif(p->>'retencion_pct', '')::numeric, 0);
  v_ret numeric;
  v_total numeric;
  v_cuenta text := nullif(btrim(coalesce(p->>'cuenta', '')), '');
  v_num integer;
begin
  if v_libro not in ('repercutido', 'soportado') then
    raise exception 'conta_iva_libro: el libro de IVA es «repercutido» o «soportado»' using errcode = 'P0001';
  end if;
  for l in select * from jsonb_array_elements(case when jsonb_typeof(p->'lineas') = 'array' then p->'lineas' else '[]'::jsonb end) loop
    b := round(coalesce(nullif(l->>'base', '')::numeric, 0), 2);
    pct := coalesce(nullif(l->>'iva_pct', '')::numeric, 0);
    c := round(coalesce(nullif(l->>'cuota', '')::numeric, b * pct / 100), 2);
    rp := coalesce(nullif(l->>'recargo_pct', '')::numeric, 0);
    r := round(coalesce(nullif(l->>'recargo', '')::numeric, b * rp / 100), 2);
    if b = 0 and c = 0 and r = 0 then continue; end if;
    v_lineas := v_lineas || jsonb_build_object('base', b, 'iva_pct', pct, 'cuota', c, 'recargo_pct', rp, 'recargo', r);
    v_base := v_base + b; v_cuota := v_cuota + c; v_rec := v_rec + r;
  end loop;
  v_ret := round(coalesce(nullif(p->>'retencion', '')::numeric, v_base * v_retpct / 100), 2);
  v_total := round(coalesce(case when public.conta_importando() then nullif(p->>'total', '')::numeric end, v_base + v_cuota + v_rec - v_ret), 2);
  if v_cuenta is not null then
    v_cuenta := public.conta_cuenta_completa(v_cuenta);
    if not exists (select 1 from public.conta_cuentas where codigo = v_cuenta) then
      if public.conta_importando() then
        v_cuenta := public.conta_asegurar_cuenta(v_cuenta, p->>'nombre', 'contasol');
      else
        raise exception 'conta_cuenta_no_existe: la cuenta % no existe', v_cuenta using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_id is null then
    v_num := case when public.conta_importando() then nullif(p->>'numero', '')::integer end;
    if v_num is null then
      v_num := public.conta_siguiente(p_ejercicio, 'iva_' || v_libro);
    else
      insert into public.conta_numeracion as n (ejercicio, clave, ultimo) values (p_ejercicio, 'iva_' || v_libro, v_num)
      on conflict (ejercicio, clave) do update set ultimo = greatest(n.ultimo, excluded.ultimo);
    end if;
    insert into public.conta_iva (libro, ejercicio, numero, fecha, fecha_operacion, cuenta, nombre, nif, factura, tipo_operacion, lineas,
                                  base, cuota, recargo, retencion_pct, retencion, total, deducible, bien_inversion, en_347, asiento_id, origen)
    values (v_libro, p_ejercicio, v_num, p_fecha, nullif(p->>'fecha_operacion', '')::date, v_cuenta, left(coalesce(p->>'nombre', ''), 200),
            nullif(left(btrim(coalesce(p->>'nif', '')), 20), ''), nullif(left(btrim(coalesce(p->>'factura', '')), 40), ''),
            coalesce(nullif(p->>'tipo_operacion', ''), 'interior'), v_lineas, v_base, v_cuota, v_rec, v_retpct, v_ret, v_total,
            coalesce((p->>'deducible')::boolean, true), coalesce((p->>'bien_inversion')::boolean, false), coalesce((p->>'en_347')::boolean, true),
            p_asiento, p_origen)
    returning id into v_id;
  else
    update public.conta_iva set
      libro = v_libro, ejercicio = p_ejercicio, fecha = p_fecha, fecha_operacion = nullif(p->>'fecha_operacion', '')::date, cuenta = v_cuenta,
      nombre = left(coalesce(p->>'nombre', ''), 200), nif = nullif(left(btrim(coalesce(p->>'nif', '')), 20), ''),
      factura = nullif(left(btrim(coalesce(p->>'factura', '')), 40), ''), tipo_operacion = coalesce(nullif(p->>'tipo_operacion', ''), 'interior'),
      lineas = v_lineas, base = v_base, cuota = v_cuota, recargo = v_rec, retencion_pct = v_retpct, retencion = v_ret, total = v_total,
      deducible = coalesce((p->>'deducible')::boolean, true), bien_inversion = coalesce((p->>'bien_inversion')::boolean, false),
      en_347 = coalesce((p->>'en_347')::boolean, true), asiento_id = coalesce(p_asiento, asiento_id)
    where id = v_id;
  end if;
  return v_id;
end;
$$;

-- Escribe un asiento entero (alta si p_id es null): comprueba el ejercicio, las cuentas y que cuadre.
--   p: {fecha, concepto, tipo, apuntes: [{cuenta, concepto, documento, debe, haber, contrapartida}], iva: {…} | null}
-- En una importación (conta_importando) respeta el número y el diario, crea las cuentas que falten y no exige cuadre.
create or replace function public.conta_escribir_asiento(p_id uuid, p jsonb, p_origen text, p_doc uuid, p_cobro uuid)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_imp boolean := public.conta_importando();
  v_id uuid := p_id;
  v_fecha date := nullif(p->>'fecha', '')::date;
  v_ej smallint;
  v_num integer;
  v_diario smallint := 1;
  v_ant public.conta_asientos%rowtype;
  v_aps jsonb := case when jsonb_typeof(p->'apuntes') = 'array' then p->'apuntes' else '[]'::jsonb end;
  ap jsonb;
  v_orden integer := 0;
  v_debe numeric := 0;
  v_haber numeric := 0;
  d numeric; h numeric;
  v_cuenta text;
  v_contra text;
  v_iva uuid;
  v_importe numeric;
begin
  -- El importe del asiento (la suma del debe) se calcula antes de escribirlo, para guardarlo de una vez.
  select coalesce(sum(round(coalesce(nullif(x->>'debe', '')::numeric, 0), 2)), 0) into v_importe from jsonb_array_elements(v_aps) x;
  if v_fecha is null then
    raise exception 'conta_asiento_sin_fecha: el asiento necesita una fecha' using errcode = 'P0001';
  end if;
  v_ej := public.conta_ejercicio_de(v_fecha);
  if jsonb_array_length(v_aps) < 2 and not v_imp then
    raise exception 'conta_asiento_incompleto: un asiento necesita al menos dos apuntes' using errcode = 'P0001';
  end if;

  if v_id is null then
    if v_imp then
      v_num := nullif(p->>'numero', '')::integer;
      v_diario := coalesce(nullif(p->>'diario', '')::smallint, 1);
    end if;
    if v_num is null then
      v_num := public.conta_siguiente(v_ej, 'asiento');
    else
      insert into public.conta_numeracion as n (ejercicio, clave, ultimo) values (v_ej, 'asiento', v_num)
      on conflict (ejercicio, clave) do update set ultimo = greatest(n.ultimo, excluded.ultimo);
    end if;
    insert into public.conta_asientos (ejercicio, diario, numero, fecha, concepto, tipo, origen, ventas_documento_id, ventas_cobro_id, importe)
    values (v_ej, v_diario, v_num, v_fecha, left(coalesce(p->>'concepto', ''), 200), coalesce(nullif(p->>'tipo', ''), 'normal'), p_origen, p_doc, p_cobro, v_importe)
    returning id into v_id;
  else
    select * into v_ant from public.conta_asientos where id = v_id for update;
    if not found then
      raise exception 'conta_asiento_no_existe: ese asiento ya no existe' using errcode = 'P0001';
    end if;
    perform public.conta_ejercicio_de(v_ant.fecha);
    v_num := case when v_ant.ejercicio = v_ej then v_ant.numero else public.conta_siguiente(v_ej, 'asiento') end;
    update public.conta_asientos set ejercicio = v_ej, numero = v_num, fecha = v_fecha, concepto = left(coalesce(p->>'concepto', ''), 200),
           tipo = coalesce(nullif(p->>'tipo', ''), tipo), importe = v_importe, actualizado_en = now()
     where id = v_id;
    delete from public.conta_apuntes where asiento_id = v_id;
  end if;

  for ap in select * from jsonb_array_elements(v_aps) loop
    d := round(coalesce(nullif(ap->>'debe', '')::numeric, 0), 2);
    h := round(coalesce(nullif(ap->>'haber', '')::numeric, 0), 2);
    if d <> 0 and h <> 0 then
      raise exception 'conta_apunte_doble: un apunte va al debe o al haber, no a los dos' using errcode = 'P0001';
    end if;
    if d = 0 and h = 0 and not v_imp then
      raise exception 'conta_apunte_sin_importe: hay un apunte sin importe' using errcode = 'P0001';
    end if;
    v_cuenta := public.conta_cuenta_completa(ap->>'cuenta');
    if not exists (select 1 from public.conta_cuentas where codigo = v_cuenta and auxiliar) then
      if v_imp and v_cuenta ~ '^[0-9]{1,12}$' and not exists (select 1 from public.conta_cuentas where codigo = v_cuenta) then
        v_cuenta := public.conta_asegurar_cuenta(v_cuenta, null, 'contasol');
      elsif not v_imp or not exists (select 1 from public.conta_cuentas where codigo = v_cuenta) then
        raise exception 'conta_cuenta_no_existe: la cuenta % no existe o no es una cuenta auxiliar', coalesce(nullif(v_cuenta, ''), '(vacía)') using errcode = 'P0001';
      end if;
    end if;
    v_contra := nullif(public.conta_cuenta_completa(ap->>'contrapartida'), '');
    if v_contra !~ '^[0-9]{1,12}$' then v_contra := null; end if;
    v_orden := v_orden + 1;
    insert into public.conta_apuntes (asiento_id, orden, ejercicio, fecha, cuenta, concepto, documento, debe, haber, contrapartida, punteado)
    values (v_id, v_orden, v_ej, v_fecha, v_cuenta, left(coalesce(ap->>'concepto', ''), 200), nullif(left(btrim(coalesce(ap->>'documento', '')), 40), ''),
            d, h, v_contra, coalesce((ap->>'punteado')::boolean, false));
    v_debe := v_debe + d;
    v_haber := v_haber + h;
  end loop;
  if v_debe <> v_haber and not v_imp then
    raise exception 'conta_asiento_descuadrado: el debe (%) y el haber (%) no coinciden', v_debe, v_haber using errcode = 'P0001';
  end if;

  -- Registro de IVA del asiento: si «iva» viene, se crea o se cambia; si viene a null, se quita; si no viene, se deja.
  if p ? 'iva' then
    select id into v_iva from public.conta_iva where asiento_id = v_id order by creado_en limit 1;
    if jsonb_typeof(p->'iva') = 'object' then
      perform public.conta_escribir_iva(v_iva, v_id, v_ej, v_fecha, p->'iva', p_origen);
    elsif v_iva is not null then
      delete from public.conta_iva where asiento_id = v_id;
    end if;
  else
    update public.conta_iva set fecha = v_fecha, ejercicio = v_ej where asiento_id = v_id and (fecha <> v_fecha or ejercicio <> v_ej);
  end if;
  return v_id;
end;
$$;

-- ─── 9. Diario: guardar, borrar y puntear ───────────────────────────────────
create or replace function public.conta_guardar_asiento(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
begin
  perform public.conta_exigir_edicion();
  return public.conta_escribir_asiento(p_id, coalesce(p, '{}'::jsonb), 'manual', null, null);
end;
$$;

create or replace function public.conta_borrar_asiento(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_fecha date;
begin
  perform public.conta_exigir_edicion();
  select fecha into v_fecha from public.conta_asientos where id = p_id for update;
  if not found then
    raise exception 'conta_asiento_no_existe: ese asiento ya no existe' using errcode = 'P0001';
  end if;
  perform public.conta_ejercicio_de(v_fecha);
  delete from public.conta_asientos where id = p_id;
end;
$$;

create or replace function public.conta_puntear(p_apuntes uuid[], p_valor boolean)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v integer;
begin
  perform public.conta_exigir_edicion();
  update public.conta_apuntes set punteado = coalesce(p_valor, true) where id = any(p_apuntes) and punteado is distinct from coalesce(p_valor, true);
  get diagnostics v = row_count;
  return v;
end;
$$;

create or replace function public.conta_guardar_ejercicio(p_ejercicio integer, p_inicio date, p_fin date, p_cerrado boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform public.conta_exigir_edicion();
  if p_inicio is null or p_fin is null or p_fin <= p_inicio then
    raise exception 'conta_ejercicio_fechas: el fin del ejercicio tiene que ser posterior al inicio' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.conta_ejercicios e where e.ejercicio <> p_ejercicio and e.inicio <= p_fin and e.fin >= p_inicio) then
    raise exception 'conta_ejercicio_solapado: esas fechas se pisan con otro ejercicio' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.conta_asientos a where a.ejercicio = p_ejercicio and (a.fecha < p_inicio or a.fecha > p_fin)) then
    raise exception 'conta_ejercicio_con_asientos: hay asientos de ese ejercicio fuera de esas fechas' using errcode = 'P0001';
  end if;
  insert into public.conta_ejercicios as e (ejercicio, inicio, fin, cerrado) values (p_ejercicio::smallint, p_inicio, p_fin, coalesce(p_cerrado, false))
  on conflict (ejercicio) do update set inicio = excluded.inicio, fin = excluded.fin, cerrado = excluded.cerrado;
end;
$$;

-- ─── 10. Enlace con FactuGlass ──────────────────────────────────────────────
-- La cuenta del cliente: la de su ficha o, si no tiene, raíz + código (o el siguiente libre). La crea si hace falta.
create or replace function public.conta_cuenta_de_cliente(p_cliente uuid, p_nombre text, p_nif text)
returns text language plpgsql security definer set search_path = public
as $$
declare
  cfg public.conta_config;
  c record;
  v text;
  v_largo integer;
  v_n bigint;
begin
  select * into cfg from public.conta_config where id = 1;
  v_largo := cfg.digitos - char_length(cfg.raiz_clientes);
  if p_cliente is null then
    return public.conta_asegurar_cuenta(cfg.raiz_clientes, 'Clientes varios', 'factuglass');
  end if;
  select id, codigo, nombre, nif, direccion, cp, poblacion, provincia, telefono, email, cuenta_contable into c from public.clientes where id = p_cliente;
  if not found then
    return public.conta_asegurar_cuenta(cfg.raiz_clientes, 'Clientes varios', 'factuglass');
  end if;
  if c.cuenta_contable is not null then
    v := public.conta_asegurar_cuenta(c.cuenta_contable, c.nombre, 'factuglass');
  else
    if c.codigo is not null and char_length(c.codigo::text) <= v_largo then
      v := cfg.raiz_clientes || lpad(c.codigo::text, v_largo, '0');
      if exists (select 1 from public.conta_cuentas k where k.codigo = v and k.cliente_id is distinct from p_cliente and k.cliente_id is not null) then
        v := null;
      end if;
    end if;
    if v is null then
      select coalesce(max(substr(k.codigo, char_length(cfg.raiz_clientes) + 1)::bigint), 0) + 1 into v_n
        from public.conta_cuentas k where k.auxiliar and k.codigo like cfg.raiz_clientes || '%';
      v := cfg.raiz_clientes || lpad(v_n::text, v_largo, '0');
    end if;
    v := public.conta_asegurar_cuenta(v, c.nombre, 'factuglass');
    update public.clientes set cuenta_contable = v where id = p_cliente;
  end if;
  update public.conta_cuentas k set
    cliente_id = p_cliente, nif = coalesce(k.nif, c.nif), direccion = coalesce(k.direccion, c.direccion), cp = coalesce(k.cp, c.cp),
    poblacion = coalesce(k.poblacion, c.poblacion), provincia = coalesce(k.provincia, c.provincia),
    telefono = coalesce(k.telefono, left(c.telefono, 60)), email = coalesce(k.email, c.email)
  where k.codigo = v and (k.cliente_id is distinct from p_cliente or k.nif is null);
  return v;
end;
$$;

-- Añade un apunte a la lista: sin importe no añade nada; con importe negativo lo pasa al otro lado.
create or replace function public.conta_ap(p_lista jsonb, p_cuenta text, p_lado text, p_importe numeric, p_concepto text, p_documento text)
returns jsonb language sql immutable set search_path = ''
as $$
  select case
    when coalesce(p_importe, 0) = 0 then p_lista
    else p_lista || jsonb_build_object(
      'cuenta', p_cuenta, 'concepto', p_concepto, 'documento', p_documento,
      'debe', case when (p_lado = 'D') = (p_importe > 0) then abs(p_importe) else 0 end,
      'haber', case when (p_lado = 'D') = (p_importe > 0) then 0 else abs(p_importe) end)
  end
$$;

-- El asiento (y el registro de IVA) de una factura emitida de FactuGlass, como lo hace el traspaso de Factusol:
-- cliente (y retención) al debe; ventas (una cuenta, o por familia o artículo), IVA y recargo al haber.
create or replace function public.conta_asiento_de_factura(p_doc uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  cfg public.conta_config;
  d public.ventas_documentos%rowtype;
  v_num text;
  v_concepto text;
  v_cliente text;
  v_ventas text;
  v_ap jsonb := '[]'::jsonb;
  v_cuentas text[] := '{}';
  v_importes numeric[] := '{}';
  v_neto numeric := 0;
  v_resto numeric;
  v_parte numeric;
  r record;
  i integer;
  v_iva jsonb := null;
  v_lineas jsonb;
begin
  select * into cfg from public.conta_config where id = 1;
  select * into d from public.ventas_documentos where id = p_doc;
  if not found or d.tipo <> 'factura' or d.estado <> 'emitida' then
    raise exception 'conta_factura_no_emitida: solo se traspasan facturas emitidas' using errcode = 'P0001';
  end if;
  if d.total + d.retencion_importe <> d.base_imponible + d.cuota_iva + d.cuota_recargo then
    raise exception 'conta_factura_no_cuadra: el total no es la base más el IVA y el recargo menos la retención' using errcode = 'P0001';
  end if;
  v_num := d.serie || '-' || case when d.origen = 'factusol' then lpad(d.numero::text, 6, '0') else d.ejercicio::text || '-' || lpad(d.numero::text, 4, '0') end;
  v_concepto := left(btrim(cfg.texto_factura || ' ' || v_num || case when cfg.concepto_con_nombre then ' ' || d.cliente_nombre else '' end), 200);
  v_cliente := public.conta_cuenta_de_cliente(d.cliente_id, d.cliente_nombre, d.cliente_nif);

  v_ap := public.conta_ap(v_ap, v_cliente, 'D', d.total, v_concepto, v_num);
  v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(cfg.cuenta_retenciones, null, 'factuglass'), 'D', d.retencion_importe, v_concepto, v_num);

  -- Ventas: por cuenta según el desglose, repartiendo la base imponible en proporción a las líneas.
  if cfg.enlace_desglose <> 'ninguno' then
    for r in
      select coalesce(case when cfg.enlace_desglose = 'articulo' then nullif(a.cuenta_ventas, '') end, nullif(f.cuenta_ventas, ''), cfg.cuenta_ventas) as cuenta,
             sum(l.importe) as importe
        from public.ventas_lineas l
        left join public.ventas_articulos a on a.id = l.articulo_id
        left join public.ventas_familias f on f.id = a.familia_id
       where l.documento_id = d.id
       group by 1 having sum(l.importe) <> 0
       order by abs(sum(l.importe)) desc, 1
    loop
      v_cuentas := v_cuentas || r.cuenta;
      v_importes := v_importes || r.importe;
      v_neto := v_neto + r.importe;
    end loop;
  end if;
  if coalesce(array_length(v_cuentas, 1), 0) = 0 or v_neto = 0 then
    v_ventas := case when d.base_imponible < 0 and cfg.cuenta_devoluciones is not null then cfg.cuenta_devoluciones else cfg.cuenta_ventas end;
    v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(v_ventas, null, 'factuglass'), 'H', d.base_imponible, v_concepto, v_num);
  else
    v_resto := d.base_imponible;
    for i in reverse array_length(v_cuentas, 1)..1 loop
      v_parte := case when i = 1 then v_resto else round(d.base_imponible * v_importes[i] / v_neto, 2) end;
      v_resto := v_resto - v_parte;
      v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(v_cuentas[i], null, 'factuglass'), 'H', v_parte, v_concepto, v_num);
    end loop;
  end if;
  v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(cfg.cuenta_iva_repercutido, null, 'factuglass'), 'H', d.cuota_iva, v_concepto, v_num);
  v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(coalesce(cfg.cuenta_recargo_repercutido, cfg.cuenta_iva_repercutido), null, 'factuglass'),
                          'H', d.cuota_recargo, v_concepto, v_num);

  if cfg.enlace_iva then
    select coalesce(jsonb_agg(jsonb_build_object('base', x->'base', 'iva_pct', x->'iva_pct', 'cuota', x->'cuota',
                                                 'recargo_pct', coalesce(x->'recargo_pct', '0'::jsonb), 'recargo', coalesce(x->'recargo', '0'::jsonb))), '[]'::jsonb)
      into v_lineas from jsonb_array_elements(d.desglose) x;
    if jsonb_array_length(v_lineas) = 0 then
      v_lineas := jsonb_build_array(jsonb_build_object('base', d.base_imponible, 'iva_pct', 0, 'cuota', d.cuota_iva, 'recargo_pct', 0, 'recargo', d.cuota_recargo));
    end if;
    v_iva := jsonb_build_object(
      'libro', 'repercutido', 'cuenta', v_cliente, 'nombre', d.cliente_nombre, 'nif', d.cliente_nif, 'factura', v_num,
      'tipo_operacion', case d.regimen_iva when 'general' then 'interior' when 'exento' then 'exenta' when 'intracomunitario' then 'intracomunitaria'
                                           when 'exportacion' then 'exportacion' else 'inversion_sujeto_pasivo' end,
      'lineas', v_lineas, 'retencion_pct', d.retencion_pct, 'retencion', d.retencion_importe);
  end if;
  return jsonb_build_object('fecha', d.fecha, 'concepto', v_concepto, 'apuntes', v_ap) || case when v_iva is null then '{}'::jsonb else jsonb_build_object('iva', v_iva) end;
end;
$$;

-- El asiento de un cobro de una factura emitida: caja o banco al debe, cliente al haber (una devolución, al revés).
create or replace function public.conta_asiento_de_cobro(p_cobro uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  cfg public.conta_config;
  c public.ventas_cobros%rowtype;
  d public.ventas_documentos%rowtype;
  fp record;
  v_num text;
  v_concepto text;
  v_cliente text;
  v_tesoreria text;
  v_ap jsonb := '[]'::jsonb;
begin
  select * into cfg from public.conta_config where id = 1;
  select * into c from public.ventas_cobros where id = p_cobro;
  if not found then
    raise exception 'conta_cobro_no_existe: ese cobro ya no existe' using errcode = 'P0001';
  end if;
  select * into d from public.ventas_documentos where id = c.documento_id;
  if d.tipo <> 'factura' or d.estado <> 'emitida' then
    raise exception 'conta_cobro_sin_factura: solo se traspasan los cobros de facturas emitidas' using errcode = 'P0001';
  end if;
  select f.cuenta_cobro, f.efectivo, f.descripcion into fp from public.ventas_formas_pago f where f.id = coalesce(c.forma_pago_id, d.forma_pago_id);
  v_tesoreria := coalesce(nullif(fp.cuenta_cobro, ''), case when coalesce(fp.efectivo, false) then cfg.cuenta_caja else cfg.cuenta_banco end);
  v_num := d.serie || '-' || case when d.origen = 'factusol' then lpad(d.numero::text, 6, '0') else d.ejercicio::text || '-' || lpad(d.numero::text, 4, '0') end;
  v_concepto := left(btrim(cfg.texto_cobro || ' ' || v_num || case when cfg.concepto_con_nombre then ' ' || d.cliente_nombre else '' end), 200);
  v_cliente := public.conta_cuenta_de_cliente(d.cliente_id, d.cliente_nombre, d.cliente_nif);
  v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(v_tesoreria, null, 'factuglass'), 'D', c.importe, v_concepto, v_num);
  v_ap := public.conta_ap(v_ap, v_cliente, 'H', c.importe, v_concepto, v_num);
  return jsonb_build_object('fecha', c.fecha, 'concepto', v_concepto, 'apuntes', v_ap);
end;
$$;

-- Traspasa a la contabilidad las facturas emitidas y los cobros de FactuGlass de un rango de fechas que aún no
-- tengan asiento (como «Facturas entre fechas» de ContaSOL). Lo importado de Factusol, solo si se pide.
create or replace function public.conta_traspasar_ventas(p_desde date, p_hasta date, p_facturas boolean default true, p_cobros boolean default true,
                                                         p_importadas boolean default false)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_facturas integer := 0;
  v_cobros integer := 0;
  v_omitidos jsonb := '[]'::jsonb;
  v_asiento jsonb;
begin
  perform public.conta_exigir_edicion();
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'conta_traspaso_fechas: indica desde qué fecha y hasta cuál' using errcode = 'P0001';
  end if;
  if coalesce(p_facturas, true) then
    for r in
      select d.id, d.serie, d.numero, d.ejercicio from public.ventas_documentos d
       where d.tipo = 'factura' and d.estado = 'emitida' and d.fecha between p_desde and p_hasta
         and (coalesce(p_importadas, false) or d.origen = 'panel')
         and not exists (select 1 from public.conta_asientos a where a.ventas_documento_id = d.id)
       order by d.fecha, d.serie, d.numero
    loop
      begin
        v_asiento := public.conta_asiento_de_factura(r.id);
        if jsonb_array_length(v_asiento->'apuntes') < 2 then
          v_omitidos := v_omitidos || jsonb_build_object('tipo', 'factura', 'documento', r.serie || '-' || r.numero, 'motivo', 'La factura no tiene importe');
        else
          perform public.conta_escribir_asiento(null, v_asiento, 'factuglass', r.id, null);
          v_facturas := v_facturas + 1;
        end if;
      exception when others then
        v_omitidos := v_omitidos || jsonb_build_object('tipo', 'factura', 'documento', r.serie || '-' || r.numero, 'motivo', sqlerrm);
      end;
    end loop;
  end if;
  if coalesce(p_cobros, true) then
    for r in
      select c.id, d.serie, d.numero from public.ventas_cobros c
        join public.ventas_documentos d on d.id = c.documento_id
       where d.tipo = 'factura' and d.estado = 'emitida' and c.fecha between p_desde and p_hasta
         and (coalesce(p_importadas, false) or c.origen = 'panel')
         and not exists (select 1 from public.conta_asientos a where a.ventas_cobro_id = c.id)
       order by c.fecha, d.serie, d.numero
    loop
      begin
        v_asiento := public.conta_asiento_de_cobro(r.id);
        perform public.conta_escribir_asiento(null, v_asiento, 'factuglass', null, r.id);
        v_cobros := v_cobros + 1;
      exception when others then
        v_omitidos := v_omitidos || jsonb_build_object('tipo', 'cobro', 'documento', r.serie || '-' || r.numero, 'motivo', sqlerrm);
      end;
    end loop;
  end if;
  return jsonb_build_object('facturas', v_facturas, 'cobros', v_cobros, 'omitidos', v_omitidos);
end;
$$;

-- Traspasa una sola factura emitida (y sus cobros pendientes de traspasar): el botón «Pasar a ContaGlass» de la factura.
create or replace function public.conta_traspasar_factura(p_doc uuid)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  r record;
begin
  perform public.conta_exigir_edicion();
  select a.id into v_id from public.conta_asientos a where a.ventas_documento_id = p_doc;
  if v_id is null then
    v_id := public.conta_escribir_asiento(null, public.conta_asiento_de_factura(p_doc), 'factuglass', p_doc, null);
  end if;
  for r in
    select c.id from public.ventas_cobros c
     where c.documento_id = p_doc and not exists (select 1 from public.conta_asientos a where a.ventas_cobro_id = c.id)
     order by c.fecha, c.creado_en
  loop
    perform public.conta_escribir_asiento(null, public.conta_asiento_de_cobro(r.id), 'factuglass', null, r.id);
  end loop;
  return v_id;
end;
$$;

-- Qué documentos de FactuGlass están traspasados y a qué asiento (para la marca «ContaGlass» de sus listas), y
-- cuántos cobros suyos faltan por pasar.
create or replace function public.conta_traspasados(p_documentos uuid[])
returns table (documento_id uuid, asiento_id uuid, ejercicio smallint, numero integer, cobros_pendientes integer)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not coalesce(public.can_read_section('ventas'), false) and not coalesce(public.can_read_section('contabilidad'), false) then
    return;
  end if;
  return query
    select a.ventas_documento_id, a.id, a.ejercicio, a.numero,
           (select count(*)::integer from public.ventas_cobros c
             where c.documento_id = a.ventas_documento_id
               and not exists (select 1 from public.conta_asientos x where x.ventas_cobro_id = c.id))
      from public.conta_asientos a where a.ventas_documento_id = any(p_documentos);
end;
$$;

-- ─── 11. Consultas: sumas y saldos, mayor y resumen ─────────────────────────
create or replace function public.conta_sumas_y_saldos(p_ejercicio integer, p_desde date default null, p_hasta date default null, p_digitos integer default null)
returns table (cuenta text, descripcion text, debe numeric, haber numeric, saldo numeric)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.conta_exigir_lectura();
  return query
    select g.cuenta, k.descripcion, g.debe, g.haber, g.debe - g.haber
      from (select left(a.cuenta, coalesce(p_digitos, 12)) as cuenta, sum(a.debe) as debe, sum(a.haber) as haber
              from public.conta_apuntes a
             where a.ejercicio = p_ejercicio and (p_desde is null or a.fecha >= p_desde) and (p_hasta is null or a.fecha <= p_hasta)
             group by 1) g
      left join public.conta_cuentas k on k.codigo = g.cuenta
     order by g.cuenta;
end;
$$;

-- Mayor (extracto) de una cuenta o de todas las que empiezan por unos dígitos: saldo anterior y apuntes del periodo.
create or replace function public.conta_mayor(p_cuenta text, p_ejercicio integer, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_anterior numeric := 0;
  v_apuntes jsonb;
  v_patron text := replace(replace(btrim(coalesce(p_cuenta, '')), '%', ''), '_', '') || '%';
begin
  perform public.conta_exigir_lectura();
  if p_desde is not null then
    select coalesce(sum(a.debe - a.haber), 0) into v_anterior from public.conta_apuntes a
     where a.ejercicio = p_ejercicio and a.cuenta like v_patron and a.fecha < p_desde;
  end if;
  select coalesce(jsonb_agg(x order by x.fecha, x.numero, x.orden), '[]'::jsonb) into v_apuntes from (
    select a.id, a.asiento_id, s.numero, a.fecha, a.orden, a.cuenta, a.concepto, a.documento, a.debe, a.haber, a.punteado
      from public.conta_apuntes a join public.conta_asientos s on s.id = a.asiento_id
     where a.ejercicio = p_ejercicio and a.cuenta like v_patron
       and (p_desde is null or a.fecha >= p_desde) and (p_hasta is null or a.fecha <= p_hasta)
     order by a.fecha, s.numero, a.orden limit 5000) x;
  return jsonb_build_object('saldo_anterior', v_anterior, 'apuntes', v_apuntes);
end;
$$;

create or replace function public.conta_resumen()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_ej smallint;
begin
  perform public.conta_exigir_lectura();
  select coalesce((select e.ejercicio from public.conta_ejercicios e where current_date between e.inicio and e.fin order by e.ejercicio desc limit 1),
                  (select max(e.ejercicio) from public.conta_ejercicios e)) into v_ej;
  return jsonb_build_object(
    'ejercicio', v_ej,
    'ejercicios', (select coalesce(jsonb_agg(jsonb_build_object('ejercicio', e.ejercicio, 'inicio', e.inicio, 'fin', e.fin, 'cerrado', e.cerrado,
                       'descuadre', (select coalesce(sum(a.debe - a.haber), 0) from public.conta_apuntes a where a.ejercicio = e.ejercicio)) order by e.ejercicio desc), '[]'::jsonb)
                     from public.conta_ejercicios e),
    'cuentas', (select count(*) from public.conta_cuentas where auxiliar),
    'asientos', (select count(*) from public.conta_asientos a where a.ejercicio = v_ej),
    'iva_repercutido', (select count(*) from public.conta_iva i where i.ejercicio = v_ej and i.libro = 'repercutido'),
    'iva_soportado', (select count(*) from public.conta_iva i where i.ejercicio = v_ej and i.libro = 'soportado'),
    'descuadre', (select coalesce(sum(a.debe - a.haber), 0) from public.conta_apuntes a where a.ejercicio = v_ej),
    'facturas_sin_traspasar', (select count(*) from public.ventas_documentos d
                                where d.tipo = 'factura' and d.estado = 'emitida' and d.origen = 'panel'
                                  and not exists (select 1 from public.conta_asientos a where a.ventas_documento_id = d.id)),
    'cobros_sin_traspasar', (select count(*) from public.ventas_cobros c join public.ventas_documentos d on d.id = c.documento_id
                              where d.tipo = 'factura' and d.estado = 'emitida' and c.origen = 'panel'
                                and not exists (select 1 from public.conta_asientos a where a.ventas_cobro_id = c.id)));
end;
$$;

-- ─── 12. Importación de ContaSOL ────────────────────────────────────────────
-- El panel lee los .MDB de ContaSOL en el navegador y manda aquí, por lotes, lo que hay que guardar:
--   {digitos, ejercicios: [{ejercicio, inicio, fin}], cuentas: [{codigo, descripcion, nif, …}],
--    asientos: [{diario, numero, fecha, concepto, tipo, apuntes: […]}],
--    iva: [{libro, numero, fecha, …, asiento: {diario, fecha, numero}}]}
-- Se puede repetir: lo que ya llegó de ContaSOL se actualiza y lo hecho en el panel no se pisa.
create or replace function public.conta_importar_contasol(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  x jsonb;
  v_dig smallint;
  v_cuentas integer := 0;
  v_asientos integer := 0;
  v_apuntes integer := 0;
  v_iva integer := 0;
  v_omitidos jsonb := '[]'::jsonb;
  v_id uuid;
  v_fecha date;
  v_ej smallint;
  v_asiento uuid;
begin
  perform public.conta_exigir_edicion();
  perform set_config('conta.importando', '1', true);

  if nullif(p->>'digitos', '') is not null then
    v_dig := (p->>'digitos')::smallint;
    if v_dig <> (select digitos from public.conta_config where id = 1) then
      update public.conta_config set digitos = v_dig where id = 1;
    end if;
  end if;
  select digitos into v_dig from public.conta_config where id = 1;

  for x in select * from jsonb_array_elements(case when jsonb_typeof(p->'ejercicios') = 'array' then p->'ejercicios' else '[]'::jsonb end) loop
    insert into public.conta_ejercicios as e (ejercicio, inicio, fin)
    values ((x->>'ejercicio')::smallint, (x->>'inicio')::date, (x->>'fin')::date)
    on conflict (ejercicio) do update set inicio = least(e.inicio, excluded.inicio), fin = greatest(e.fin, excluded.fin);
  end loop;

  for x in select * from jsonb_array_elements(case when jsonb_typeof(p->'cuentas') = 'array' then p->'cuentas' else '[]'::jsonb end) loop
    if coalesce(x->>'codigo', '') !~ '^[0-9]{1,12}$' or char_length(x->>'codigo') > v_dig or btrim(coalesce(x->>'descripcion', '')) = '' then
      v_omitidos := v_omitidos || jsonb_build_object('tipo', 'cuenta', 'documento', coalesce(x->>'codigo', ''), 'motivo', 'Código o descripción no válidos');
      continue;
    end if;
    insert into public.conta_cuentas as k (codigo, descripcion, nif, direccion, cp, poblacion, provincia, telefono, email, origen)
    values (x->>'codigo', left(btrim(x->>'descripcion'), 200), nullif(left(btrim(coalesce(x->>'nif', '')), 20), ''),
            nullif(left(btrim(coalesce(x->>'direccion', '')), 300), ''), nullif(left(btrim(coalesce(x->>'cp', '')), 12), ''),
            nullif(left(btrim(coalesce(x->>'poblacion', '')), 120), ''), nullif(left(btrim(coalesce(x->>'provincia', '')), 80), ''),
            nullif(left(btrim(coalesce(x->>'telefono', '')), 60), ''), nullif(left(btrim(coalesce(x->>'email', '')), 200), ''), 'contasol')
    on conflict (codigo) do update set
      descripcion = case when k.origen in ('plan', 'contasol') then excluded.descripcion else k.descripcion end,
      nif = coalesce(excluded.nif, k.nif), direccion = coalesce(excluded.direccion, k.direccion), cp = coalesce(excluded.cp, k.cp),
      poblacion = coalesce(excluded.poblacion, k.poblacion), provincia = coalesce(excluded.provincia, k.provincia),
      telefono = coalesce(excluded.telefono, k.telefono), email = coalesce(excluded.email, k.email),
      origen = case when k.origen = 'plan' then 'contasol' else k.origen end;
    v_cuentas := v_cuentas + 1;
  end loop;

  for x in select * from jsonb_array_elements(case when jsonb_typeof(p->'asientos') = 'array' then p->'asientos' else '[]'::jsonb end) loop
    begin
      v_fecha := (x->>'fecha')::date;
      select a.id into v_id from public.conta_asientos a
       where a.origen = 'contasol' and a.fecha = v_fecha and a.numero = (x->>'numero')::integer and a.diario = coalesce(nullif(x->>'diario', '')::smallint, 1)
       limit 1;
      perform public.conta_escribir_asiento(v_id, x, 'contasol', null, null);
      v_asientos := v_asientos + 1;
      v_apuntes := v_apuntes + jsonb_array_length(coalesce(x->'apuntes', '[]'::jsonb));
    exception when others then
      v_omitidos := v_omitidos || jsonb_build_object('tipo', 'asiento', 'documento', coalesce(x->>'numero', '') || ' (' || coalesce(x->>'fecha', '') || ')', 'motivo', sqlerrm);
    end;
  end loop;

  for x in select * from jsonb_array_elements(case when jsonb_typeof(p->'iva') = 'array' then p->'iva' else '[]'::jsonb end) loop
    begin
      v_fecha := (x->>'fecha')::date;
      v_ej := public.conta_ejercicio_de(v_fecha);
      v_asiento := null;
      if jsonb_typeof(x->'asiento') = 'object' then
        select a.id into v_asiento from public.conta_asientos a
         where a.origen = 'contasol' and a.fecha = (x->'asiento'->>'fecha')::date and a.numero = (x->'asiento'->>'numero')::integer
           and a.diario = coalesce(nullif(x->'asiento'->>'diario', '')::smallint, 1)
         limit 1;
      end if;
      select i.id into v_id from public.conta_iva i
       where i.origen = 'contasol' and i.libro = coalesce(nullif(x->>'libro', ''), 'repercutido') and i.ejercicio = v_ej and i.numero = (x->>'numero')::integer
       limit 1;
      perform public.conta_escribir_iva(v_id, v_asiento, v_ej, v_fecha, x, 'contasol');
      v_iva := v_iva + 1;
    exception when others then
      v_omitidos := v_omitidos || jsonb_build_object('tipo', 'iva', 'documento', coalesce(x->>'libro', '') || ' ' || coalesce(x->>'numero', ''), 'motivo', sqlerrm);
    end;
  end loop;

  perform set_config('conta.importando', '', true);
  return jsonb_build_object('cuentas', v_cuentas, 'asientos', v_asientos, 'apuntes', v_apuntes, 'iva', v_iva, 'omitidos', v_omitidos);
end;
$$;

-- ─── 13. Permisos ───────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['conta_config', 'conta_ejercicios', 'conta_cuentas', 'conta_numeracion', 'conta_asientos', 'conta_apuntes', 'conta_iva'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  -- Con «Ver»: leer todo menos los contadores.
  foreach t in array array['conta_config', 'conta_ejercicios', 'conta_cuentas', 'conta_asientos', 'conta_apuntes', 'conta_iva'] loop
    execute format('drop policy if exists "acceso_panel_no_bloqueado" on public.%I', t);
    execute format('create policy "acceso_panel_no_bloqueado" on public.%I as restrictive for all to authenticated
                      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()))', t);
    execute format('drop policy if exists %I on public.%I', t || '_lectura', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_read_section(''contabilidad'')))',
                   t || '_lectura', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end;
$$;
-- Con «Editar»: el plan de cuentas se toca directamente; el diario y el IVA, solo con las funciones.
drop policy if exists conta_cuentas_alta on public.conta_cuentas;
create policy conta_cuentas_alta on public.conta_cuentas for insert to authenticated
  with check ((select public.can_edit_section('contabilidad')));
drop policy if exists conta_cuentas_cambio on public.conta_cuentas;
create policy conta_cuentas_cambio on public.conta_cuentas for update to authenticated
  using ((select public.can_edit_section('contabilidad'))) with check ((select public.can_edit_section('contabilidad')));
drop policy if exists conta_cuentas_baja on public.conta_cuentas;
create policy conta_cuentas_baja on public.conta_cuentas for delete to authenticated
  using ((select public.can_edit_section('contabilidad')));
grant insert (codigo, descripcion, nif, direccion, cp, poblacion, provincia, telefono, email, cliente_id, observaciones),
      update (descripcion, nif, direccion, cp, poblacion, provincia, telefono, email, cliente_id, observaciones),
      delete
  on public.conta_cuentas to authenticated;

drop policy if exists conta_config_editar on public.conta_config;
create policy conta_config_editar on public.conta_config for update to authenticated
  using ((select public.can_edit_section('contabilidad'))) with check ((select public.can_edit_section('contabilidad')));
grant update (digitos, enlace_iva, enlace_desglose, raiz_clientes, cuenta_ventas, cuenta_devoluciones, cuenta_iva_repercutido,
              cuenta_recargo_repercutido, cuenta_retenciones, cuenta_caja, cuenta_banco, texto_factura, texto_cobro, concepto_con_nombre)
  on public.conta_config to authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.conta_importando()', 'public.conta_exigir_edicion()', 'public.conta_exigir_lectura()', 'public.conta_cuenta_antes()',
    'public.conta_config_al_editar()', 'public.conta_config_despues()', 'public.conta_cuenta_completa(text)',
    'public.conta_asegurar_cuenta(text, text, text)', 'public.conta_ejercicio_de(date)', 'public.conta_siguiente(smallint, text)',
    'public.conta_escribir_iva(uuid, uuid, smallint, date, jsonb, text)', 'public.conta_escribir_asiento(uuid, jsonb, text, uuid, uuid)',
    'public.conta_guardar_asiento(uuid, jsonb)', 'public.conta_borrar_asiento(uuid)', 'public.conta_puntear(uuid[], boolean)',
    'public.conta_guardar_ejercicio(integer, date, date, boolean)', 'public.conta_cuenta_de_cliente(uuid, text, text)',
    'public.conta_ap(jsonb, text, text, numeric, text, text)', 'public.conta_asiento_de_factura(uuid)', 'public.conta_asiento_de_cobro(uuid)',
    'public.conta_traspasar_ventas(date, date, boolean, boolean, boolean)', 'public.conta_traspasar_factura(uuid)',
    'public.conta_traspasados(uuid[])', 'public.conta_sumas_y_saldos(integer, date, date, integer)',
    'public.conta_mayor(text, integer, date, date)', 'public.conta_resumen()', 'public.conta_importar_contasol(jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- Estas solo las usa la base por dentro: nadie las llama desde fuera.
  foreach f in array array[
    'public.conta_asegurar_cuenta(text, text, text)', 'public.conta_ejercicio_de(date)', 'public.conta_siguiente(smallint, text)',
    'public.conta_escribir_iva(uuid, uuid, smallint, date, jsonb, text)', 'public.conta_escribir_asiento(uuid, jsonb, text, uuid, uuid)',
    'public.conta_cuenta_de_cliente(uuid, text, text)', 'public.conta_asiento_de_factura(uuid)', 'public.conta_asiento_de_cobro(uuid)'
  ] loop
    execute format('revoke all on function %s from authenticated', f);
  end loop;
end;
$$;

-- ─── 14. Auditoría ──────────────────────────────────────────────────────────
-- Apuntes, contadores y ejercicios no se auditan (sección 1). En el resto, la auditoría se salta durante una
-- importación de ContaSOL: son miles de filas que no ha tecleado nadie.
drop trigger if exists trg_auditoria on public.conta_apuntes;
drop trigger if exists trg_auditoria on public.conta_numeracion;
drop trigger if exists trg_auditoria on public.conta_ejercicios;
do $$
declare
  t text;
begin
  if to_regprocedure('public.fn_registrar_auditoria()') is not null then
    foreach t in array array['conta_config', 'conta_cuentas', 'conta_asientos', 'conta_iva'] loop
      execute format('drop trigger if exists trg_auditoria on public.%I', t);
      execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                        for each row when (not public.conta_importando()) execute function public.fn_registrar_auditoria()', t);
    end loop;
  end if;
end;
$$;

-- ─── 15. Plan de cuentas de partida (Plan General Contable de PYMES) ────────
-- Grupos, subgrupos y las cuentas de tres dígitos más usadas. Las auxiliares (de 8 dígitos) se crean al usarlas.
do $$
begin
  perform set_config('conta.importando', '1', true);
  insert into public.conta_cuentas (codigo, descripcion, origen)
  select v.codigo, v.descripcion, 'plan' from (values
    ('1', 'Financiación básica'), ('2', 'Activo no corriente'), ('3', 'Existencias'),
    ('4', 'Acreedores y deudores por operaciones comerciales'), ('5', 'Cuentas financieras'),
    ('6', 'Compras y gastos'), ('7', 'Ventas e ingresos'),
    ('10', 'Capital'), ('100', 'Capital social'), ('102', 'Capital'),
    ('11', 'Reservas y otros instrumentos de patrimonio'), ('112', 'Reserva legal'), ('113', 'Reservas voluntarias'),
    ('118', 'Aportaciones de socios o propietarios'),
    ('12', 'Resultados pendientes de aplicación'), ('120', 'Remanente'), ('121', 'Resultados negativos de ejercicios anteriores'),
    ('129', 'Resultado del ejercicio'),
    ('13', 'Subvenciones, donaciones y ajustes por cambios de valor'), ('130', 'Subvenciones oficiales de capital'),
    ('14', 'Provisiones'), ('141', 'Provisión para impuestos'), ('142', 'Provisión para otras responsabilidades'),
    ('17', 'Deudas a largo plazo por préstamos recibidos y otros conceptos'), ('170', 'Deudas a largo plazo con entidades de crédito'),
    ('171', 'Deudas a largo plazo'), ('173', 'Proveedores de inmovilizado a largo plazo'),
    ('174', 'Acreedores por arrendamiento financiero a largo plazo'),
    ('18', 'Pasivos por fianzas, garantías y otros conceptos a largo plazo'), ('180', 'Fianzas recibidas a largo plazo'),
    ('20', 'Inmovilizaciones intangibles'), ('203', 'Propiedad industrial'), ('206', 'Aplicaciones informáticas'),
    ('21', 'Inmovilizaciones materiales'), ('210', 'Terrenos y bienes naturales'), ('211', 'Construcciones'),
    ('212', 'Instalaciones técnicas'), ('213', 'Maquinaria'), ('214', 'Utillaje'), ('215', 'Otras instalaciones'),
    ('216', 'Mobiliario'), ('217', 'Equipos para procesos de información'), ('218', 'Elementos de transporte'),
    ('219', 'Otro inmovilizado material'),
    ('22', 'Inversiones inmobiliarias'), ('23', 'Inmovilizaciones materiales en curso'),
    ('25', 'Otras inversiones financieras a largo plazo'),
    ('26', 'Fianzas y depósitos constituidos a largo plazo'), ('260', 'Fianzas constituidas a largo plazo'),
    ('28', 'Amortización acumulada del inmovilizado'), ('280', 'Amortización acumulada del inmovilizado intangible'),
    ('281', 'Amortización acumulada del inmovilizado material'),
    ('29', 'Deterioro de valor de activos no corrientes'),
    ('30', 'Comerciales'), ('300', 'Mercaderías'),
    ('31', 'Materias primas'), ('310', 'Materias primas'),
    ('32', 'Otros aprovisionamientos'), ('321', 'Combustibles'), ('322', 'Repuestos'), ('325', 'Materiales diversos'),
    ('326', 'Embalajes'), ('327', 'Envases'), ('328', 'Material de oficina'),
    ('33', 'Productos en curso'), ('34', 'Productos semiterminados'), ('35', 'Productos terminados'), ('350', 'Productos terminados'),
    ('36', 'Subproductos, residuos y materiales recuperados'), ('39', 'Deterioro de valor de las existencias'),
    ('40', 'Proveedores'), ('400', 'Proveedores'), ('401', 'Proveedores, efectos comerciales a pagar'),
    ('406', 'Envases y embalajes a devolver a proveedores'), ('407', 'Anticipos a proveedores'),
    ('41', 'Acreedores varios'), ('410', 'Acreedores por prestaciones de servicios'), ('411', 'Acreedores, efectos comerciales a pagar'),
    ('43', 'Clientes'), ('430', 'Clientes'), ('431', 'Clientes, efectos comerciales a cobrar'), ('436', 'Clientes de dudoso cobro'),
    ('438', 'Anticipos de clientes'),
    ('44', 'Deudores varios'), ('440', 'Deudores'), ('441', 'Deudores, efectos comerciales a cobrar'),
    ('46', 'Personal'), ('460', 'Anticipos de remuneraciones'), ('465', 'Remuneraciones pendientes de pago'),
    ('47', 'Administraciones públicas'), ('470', 'Hacienda Pública, deudora por diversos conceptos'),
    ('471', 'Organismos de la Seguridad Social, deudores'), ('472', 'Hacienda Pública, IVA soportado'),
    ('473', 'Hacienda Pública, retenciones y pagos a cuenta'), ('474', 'Activos por impuesto diferido'),
    ('475', 'Hacienda Pública, acreedora por conceptos fiscales'), ('476', 'Organismos de la Seguridad Social, acreedores'),
    ('477', 'Hacienda Pública, IVA repercutido'), ('479', 'Pasivos por diferencias temporarias imponibles'),
    ('48', 'Ajustes por periodificación'), ('480', 'Gastos anticipados'), ('485', 'Ingresos anticipados'),
    ('49', 'Deterioro de valor de créditos comerciales y provisiones a corto plazo'),
    ('490', 'Deterioro de valor de créditos por operaciones comerciales'),
    ('52', 'Deudas a corto plazo por préstamos recibidos y otros conceptos'), ('520', 'Deudas a corto plazo con entidades de crédito'),
    ('521', 'Deudas a corto plazo'), ('523', 'Proveedores de inmovilizado a corto plazo'),
    ('524', 'Acreedores por arrendamiento financiero a corto plazo'), ('525', 'Efectos a pagar a corto plazo'),
    ('55', 'Otras cuentas no bancarias'), ('550', 'Titular de la explotación'), ('551', 'Cuenta corriente con socios y administradores'),
    ('555', 'Partidas pendientes de aplicación'),
    ('56', 'Fianzas y depósitos recibidos y constituidos a corto plazo'), ('560', 'Fianzas recibidas a corto plazo'),
    ('565', 'Fianzas constituidas a corto plazo'),
    ('57', 'Tesorería'), ('570', 'Caja, euros'), ('572', 'Bancos e instituciones de crédito c/c vista, euros'),
    ('60', 'Compras'), ('600', 'Compras de mercaderías'), ('601', 'Compras de materias primas'),
    ('602', 'Compras de otros aprovisionamientos'), ('606', 'Descuentos sobre compras por pronto pago'),
    ('607', 'Trabajos realizados por otras empresas'), ('608', 'Devoluciones de compras y operaciones similares'),
    ('609', '«Rappels» por compras'),
    ('61', 'Variación de existencias'), ('610', 'Variación de existencias de mercaderías'),
    ('611', 'Variación de existencias de materias primas'),
    ('62', 'Servicios exteriores'), ('621', 'Arrendamientos y cánones'), ('622', 'Reparaciones y conservación'),
    ('623', 'Servicios de profesionales independientes'), ('624', 'Transportes'), ('625', 'Primas de seguros'),
    ('626', 'Servicios bancarios y similares'), ('627', 'Publicidad, propaganda y relaciones públicas'), ('628', 'Suministros'),
    ('629', 'Otros servicios'),
    ('63', 'Tributos'), ('630', 'Impuesto sobre beneficios'), ('631', 'Otros tributos'),
    ('64', 'Gastos de personal'), ('640', 'Sueldos y salarios'), ('641', 'Indemnizaciones'),
    ('642', 'Seguridad Social a cargo de la empresa'), ('649', 'Otros gastos sociales'),
    ('65', 'Otros gastos de gestión'), ('650', 'Pérdidas de créditos comerciales incobrables'),
    ('659', 'Otras pérdidas en gestión corriente'),
    ('66', 'Gastos financieros'), ('662', 'Intereses de deudas'),
    ('665', 'Intereses por descuento de efectos y operaciones de «factoring»'), ('669', 'Otros gastos financieros'),
    ('67', 'Pérdidas procedentes de activos no corrientes y gastos excepcionales'),
    ('671', 'Pérdidas procedentes del inmovilizado material'), ('678', 'Gastos excepcionales'),
    ('68', 'Dotaciones para amortizaciones'), ('680', 'Amortización del inmovilizado intangible'),
    ('681', 'Amortización del inmovilizado material'),
    ('69', 'Pérdidas por deterioro y otras dotaciones'), ('694', 'Pérdidas por deterioro de créditos por operaciones comerciales'),
    ('70', 'Ventas de mercaderías, de producción propia, de servicios, etc.'), ('700', 'Ventas de mercaderías'),
    ('701', 'Ventas de productos terminados'), ('705', 'Prestaciones de servicios'),
    ('706', 'Descuentos sobre ventas por pronto pago'), ('708', 'Devoluciones de ventas y operaciones similares'),
    ('709', '«Rappels» sobre ventas'),
    ('71', 'Variación de existencias'), ('73', 'Trabajos realizados para la empresa'),
    ('74', 'Subvenciones, donaciones y legados'), ('740', 'Subvenciones, donaciones y legados a la explotación'),
    ('75', 'Otros ingresos de gestión'), ('752', 'Ingresos por arrendamientos'), ('759', 'Ingresos por servicios diversos'),
    ('76', 'Ingresos financieros'), ('769', 'Otros ingresos financieros'),
    ('77', 'Beneficios procedentes de activos no corrientes e ingresos excepcionales'),
    ('771', 'Beneficios procedentes del inmovilizado material'), ('778', 'Ingresos excepcionales'),
    ('79', 'Excesos y aplicaciones de provisiones y de pérdidas por deterioro'),
    ('794', 'Reversión del deterioro de créditos por operaciones comerciales')
  ) as v(codigo, descripcion)
  on conflict (codigo) do nothing;
  perform set_config('conta.importando', '', true);
end;
$$;
