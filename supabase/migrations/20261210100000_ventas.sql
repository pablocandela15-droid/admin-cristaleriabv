-- ============================================================================
--  Ventas (fase 1): artículos con su tarifa, presupuestos, albaranes, facturas
--  a clientes, cobros e importación del histórico de Factusol
-- ----------------------------------------------------------------------------
--  Petición del dueño (10/12/2026): una facturación propia que haga lo mismo
--  que el FactuSOL 2015 de la cristalería, dentro del panel y por fases. El
--  modelo sale de la estructura de su Factusol (documento
--  «factusol/01-resumen-estructura.md» de la carpeta del proyecto): cabecera y
--  líneas por documento, hasta tres tipos de IVA con recargo de equivalencia,
--  descuento y pronto pago, retención, cobros por documento y el rastro
--  presupuesto → albarán → factura. Solo se trae lo que ellos usan.
--
--  Tablas:
--   · ventas_config (una fila): datos fiscales de la empresa, tipos de IVA y
--     de recargo, series por defecto y pies de los documentos.
--   · ventas_formas_pago: formas de pago con sus vencimientos.
--   · ventas_familias y ventas_articulos: catálogo con coste, precio e IVA.
--   · clientes (la de Proyectos) gana los datos fiscales: código de Factusol,
--     nombre comercial, CP, provincia, país, régimen de IVA, recargo…
--     `en_proyectos = false` deja fuera de las listas de Proyectos a los miles
--     de clientes que llegan de Factusol.
--   · ventas_documentos y ventas_lineas: presupuestos, albaranes y facturas.
--   · ventas_relaciones: de qué documento sale cada uno.
--   · ventas_cobros: cobros (y devoluciones) de facturas y albaranes.
--   · ventas_numeracion: contador por tipo, año y serie (solo lo toca la base).
--
--  Reglas:
--   · Presupuestos y albaranes reciben número al crearse. Las facturas nacen
--     en borrador, sin número; al emitirlas (ventas_emitir_factura) reciben
--     el siguiente de su serie y ya no se pueden cambiar ni borrar: se
--     corrigen con una rectificativa (ventas_rectificar).
--   · Lo importado de Factusol (origen = 'factusol') se guarda tal cual, con
--     sus totales, y no se edita: solo admite cobros, notas privadas y, en
--     presupuestos y albaranes, el cambio de estado.
--   · Los totales los calcula la base a partir de las líneas (los mismos
--     redondeos que src/lib/ventas/calculos.ts).
--
--  Permisos: sección «ventas» («Ver» consulta; «Editar» cambia). Quien tiene
--  Ventas también lee y cambia clientes.
--
--  Vuelta atrás: supabase/rollbacks/20261210100000_ventas_ROLLBACK.sql.
-- ============================================================================

-- ─── 1. Fuera de la auditoría y marcas internas ─────────────────────────────
-- Líneas, rastro y contador no se auditan (se audita su documento): fuera de la lista de instalar_auditoria_panel() y
-- del disparador de eventos antes de crear las tablas, para que tampoco vuelvan en una reinstalación.
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid) from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in ('instalar_auditoria_panel', 'fn_audit_nueva_tabla')
  loop
    if position('''ventas_lineas''' in v_def) = 0 and v_def ~ 'c\.relname NOT IN \(' then
      execute regexp_replace(v_def, 'c\.relname NOT IN \(', 'c.relname NOT IN (''ventas_lineas'',''ventas_relaciones'',''ventas_numeracion'',');
    end if;
  end loop;
end;
$$;

-- Marcas de sesión: las ponen (solo para su transacción) las funciones SECURITY DEFINER de este fichero. Desde
-- PostgREST no se pueden poner: no hay ninguna función expuesta que llame a set_config con un nombre libre.
create or replace function public.ventas_importando()
returns boolean language sql stable set search_path = ''
as $$ select coalesce(current_setting('ventas.importando', true), '') = '1' $$;

create or replace function public.ventas_interno()
returns boolean language sql stable set search_path = ''
as $$ select coalesce(current_setting('ventas.interno', true), '') = '1' or coalesce(current_setting('ventas.importando', true), '') = '1' $$;

-- Las operaciones de Ventas (SECURITY DEFINER: se saltan la RLS) empiezan por aquí: «Editar» en Ventas y sesión viva.
create or replace function public.ventas_exigir_edicion()
returns void language plpgsql stable security definer set search_path = public
as $$
begin
  if not coalesce(public.can_edit_section('ventas'), false) or not coalesce((select private.sesion_panel_permitida()), false) then
    raise exception 'ventas_sin_permiso: hace falta «Editar» en Ventas' using errcode = '42501';
  end if;
end;
$$;

-- ─── 2. Ajustes (una fila) ──────────────────────────────────────────────────
create table if not exists public.ventas_config (
  id                        smallint primary key default 1 check (id = 1),
  razon_social              text check (razon_social is null or char_length(razon_social) <= 200),
  nombre_comercial          text check (nombre_comercial is null or char_length(nombre_comercial) <= 200),
  nif                       text check (nif is null or char_length(nif) <= 20),
  direccion                 text check (direccion is null or char_length(direccion) <= 300),
  cp                        text check (cp is null or char_length(cp) <= 12),
  poblacion                 text check (poblacion is null or char_length(poblacion) <= 120),
  provincia                 text check (provincia is null or char_length(provincia) <= 80),
  telefono                  text check (telefono is null or char_length(telefono) <= 60),
  email                     text check (email is null or char_length(email) <= 200),
  web                       text check (web is null or char_length(web) <= 200),
  registro_mercantil        text check (registro_mercantil is null or char_length(registro_mercantil) <= 300),
  iban                      text check (iban is null or char_length(iban) <= 40),
  iva_general               numeric(5,2) not null default 21 check (iva_general between 0 and 100),
  iva_reducido              numeric(5,2) not null default 10 check (iva_reducido between 0 and 100),
  iva_superreducido         numeric(5,2) not null default 4 check (iva_superreducido between 0 and 100),
  recargo_general           numeric(5,2) not null default 5.2 check (recargo_general between 0 and 100),
  recargo_reducido          numeric(5,2) not null default 1.4 check (recargo_reducido between 0 and 100),
  recargo_superreducido     numeric(5,2) not null default 0.5 check (recargo_superreducido between 0 and 100),
  serie_presupuesto         text not null default 'A' check (serie_presupuesto ~ '^[A-Z0-9]{1,4}$'),
  serie_albaran             text not null default 'A' check (serie_albaran ~ '^[A-Z0-9]{1,4}$'),
  serie_factura             text not null default 'A' check (serie_factura ~ '^[A-Z0-9]{1,4}$'),
  serie_rectificativa       text not null default 'R' check (serie_rectificativa ~ '^[A-Z0-9]{1,4}$'),
  validez_presupuesto_dias  integer not null default 30 check (validez_presupuesto_dias between 1 and 365),
  pie_presupuesto           text check (pie_presupuesto is null or char_length(pie_presupuesto) <= 2000),
  pie_albaran               text check (pie_albaran is null or char_length(pie_albaran) <= 2000),
  pie_factura               text check (pie_factura is null or char_length(pie_factura) <= 2000),
  actualizado_en            timestamptz not null default now(),
  actualizado_por           uuid,
  constraint ventas_config_series_distintas check (serie_factura <> serie_rectificativa)
);
comment on table public.ventas_config is
  'Ventas (una fila, id = 1): datos fiscales de la empresa que salen en los documentos, tipos de IVA y de recargo de '
  'equivalencia, series por defecto de presupuestos, albaranes, facturas y rectificativas, validez de los presupuestos y '
  'pie de cada documento. Se edita en Ventas › Ajustes con «Editar».';
insert into public.ventas_config (id) values (1) on conflict (id) do nothing;

create or replace function public.ventas_config_al_editar()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), old.actualizado_por);
  return new;
end;
$$;
drop trigger if exists ventas_config_al_editar on public.ventas_config;
create trigger ventas_config_al_editar before update on public.ventas_config
  for each row execute function public.ventas_config_al_editar();

create or replace function public.ventas_marcar_actualizado()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.actualizado_en := now();
  return new;
end;
$$;

-- ─── 3. Formas de pago ──────────────────────────────────────────────────────
create table if not exists public.ventas_formas_pago (
  id             uuid primary key default gen_random_uuid(),
  codigo         text not null unique check (codigo ~ '^[A-Za-z0-9_-]{1,10}$'),
  descripcion    text not null check (char_length(btrim(descripcion)) between 1 and 120),
  -- Días de cada vencimiento desde la fecha del documento. Vacío = al contado.
  dias           integer[] not null default '{}' check (coalesce(array_length(dias, 1), 0) <= 12),
  efectivo       boolean not null default false,
  activo         boolean not null default true,
  origen         text not null default 'panel' check (origen in ('panel', 'factusol')),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
comment on table public.ventas_formas_pago is
  'Formas de pago de Ventas: código, descripción y los días de cada vencimiento (vacío = al contado). Las que llegan de '
  'Factusol conservan su código.';
drop trigger if exists ventas_formas_pago_actualizado on public.ventas_formas_pago;
create trigger ventas_formas_pago_actualizado before update on public.ventas_formas_pago
  for each row execute function public.ventas_marcar_actualizado();

-- ─── 4. Artículos ───────────────────────────────────────────────────────────
create table if not exists public.ventas_familias (
  id             uuid primary key default gen_random_uuid(),
  codigo         text not null unique check (char_length(btrim(codigo)) between 1 and 10),
  descripcion    text not null check (char_length(btrim(descripcion)) between 1 and 120),
  origen         text not null default 'panel' check (origen in ('panel', 'factusol')),
  creado_en      timestamptz not null default now()
);
comment on table public.ventas_familias is 'Familias de artículos de Ventas (vidrio, espejos, herrajes…).';

create table if not exists public.ventas_articulos (
  id                   uuid primary key default gen_random_uuid(),
  codigo               text not null unique check (char_length(btrim(codigo)) between 1 and 30),
  descripcion          text not null check (char_length(btrim(descripcion)) between 1 and 500),
  descripcion_larga    text check (descripcion_larga is null or char_length(descripcion_larga) <= 5000),
  familia_id           uuid references public.ventas_familias(id) on delete set null,
  iva_tipo             text not null default 'general' check (iva_tipo in ('general', 'reducido', 'superreducido', 'exento')),
  coste                numeric(14,4) not null default 0 check (coste >= 0),
  precio               numeric(14,4) not null default 0 check (precio >= 0),
  unidad               text not null default 'ud' check (char_length(unidad) between 1 and 20),
  referencia_proveedor text check (referencia_proveedor is null or char_length(referencia_proveedor) <= 60),
  proveedor_id         bigint references public.proveedores(id) on delete set null,
  codigo_barras        text check (codigo_barras is null or char_length(codigo_barras) <= 60),
  controla_stock       boolean not null default false,
  stock                numeric(14,3) not null default 0,
  ubicacion            text check (ubicacion is null or char_length(ubicacion) <= 60),
  observaciones        text check (observaciones is null or char_length(observaciones) <= 5000),
  activo               boolean not null default true,
  origen               text not null default 'panel' check (origen in ('panel', 'factusol')),
  creado_en            timestamptz not null default now(),
  actualizado_en       timestamptz not null default now()
);
comment on table public.ventas_articulos is
  'Artículos de Ventas: código, descripción, familia, tipo de IVA (general, reducido, superreducido o exento: el '
  'porcentaje está en ventas_config), coste y precio de venta sin IVA. Los que llegan de Factusol conservan su código.';
create index if not exists ventas_articulos_descripcion_idx on public.ventas_articulos (lower(descripcion));
create index if not exists ventas_articulos_familia_idx on public.ventas_articulos (familia_id);
drop trigger if exists ventas_articulos_actualizado on public.ventas_articulos;
create trigger ventas_articulos_actualizado before update on public.ventas_articulos
  for each row execute function public.ventas_marcar_actualizado();

-- ─── 5. Clientes: datos fiscales ────────────────────────────────────────────
alter table public.clientes
  add column if not exists codigo               integer check (codigo is null or codigo > 0),
  add column if not exists nombre_comercial     text check (nombre_comercial is null or char_length(nombre_comercial) <= 200),
  add column if not exists cp                   text check (cp is null or char_length(cp) <= 12),
  add column if not exists provincia            text check (provincia is null or char_length(provincia) <= 80),
  add column if not exists pais                 text check (pais is null or char_length(pais) <= 80),
  add column if not exists movil                text check (movil is null or char_length(movil) <= 60),
  add column if not exists contacto             text check (contacto is null or char_length(contacto) <= 120),
  add column if not exists forma_pago_id        uuid references public.ventas_formas_pago(id) on delete set null,
  add column if not exists regimen_iva          text not null default 'general'
                                                check (regimen_iva in ('general', 'exento', 'intracomunitario', 'exportacion', 'inversion_sujeto_pasivo')),
  add column if not exists recargo_equivalencia boolean not null default false,
  add column if not exists retencion_pct        numeric(5,2) not null default 0 check (retencion_pct between 0 and 100),
  add column if not exists descuento_pct        numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  add column if not exists iban                 text check (iban is null or char_length(iban) <= 40),
  add column if not exists en_proyectos         boolean not null default true,
  add column if not exists importado_de         text check (importado_de is null or importado_de in ('factusol'));
comment on column public.clientes.codigo is 'Código de cliente de Factusol (CODCLI). Null en los que se crean en el panel.';
comment on column public.clientes.en_proyectos is
  'Sale en las listas de Proyectos. Los clientes que llegan de Factusol entran con false: son miles y allí solo estorban.';
create unique index if not exists clientes_codigo_uidx on public.clientes (codigo) where codigo is not null;
create index if not exists clientes_nif_idx on public.clientes (upper(nif)) where nif is not null;

-- ─── 6. Documentos ──────────────────────────────────────────────────────────
create table if not exists public.ventas_numeracion (
  tipo      text not null check (tipo in ('presupuesto', 'albaran', 'factura')),
  ejercicio smallint not null check (ejercicio between 2000 and 2999),
  serie     text not null check (serie ~ '^[A-Z0-9]{1,4}$'),
  ultimo    integer not null default 0 check (ultimo >= 0),
  primary key (tipo, ejercicio, serie)
);
comment on table public.ventas_numeracion is
  'Contador de la numeración de Ventas por tipo de documento, año y serie. Nunca se reutiliza un número.';

create table if not exists public.ventas_documentos (
  id                    uuid primary key default gen_random_uuid(),
  tipo                  text not null check (tipo in ('presupuesto', 'albaran', 'factura')),
  serie                 text not null check (serie ~ '^[A-Z0-9]{1,4}$'),
  ejercicio             smallint not null check (ejercicio between 2000 and 2999),
  -- Presupuestos y albaranes: al crearse. Facturas: al emitirse (en borrador no tienen).
  numero                integer check (numero is null or numero > 0),
  fecha                 date not null default current_date,
  estado                text not null,
  cliente_id            uuid references public.clientes(id) on delete restrict,
  -- Copia de los datos del cliente en el documento: no cambian aunque luego cambie su ficha.
  cliente_nombre        text not null check (char_length(btrim(cliente_nombre)) between 1 and 200),
  cliente_nif           text check (cliente_nif is null or char_length(cliente_nif) <= 20),
  cliente_direccion     text check (cliente_direccion is null or char_length(cliente_direccion) <= 300),
  cliente_cp            text check (cliente_cp is null or char_length(cliente_cp) <= 12),
  cliente_poblacion     text check (cliente_poblacion is null or char_length(cliente_poblacion) <= 120),
  cliente_provincia     text check (cliente_provincia is null or char_length(cliente_provincia) <= 80),
  cliente_pais          text check (cliente_pais is null or char_length(cliente_pais) <= 80),
  cliente_telefono      text check (cliente_telefono is null or char_length(cliente_telefono) <= 60),
  cliente_email         text check (cliente_email is null or char_length(cliente_email) <= 200),
  regimen_iva           text not null default 'general'
                        check (regimen_iva in ('general', 'exento', 'intracomunitario', 'exportacion', 'inversion_sujeto_pasivo')),
  recargo_equivalencia  boolean not null default false,
  descuento_pct         numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  pronto_pago_pct       numeric(5,2) not null default 0 check (pronto_pago_pct between 0 and 100),
  retencion_pct         numeric(5,2) not null default 0 check (retencion_pct between 0 and 100),
  -- Totales (los calcula la base; en lo importado, los de Factusol).
  neto                  numeric(14,2) not null default 0,
  base_imponible        numeric(14,2) not null default 0,
  cuota_iva             numeric(14,2) not null default 0,
  cuota_recargo         numeric(14,2) not null default 0,
  retencion_importe     numeric(14,2) not null default 0,
  total                 numeric(14,2) not null default 0,
  -- [{"iva_pct": 21, "neto": 100, "descuento": 0, "pronto_pago": 0, "base": 100, "cuota": 21, "recargo_pct": 0, "recargo": 0}, …]
  desglose              jsonb not null default '[]'::jsonb check (jsonb_typeof(desglose) = 'array'),
  forma_pago_id         uuid references public.ventas_formas_pago(id) on delete set null,
  -- [{"fecha": "2026-12-31", "importe": 121.00}, …]
  vencimientos          jsonb not null default '[]'::jsonb check (jsonb_typeof(vencimientos) = 'array'),
  referencia            text check (referencia is null or char_length(referencia) <= 120),
  observaciones         text check (observaciones is null or char_length(observaciones) <= 4000),
  notas_privadas        text check (notas_privadas is null or char_length(notas_privadas) <= 10000),
  validez_dias          integer check (validez_dias is null or validez_dias between 1 and 365),
  rectifica_id          uuid references public.ventas_documentos(id) on delete restrict,
  motivo_rectificacion  text check (motivo_rectificacion is null or char_length(motivo_rectificacion) <= 500),
  proyecto_id           uuid references public.proyectos(id) on delete set null,
  cobrado               numeric(14,2) not null default 0,
  estado_cobro          text not null default 'pendiente' check (estado_cobro in ('pendiente', 'parcial', 'cobrada', 'devuelta')),
  origen                text not null default 'panel' check (origen in ('panel', 'factusol')),
  emitida_en            timestamptz,
  creado_por            uuid default auth.uid(),
  creado_en             timestamptz not null default now(),
  actualizado_en        timestamptz not null default now(),
  constraint ventas_documentos_estado check (
    (tipo = 'presupuesto' and estado in ('pendiente', 'enviado', 'aceptado', 'rechazado'))
    or (tipo = 'albaran' and estado in ('pendiente', 'facturado'))
    or (tipo = 'factura' and estado in ('borrador', 'emitida', 'anulada'))),
  constraint ventas_documentos_numero check (numero is not null or (tipo = 'factura' and estado = 'borrador')),
  constraint ventas_documentos_rectifica check (rectifica_id is null or tipo = 'factura')
);
comment on table public.ventas_documentos is
  'Presupuestos, albaranes y facturas a clientes. Número por tipo, año y serie; las facturas lo reciben al emitirse y '
  'desde entonces no cambian (se corrigen con una rectificativa: rectifica_id). Los totales y el desglose por tipo de '
  'IVA los calcula la base con sus líneas; lo importado de Factusol (origen = ''factusol'') conserva los suyos y no se '
  'edita.';
create unique index if not exists ventas_documentos_numero_uidx
  on public.ventas_documentos (tipo, ejercicio, serie, numero) where numero is not null;
create index if not exists ventas_documentos_lista_idx on public.ventas_documentos (tipo, fecha desc, numero desc);
create index if not exists ventas_documentos_cliente_idx on public.ventas_documentos (cliente_id);
create index if not exists ventas_documentos_nombre_idx on public.ventas_documentos (lower(cliente_nombre));
create index if not exists ventas_documentos_rectifica_idx on public.ventas_documentos (rectifica_id) where rectifica_id is not null;

create table if not exists public.ventas_lineas (
  id            uuid primary key default gen_random_uuid(),
  documento_id  uuid not null references public.ventas_documentos(id) on delete cascade,
  posicion      integer not null default 0,
  articulo_id   uuid references public.ventas_articulos(id) on delete set null,
  codigo        text check (codigo is null or char_length(codigo) <= 30),
  descripcion   text not null default '' check (char_length(descripcion) <= 8000),
  cantidad      numeric(14,4) not null default 1,
  -- Medidas del vidrio (opcionales, como en Factusol): salen en el documento.
  alto          numeric(12,4),
  ancho         numeric(12,4),
  precio        numeric(14,4) not null default 0,
  dto1          numeric(5,2) not null default 0 check (dto1 between 0 and 100),
  dto2          numeric(5,2) not null default 0 check (dto2 between 0 and 100),
  dto3          numeric(5,2) not null default 0 check (dto3 between 0 and 100),
  iva_pct       numeric(5,2) not null default 21 check (iva_pct between 0 and 100),
  coste         numeric(14,4) not null default 0,
  importe       numeric(14,2) not null default 0
);
comment on table public.ventas_lineas is
  'Líneas de un documento de Ventas: artículo (opcional), descripción, cantidad, medidas, precio sin IVA, hasta tres '
  'descuentos en cascada y % de IVA. El importe (cantidad × precio − descuentos, a 2 decimales) lo calcula la base.';
create index if not exists ventas_lineas_documento_idx on public.ventas_lineas (documento_id, posicion);
create index if not exists ventas_lineas_articulo_idx on public.ventas_lineas (articulo_id) where articulo_id is not null;

create table if not exists public.ventas_relaciones (
  origen_id   uuid not null references public.ventas_documentos(id) on delete cascade,
  destino_id  uuid not null references public.ventas_documentos(id) on delete cascade,
  creado_en   timestamptz not null default now(),
  primary key (origen_id, destino_id),
  check (origen_id <> destino_id)
);
comment on table public.ventas_relaciones is
  'De qué documento sale cada uno (presupuesto → albarán → factura). Un albarán con una factura está «facturado».';
create index if not exists ventas_relaciones_destino_idx on public.ventas_relaciones (destino_id);

create table if not exists public.ventas_cobros (
  id            uuid primary key default gen_random_uuid(),
  documento_id  uuid not null references public.ventas_documentos(id) on delete cascade,
  fecha         date not null default current_date,
  -- Positivo = cobro; negativo = devolución.
  importe       numeric(14,2) not null check (importe <> 0),
  concepto      text check (concepto is null or char_length(concepto) <= 200),
  forma_pago_id uuid references public.ventas_formas_pago(id) on delete set null,
  origen        text not null default 'panel' check (origen in ('panel', 'factusol')),
  creado_por    uuid default auth.uid(),
  creado_en     timestamptz not null default now()
);
comment on table public.ventas_cobros is
  'Cobros de facturas emitidas y de albaranes (importe negativo = devolución). La suma se apunta en el documento '
  '(cobrado y estado_cobro).';
create index if not exists ventas_cobros_documento_idx on public.ventas_cobros (documento_id, fecha);
create index if not exists ventas_cobros_fecha_idx on public.ventas_cobros (fecha desc);

-- ─── 7. Cálculo de totales ──────────────────────────────────────────────────
-- % de recargo de equivalencia que corresponde a un % de IVA (según ventas_config); 0 si no hay.
create or replace function public.ventas_recargo_de(p_iva numeric)
returns numeric language sql stable set search_path = ''
as $$
  select coalesce((
    select case
             when p_iva = c.iva_general then c.recargo_general
             when p_iva = c.iva_reducido then c.recargo_reducido
             when p_iva = c.iva_superreducido then c.recargo_superreducido
             else 0
           end
      from public.ventas_config c where c.id = 1), 0)
$$;

-- Totales de un documento con sus líneas y los datos de cabecera que se le pasan. Los mismos pasos y redondeos que
-- src/lib/ventas/calculos.ts: por cada % de IVA, neto → descuento → pronto pago → base → cuota (y recargo).
create or replace function public.ventas_calcular(
  p_id uuid, p_regimen text, p_recargo boolean, p_descuento numeric, p_pronto_pago numeric, p_retencion numeric,
  out neto numeric, out base_imponible numeric, out cuota_iva numeric, out cuota_recargo numeric,
  out retencion_importe numeric, out total numeric, out desglose jsonb)
language plpgsql stable set search_path = ''
as $$
declare
  g record;
  v_dto numeric;
  v_pp numeric;
  v_base numeric;
  v_cuota numeric;
  v_rec_pct numeric;
  v_rec numeric;
begin
  neto := 0; base_imponible := 0; cuota_iva := 0; cuota_recargo := 0; desglose := '[]'::jsonb;
  for g in
    select case when p_regimen = 'general' then l.iva_pct else 0 end as iva_pct, sum(l.importe) as neto
      from public.ventas_lineas l
     where l.documento_id = p_id and l.importe <> 0
     group by 1
     order by 1 desc
  loop
    v_dto := round(g.neto * coalesce(p_descuento, 0) / 100, 2);
    v_pp := round((g.neto - v_dto) * coalesce(p_pronto_pago, 0) / 100, 2);
    v_base := g.neto - v_dto - v_pp;
    if p_regimen = 'general' then
      v_cuota := round(v_base * g.iva_pct / 100, 2);
      v_rec_pct := case when coalesce(p_recargo, false) then public.ventas_recargo_de(g.iva_pct) else 0 end;
      v_rec := round(v_base * v_rec_pct / 100, 2);
    else
      v_cuota := 0; v_rec_pct := 0; v_rec := 0;
    end if;
    neto := neto + g.neto;
    base_imponible := base_imponible + v_base;
    cuota_iva := cuota_iva + v_cuota;
    cuota_recargo := cuota_recargo + v_rec;
    desglose := desglose || jsonb_build_object(
      'iva_pct', g.iva_pct, 'neto', g.neto, 'descuento', v_dto,
      'pronto_pago', v_pp, 'base', v_base, 'cuota', v_cuota, 'recargo_pct', v_rec_pct, 'recargo', v_rec);
  end loop;
  retencion_importe := round(base_imponible * coalesce(p_retencion, 0) / 100, 2);
  total := base_imponible + cuota_iva + cuota_recargo - retencion_importe;
end;
$$;

-- ─── 8. Disparadores de los documentos ──────────────────────────────────────
create or replace function public.ventas_siguiente_numero(p_tipo text, p_ejercicio integer, p_serie text)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  insert into public.ventas_numeracion as c (tipo, ejercicio, serie, ultimo) values (p_tipo, p_ejercicio, p_serie, 1)
  on conflict (tipo, ejercicio, serie) do update set ultimo = c.ultimo + 1
  returning ultimo into v_n;
  return v_n;
end;
$$;

create or replace function public.ventas_documento_antes()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_cfg public.ventas_config;
  v_interno boolean := public.ventas_interno();
  v_cerrado boolean;
  v_libres text[];
  t record;
begin
  if public.ventas_importando() then
    -- Lo importado entra tal cual; el contador se pone al día para que el panel no repita un número.
    if new.numero is not null then
      insert into public.ventas_numeracion as c (tipo, ejercicio, serie, ultimo) values (new.tipo, new.ejercicio, new.serie, new.numero)
      on conflict (tipo, ejercicio, serie) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
    end if;
    new.actualizado_en := now();
    return new;
  end if;

  if tg_op = 'INSERT' then
    select * into v_cfg from public.ventas_config where id = 1;
    new.origen := 'panel';
    new.fecha := coalesce(new.fecha, current_date);
    new.ejercicio := extract(year from new.fecha)::integer;
    if new.serie is null or btrim(new.serie) = '' then
      new.serie := case
        when new.tipo = 'presupuesto' then v_cfg.serie_presupuesto
        when new.tipo = 'albaran' then v_cfg.serie_albaran
        when new.rectifica_id is not null then v_cfg.serie_rectificativa
        else v_cfg.serie_factura end;
    end if;
    new.serie := upper(new.serie);
    new.cobrado := 0;
    new.estado_cobro := 'pendiente';
    new.emitida_en := null;
    if new.tipo = 'factura' then
      new.estado := 'borrador';
      new.numero := null;
    else
      new.estado := case when new.tipo = 'presupuesto' then coalesce(new.estado, 'pendiente') else 'pendiente' end;
      new.numero := public.ventas_siguiente_numero(new.tipo, new.ejercicio, new.serie);
    end if;
    if new.tipo = 'presupuesto' and new.validez_dias is null then new.validez_dias := v_cfg.validez_presupuesto_dias; end if;
    new.neto := 0; new.base_imponible := 0; new.cuota_iva := 0; new.cuota_recargo := 0; new.retencion_importe := 0;
    new.total := 0; new.desglose := '[]'::jsonb;
    return new;
  end if;

  -- UPDATE
  new.tipo := old.tipo;
  new.origen := old.origen;
  new.creado_en := old.creado_en;
  new.creado_por := old.creado_por;
  new.rectifica_id := old.rectifica_id;
  new.actualizado_en := now();
  v_cerrado := old.origen = 'factusol' or (old.tipo = 'factura' and old.estado <> 'borrador');

  if not v_interno then
    new.cobrado := old.cobrado;
    new.estado_cobro := old.estado_cobro;
    new.emitida_en := old.emitida_en;
    if v_cerrado then
      -- Cerrado: solo las notas privadas y el proyecto; en presupuestos de Factusol, también el estado.
      v_libres := array['notas_privadas', 'proyecto_id', 'actualizado_en'];
      if old.tipo = 'presupuesto' then v_libres := v_libres || array['estado']; end if;
      if (to_jsonb(new) - v_libres) is distinct from (to_jsonb(old) - v_libres) then
        raise exception 'ventas_documento_cerrado: este documento ya no se puede cambiar' using errcode = 'P0001';
      end if;
      return new;
    end if;
    if old.tipo = 'factura' then
      -- Borrador: sigue sin número hasta emitirse (ventas_emitir_factura).
      new.estado := 'borrador';
      new.numero := null;
      new.serie := upper(coalesce(nullif(btrim(new.serie), ''), old.serie));
      new.ejercicio := extract(year from new.fecha)::integer;
    else
      new.numero := old.numero;
      new.serie := old.serie;
      new.ejercicio := old.ejercicio;
      -- «Facturado» lo pone la base al pasar el albarán a factura.
      if old.tipo = 'albaran' then new.estado := old.estado; end if;
    end if;
  end if;

  -- Totales: solo en lo que se edita en el panel (lo cerrado conserva los suyos).
  if old.origen = 'panel' and (old.tipo <> 'factura' or old.estado = 'borrador') then
    select * into t from public.ventas_calcular(new.id, new.regimen_iva, new.recargo_equivalencia, new.descuento_pct,
                                                new.pronto_pago_pct, new.retencion_pct);
    new.neto := t.neto; new.base_imponible := t.base_imponible; new.cuota_iva := t.cuota_iva;
    new.cuota_recargo := t.cuota_recargo; new.retencion_importe := t.retencion_importe; new.total := t.total;
    new.desglose := t.desglose;
  end if;
  return new;
end;
$$;
drop trigger if exists ventas_documento_antes on public.ventas_documentos;
create trigger ventas_documento_antes before insert or update on public.ventas_documentos
  for each row execute function public.ventas_documento_antes();

create or replace function public.ventas_documento_borrar()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if public.ventas_importando() then return old; end if;
  if old.origen = 'factusol' then
    raise exception 'ventas_documento_cerrado: lo importado de Factusol no se borra' using errcode = 'P0001';
  end if;
  if old.tipo = 'factura' and old.estado <> 'borrador' then
    raise exception 'ventas_documento_cerrado: una factura emitida no se borra; se corrige con una rectificativa' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.ventas_relaciones r where r.origen_id = old.id) then
    raise exception 'ventas_documento_con_destino: de este documento ya salió otro; borra antes el otro' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
drop trigger if exists ventas_documento_borrar on public.ventas_documentos;
create trigger ventas_documento_borrar before delete on public.ventas_documentos
  for each row execute function public.ventas_documento_borrar();

-- Líneas: solo en documentos abiertos; el importe lo pone la base.
create or replace function public.ventas_linea_antes()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  d record;
  v_id uuid := case when tg_op = 'DELETE' then old.documento_id else new.documento_id end;
begin
  if public.ventas_importando() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select tipo, estado, origen into d from public.ventas_documentos where id = v_id;
  -- Sin documento: se está borrando en cascada con él (ya lo comprobó ventas_documento_borrar).
  if found and (d.origen = 'factusol' or (d.tipo = 'factura' and d.estado <> 'borrador')) then
    raise exception 'ventas_documento_cerrado: este documento ya no se puede cambiar' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' then new.documento_id := old.documento_id; end if;
  new.importe := round(new.cantidad * new.precio * (1 - new.dto1 / 100) * (1 - new.dto2 / 100) * (1 - new.dto3 / 100), 2);
  return new;
end;
$$;
drop trigger if exists ventas_linea_antes on public.ventas_lineas;
create trigger ventas_linea_antes before insert or update or delete on public.ventas_lineas
  for each row execute function public.ventas_linea_antes();

-- Tras cambiar líneas, la cabecera recalcula sus totales (su disparador «antes» los vuelve a sumar).
create or replace function public.ventas_lineas_despues()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  -- ventas_guardar_documento cambia todas las líneas y recalcula una sola vez al final.
  if public.ventas_importando() or coalesce(current_setting('ventas.sin_recalculo', true), '') = '1' then return null; end if;
  perform set_config('ventas.interno', '1', true);
  update public.ventas_documentos d set actualizado_en = now()
   where d.id in (select distinct documento_id from cambiadas)
     and d.origen = 'panel' and (d.tipo <> 'factura' or d.estado = 'borrador');
  perform set_config('ventas.interno', '', true);
  return null;
end;
$$;
drop trigger if exists ventas_lineas_despues_alta on public.ventas_lineas;
create trigger ventas_lineas_despues_alta after insert on public.ventas_lineas
  referencing new table as cambiadas for each statement execute function public.ventas_lineas_despues();
drop trigger if exists ventas_lineas_despues_cambio on public.ventas_lineas;
create trigger ventas_lineas_despues_cambio after update on public.ventas_lineas
  referencing new table as cambiadas for each statement execute function public.ventas_lineas_despues();
drop trigger if exists ventas_lineas_despues_baja on public.ventas_lineas;
create trigger ventas_lineas_despues_baja after delete on public.ventas_lineas
  referencing old table as cambiadas for each statement execute function public.ventas_lineas_despues();

-- Cobros: solo en facturas emitidas y albaranes; la suma se apunta en el documento.
create or replace function public.ventas_cobro_antes()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  d record;
  v_id uuid := case when tg_op = 'DELETE' then old.documento_id else new.documento_id end;
begin
  if public.ventas_importando() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select tipo, estado into d from public.ventas_documentos where id = v_id;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' then
    new.documento_id := old.documento_id;
    new.origen := old.origen;
    new.creado_por := old.creado_por;
    new.creado_en := old.creado_en;
  else
    new.origen := 'panel';
  end if;
  if d.tipo = 'presupuesto' or (d.tipo = 'factura' and d.estado <> 'emitida') then
    raise exception 'ventas_cobro_no_admitido: solo se cobran facturas emitidas y albaranes' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists ventas_cobro_antes on public.ventas_cobros;
create trigger ventas_cobro_antes before insert or update or delete on public.ventas_cobros
  for each row execute function public.ventas_cobro_antes();

create or replace function public.ventas_apuntar_cobrado(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_cobrado numeric;
  v_devuelto boolean;
begin
  select coalesce(sum(importe), 0), coalesce(bool_or(importe < 0), false) into v_cobrado, v_devuelto
    from public.ventas_cobros where documento_id = p_id;
  perform set_config('ventas.interno', '1', true);
  update public.ventas_documentos d
     set cobrado = v_cobrado,
         estado_cobro = case
           when v_cobrado >= d.total and d.total > 0 then 'cobrada'
           when v_cobrado <= d.total and d.total < 0 then 'cobrada'
           when v_cobrado <> 0 then 'parcial'
           when v_devuelto then 'devuelta'
           else 'pendiente' end
   where d.id = p_id;
  perform set_config('ventas.interno', '', true);
end;
$$;

create or replace function public.ventas_cobro_despues()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if public.ventas_importando() then return null; end if;
  perform public.ventas_apuntar_cobrado(case when tg_op = 'DELETE' then old.documento_id else new.documento_id end);
  return null;
end;
$$;
drop trigger if exists ventas_cobro_despues on public.ventas_cobros;
create trigger ventas_cobro_despues after insert or update or delete on public.ventas_cobros
  for each row execute function public.ventas_cobro_despues();

-- Al borrar el documento que salió de un albarán (p. ej. un borrador de factura), el albarán vuelve a «pendiente».
create or replace function public.ventas_relacion_despues_baja()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if public.ventas_importando() then return null; end if;
  perform set_config('ventas.interno', '1', true);
  update public.ventas_documentos d set estado = 'pendiente'
   where d.id = old.origen_id and d.tipo = 'albaran' and d.estado = 'facturado'
     and not exists (select 1 from public.ventas_relaciones r where r.origen_id = d.id);
  perform set_config('ventas.interno', '', true);
  return null;
end;
$$;
drop trigger if exists ventas_relacion_despues_baja on public.ventas_relaciones;
create trigger ventas_relacion_despues_baja after delete on public.ventas_relaciones
  for each row execute function public.ventas_relacion_despues_baja();

-- ─── 9. Operaciones ─────────────────────────────────────────────────────────
-- Guardar un documento con sus líneas de una vez (todo o nada). p_id null = nuevo. Devuelve su id.
-- p = {tipo, serie, fecha, estado, cliente_id, cliente_nombre, …, lineas: [{articulo_id, codigo, descripcion, cantidad,
-- alto, ancho, precio, dto1, dto2, dto3, iva_pct, coste}, …]}. Los disparadores siguen mandando: un documento cerrado
-- no se deja cambiar, el número y los totales los pone la base.
create or replace function public.ventas_guardar_documento(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := p_id;
  d public.ventas_documentos;
  l jsonb;
  v_pos integer := 0;
begin
  perform public.ventas_exigir_edicion();
  if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(coalesce(p -> 'lineas', '[]'::jsonb)) <> 'array' then
    raise exception 'ventas_documento_no_valido' using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p -> 'lineas', '[]'::jsonb)) > 500 then
    raise exception 'ventas_documento_no_valido: demasiadas líneas (máximo 500)' using errcode = 'P0001';
  end if;
  if v_id is null then
    insert into public.ventas_documentos (tipo, serie, ejercicio, fecha, estado, cliente_nombre)
    values (p ->> 'tipo', coalesce(p ->> 'serie', ''), 2000, coalesce((p ->> 'fecha')::date, current_date),
            coalesce(p ->> 'estado', 'pendiente'), coalesce(nullif(btrim(p ->> 'cliente_nombre'), ''), '(sin nombre)'))
    returning id into v_id;
  else
    select * into d from public.ventas_documentos where id = v_id for update;
    if not found then raise exception 'ventas_no_encontrada: no existe ese documento' using errcode = 'P0001'; end if;
    if d.origen = 'factusol' or (d.tipo = 'factura' and d.estado <> 'borrador') then
      raise exception 'ventas_documento_cerrado: este documento ya no se puede cambiar' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('ventas.sin_recalculo', '1', true);
  delete from public.ventas_lineas where documento_id = v_id;
  for l in select * from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    insert into public.ventas_lineas (documento_id, posicion, articulo_id, codigo, descripcion, cantidad, alto, ancho, precio,
                                      dto1, dto2, dto3, iva_pct, coste)
    values (v_id, v_pos, nullif(l ->> 'articulo_id', '')::uuid, nullif(left(btrim(l ->> 'codigo'), 30), ''),
            coalesce(l ->> 'descripcion', ''), coalesce((l ->> 'cantidad')::numeric, 1), (l ->> 'alto')::numeric,
            (l ->> 'ancho')::numeric, coalesce((l ->> 'precio')::numeric, 0), coalesce((l ->> 'dto1')::numeric, 0),
            coalesce((l ->> 'dto2')::numeric, 0), coalesce((l ->> 'dto3')::numeric, 0),
            coalesce((l ->> 'iva_pct')::numeric, 21), coalesce((l ->> 'coste')::numeric, 0));
  end loop;
  perform set_config('ventas.sin_recalculo', '', true);

  -- La cabecera al final: su disparador suma las líneas nuevas.
  update public.ventas_documentos set
      serie = coalesce(nullif(btrim(p ->> 'serie'), ''), serie),
      fecha = coalesce((p ->> 'fecha')::date, fecha),
      estado = coalesce(p ->> 'estado', estado),
      cliente_id = nullif(p ->> 'cliente_id', '')::uuid,
      cliente_nombre = coalesce(nullif(btrim(p ->> 'cliente_nombre'), ''), '(sin nombre)'),
      cliente_nif = nullif(btrim(p ->> 'cliente_nif'), ''),
      cliente_direccion = nullif(btrim(p ->> 'cliente_direccion'), ''),
      cliente_cp = nullif(btrim(p ->> 'cliente_cp'), ''),
      cliente_poblacion = nullif(btrim(p ->> 'cliente_poblacion'), ''),
      cliente_provincia = nullif(btrim(p ->> 'cliente_provincia'), ''),
      cliente_pais = nullif(btrim(p ->> 'cliente_pais'), ''),
      cliente_telefono = nullif(btrim(p ->> 'cliente_telefono'), ''),
      cliente_email = nullif(btrim(p ->> 'cliente_email'), ''),
      regimen_iva = coalesce(p ->> 'regimen_iva', 'general'),
      recargo_equivalencia = coalesce((p ->> 'recargo_equivalencia')::boolean, false),
      descuento_pct = coalesce((p ->> 'descuento_pct')::numeric, 0),
      pronto_pago_pct = coalesce((p ->> 'pronto_pago_pct')::numeric, 0),
      retencion_pct = coalesce((p ->> 'retencion_pct')::numeric, 0),
      forma_pago_id = nullif(p ->> 'forma_pago_id', '')::uuid,
      vencimientos = case when jsonb_typeof(p -> 'vencimientos') = 'array' then p -> 'vencimientos' else '[]'::jsonb end,
      referencia = nullif(btrim(p ->> 'referencia'), ''),
      observaciones = nullif(btrim(p ->> 'observaciones'), ''),
      notas_privadas = nullif(btrim(p ->> 'notas_privadas'), ''),
      validez_dias = coalesce((p ->> 'validez_dias')::integer, validez_dias),
      motivo_rectificacion = nullif(btrim(p ->> 'motivo_rectificacion'), ''),
      proyecto_id = nullif(p ->> 'proyecto_id', '')::uuid
   where id = v_id;
  return v_id;
end;
$$;

-- Emitir una factura en borrador: recibe el siguiente número de su serie y queda cerrada.
create or replace function public.ventas_emitir_factura(p_id uuid, p_fecha date default null)
returns public.ventas_documentos language plpgsql security definer set search_path = public
as $$
declare
  d public.ventas_documentos;
  v_fecha date;
  v_ultima date;
  v_ejercicio integer;
  v_venc jsonb;
  v_dias integer[];
  v_n integer;
  v_parte numeric;
begin
  perform public.ventas_exigir_edicion();
  select * into d from public.ventas_documentos where id = p_id for update;
  if not found or d.tipo <> 'factura' then
    raise exception 'ventas_no_encontrada: no existe esa factura' using errcode = 'P0001';
  end if;
  if d.estado <> 'borrador' then
    raise exception 'ventas_ya_emitida: la factura ya estaba emitida' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.ventas_lineas l where l.documento_id = p_id) then
    raise exception 'ventas_sin_lineas: la factura no tiene líneas' using errcode = 'P0001';
  end if;
  v_fecha := coalesce(p_fecha, d.fecha);
  v_ejercicio := extract(year from v_fecha)::integer;
  -- Fechas correlativas dentro de la serie: no se emite con fecha anterior a la última emitida.
  select max(fecha) into v_ultima from public.ventas_documentos
   where tipo = 'factura' and serie = d.serie and ejercicio = v_ejercicio and estado <> 'borrador';
  if v_ultima is not null and v_fecha < v_ultima then
    raise exception 'ventas_fecha_anterior: la última factura de la serie % es del %; no se puede emitir con fecha anterior',
      d.serie, to_char(v_ultima, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  -- Vencimientos: si no se escribieron a mano, los de la forma de pago (a partes iguales; el pico, en el último).
  v_venc := d.vencimientos;
  if jsonb_array_length(v_venc) = 0 then
    select dias into v_dias from public.ventas_formas_pago where id = d.forma_pago_id;
    v_n := coalesce(array_length(v_dias, 1), 0);
    if v_n > 0 then
      for i in 1 .. v_n loop
        v_parte := case when i < v_n then round(d.total / v_n, 2) else d.total - round(d.total / v_n, 2) * (v_n - 1) end;
        v_venc := v_venc || jsonb_build_object('fecha', to_char(v_fecha + v_dias[i], 'YYYY-MM-DD'), 'importe', v_parte);
      end loop;
    end if;
  end if;
  perform set_config('ventas.interno', '1', true);
  update public.ventas_documentos
     set fecha = v_fecha, ejercicio = v_ejercicio, estado = 'emitida', emitida_en = now(), vencimientos = v_venc,
         numero = public.ventas_siguiente_numero('factura', v_ejercicio, d.serie)
   where id = p_id
  returning * into d;
  perform set_config('ventas.interno', '', true);
  return d;
end;
$$;

-- Pasar presupuestos a albarán o factura, o albaranes a factura: un documento nuevo con sus líneas y su rastro.
create or replace function public.ventas_convertir(p_origenes uuid[], p_tipo text)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  o public.ventas_documentos;
  v_primero public.ventas_documentos;
  v_nuevo uuid;
  v_pos integer := 0;
  v_n integer := 0;
  v_id uuid;
  l record;
begin
  perform public.ventas_exigir_edicion();
  if p_tipo not in ('albaran', 'factura') or coalesce(array_length(p_origenes, 1), 0) = 0 then
    raise exception 'ventas_conversion_no_valida' using errcode = 'P0001';
  end if;
  foreach v_id in array p_origenes loop
    select * into o from public.ventas_documentos where id = v_id for update;
    if not found then raise exception 'ventas_no_encontrada: falta un documento de origen' using errcode = 'P0001'; end if;
    if not ((o.tipo = 'presupuesto' and p_tipo in ('albaran', 'factura')) or (o.tipo = 'albaran' and p_tipo = 'factura')) then
      raise exception 'ventas_conversion_no_valida: de % no se pasa a %', o.tipo, p_tipo using errcode = 'P0001';
    end if;
    if o.tipo = 'albaran' and o.estado = 'facturado' then
      raise exception 'ventas_ya_facturado: el albarán %-% ya está facturado', o.serie, o.numero using errcode = 'P0001';
    end if;
    if v_n = 0 then
      v_primero := o;
    elsif o.tipo <> v_primero.tipo or o.cliente_id is distinct from v_primero.cliente_id
          or lower(o.cliente_nombre) <> lower(v_primero.cliente_nombre) then
      raise exception 'ventas_conversion_no_valida: los documentos tienen que ser del mismo tipo y del mismo cliente' using errcode = 'P0001';
    end if;
    v_n := v_n + 1;
  end loop;

  insert into public.ventas_documentos (tipo, serie, ejercicio, fecha, estado, cliente_id, cliente_nombre, cliente_nif,
      cliente_direccion, cliente_cp, cliente_poblacion, cliente_provincia, cliente_pais, cliente_telefono, cliente_email,
      regimen_iva, recargo_equivalencia, descuento_pct, pronto_pago_pct, retencion_pct, forma_pago_id, referencia,
      observaciones, proyecto_id)
  values (p_tipo, '', extract(year from current_date)::integer, current_date, 'pendiente', v_primero.cliente_id,
      v_primero.cliente_nombre, v_primero.cliente_nif, v_primero.cliente_direccion, v_primero.cliente_cp,
      v_primero.cliente_poblacion, v_primero.cliente_provincia, v_primero.cliente_pais, v_primero.cliente_telefono,
      v_primero.cliente_email, v_primero.regimen_iva, v_primero.recargo_equivalencia, v_primero.descuento_pct,
      v_primero.pronto_pago_pct, v_primero.retencion_pct, v_primero.forma_pago_id, v_primero.referencia,
      v_primero.observaciones, v_primero.proyecto_id)
  returning id into v_nuevo;

  foreach v_id in array p_origenes loop
    select * into o from public.ventas_documentos where id = v_id;
    -- Al juntar varios albaranes, una línea de texto dice de cuál es cada bloque (como hace Factusol).
    if v_n > 1 then
      v_pos := v_pos + 1;
      insert into public.ventas_lineas (documento_id, posicion, descripcion, cantidad, precio, iva_pct)
      values (v_nuevo, v_pos,
              case when o.tipo = 'albaran' then 'Albarán ' else 'Presupuesto ' end || o.serie || '-' || lpad(o.numero::text, 6, '0')
                || ' del ' || to_char(o.fecha, 'DD/MM/YYYY'), 0, 0,
              coalesce((select iva_pct from public.ventas_lineas where documento_id = o.id order by posicion limit 1), 21));
    end if;
    for l in select * from public.ventas_lineas where documento_id = o.id order by posicion, id loop
      v_pos := v_pos + 1;
      insert into public.ventas_lineas (documento_id, posicion, articulo_id, codigo, descripcion, cantidad, alto, ancho,
                                        precio, dto1, dto2, dto3, iva_pct, coste)
      values (v_nuevo, v_pos, l.articulo_id, l.codigo, l.descripcion, l.cantidad, l.alto, l.ancho, l.precio, l.dto1,
              l.dto2, l.dto3, l.iva_pct, l.coste);
    end loop;
    insert into public.ventas_relaciones (origen_id, destino_id) values (o.id, v_nuevo);
    perform set_config('ventas.interno', '1', true);
    update public.ventas_documentos
       set estado = case when tipo = 'albaran' then 'facturado' else 'aceptado' end
     where id = o.id and ((tipo = 'albaran' and estado = 'pendiente') or (tipo = 'presupuesto' and estado in ('pendiente', 'enviado')));
    perform set_config('ventas.interno', '', true);
  end loop;
  return v_nuevo;
end;
$$;

-- Rectificativa de una factura emitida: un borrador en la serie de rectificativas con sus líneas en negativo.
create or replace function public.ventas_rectificar(p_id uuid, p_motivo text default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  o public.ventas_documentos;
  v_cfg public.ventas_config;
  v_nuevo uuid;
begin
  perform public.ventas_exigir_edicion();
  select * into o from public.ventas_documentos where id = p_id;
  if not found or o.tipo <> 'factura' or o.estado <> 'emitida' then
    raise exception 'ventas_no_rectificable: solo se rectifica una factura emitida' using errcode = 'P0001';
  end if;
  select * into v_cfg from public.ventas_config where id = 1;
  insert into public.ventas_documentos (tipo, serie, ejercicio, fecha, estado, cliente_id, cliente_nombre, cliente_nif,
      cliente_direccion, cliente_cp, cliente_poblacion, cliente_provincia, cliente_pais, cliente_telefono, cliente_email,
      regimen_iva, recargo_equivalencia, descuento_pct, pronto_pago_pct, retencion_pct, forma_pago_id, rectifica_id,
      motivo_rectificacion, proyecto_id)
  values ('factura', v_cfg.serie_rectificativa, extract(year from current_date)::integer, current_date, 'borrador',
      o.cliente_id, o.cliente_nombre, o.cliente_nif, o.cliente_direccion, o.cliente_cp, o.cliente_poblacion,
      o.cliente_provincia, o.cliente_pais, o.cliente_telefono, o.cliente_email, o.regimen_iva, o.recargo_equivalencia,
      o.descuento_pct, o.pronto_pago_pct, o.retencion_pct, o.forma_pago_id, o.id,
      nullif(left(btrim(coalesce(p_motivo, '')), 500), ''), o.proyecto_id)
  returning id into v_nuevo;
  insert into public.ventas_lineas (documento_id, posicion, articulo_id, codigo, descripcion, cantidad, alto, ancho,
                                    precio, dto1, dto2, dto3, iva_pct, coste)
  select v_nuevo, l.posicion, l.articulo_id, l.codigo, l.descripcion, -l.cantidad, l.alto, l.ancho, l.precio, l.dto1,
         l.dto2, l.dto3, l.iva_pct, l.coste
    from public.ventas_lineas l where l.documento_id = o.id order by l.posicion, l.id;
  return v_nuevo;
end;
$$;

-- El INSERT de arriba lleva rectifica_id: el disparador «antes» elige la serie de rectificativas si llega vacía.

-- ─── 10. Importar de Factusol ───────────────────────────────────────────────
-- El panel lee el .MDB en el navegador (src/lib/ventas/factusol.ts) y manda los datos por bloques. Cada bloque es un
-- JSON con las claves que traiga: formas_pago, familias, articulos, clientes y documentos (con sus lineas y cobros).
-- Se puede repetir: lo que ya estaba se actualiza por su código o su número. Lo creado en el panel no se toca.
create or replace function public.ventas_importar_factusol(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  x jsonb;
  y jsonb;
  v_id uuid;
  v_doc uuid;
  v_origen text;
  v_cliente uuid;
  v_fp uuid;
  v_fam uuid;
  v_art uuid;
  v_pos integer;
  n_fp integer := 0; n_fam integer := 0; n_art integer := 0; n_cli integer := 0; n_doc integer := 0;
  n_lin integer := 0; n_cob integer := 0; n_omit integer := 0; n_rel integer := 0;
  v_omitidos jsonb := '[]'::jsonb;
begin
  perform public.ventas_exigir_edicion();
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'ventas_importacion_no_valida' using errcode = 'P0001';
  end if;
  perform set_config('ventas.importando', '1', true);

  for x in select * from jsonb_array_elements(coalesce(p -> 'formas_pago', '[]'::jsonb)) loop
    insert into public.ventas_formas_pago as f (codigo, descripcion, dias, efectivo, origen)
    values (left(x ->> 'codigo', 10), left(coalesce(nullif(btrim(x ->> 'descripcion'), ''), x ->> 'codigo'), 120),
            coalesce((select array_agg(v::integer) from jsonb_array_elements_text(coalesce(x -> 'dias', '[]'::jsonb)) v), '{}'),
            coalesce((x ->> 'efectivo')::boolean, false), 'factusol')
    on conflict (codigo) do update set descripcion = excluded.descripcion, dias = excluded.dias, efectivo = excluded.efectivo
      where f.origen = 'factusol';
    n_fp := n_fp + 1;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p -> 'familias', '[]'::jsonb)) loop
    insert into public.ventas_familias as f (codigo, descripcion, origen)
    values (left(x ->> 'codigo', 10), left(coalesce(nullif(btrim(x ->> 'descripcion'), ''), x ->> 'codigo'), 120), 'factusol')
    on conflict (codigo) do update set descripcion = excluded.descripcion where f.origen = 'factusol';
    n_fam := n_fam + 1;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p -> 'articulos', '[]'::jsonb)) loop
    select id into v_fam from public.ventas_familias where codigo = nullif(btrim(x ->> 'familia'), '');
    insert into public.ventas_articulos as a (codigo, descripcion, descripcion_larga, familia_id, iva_tipo, coste, precio,
        referencia_proveedor, codigo_barras, controla_stock, stock, ubicacion, observaciones, activo, origen)
    values (left(x ->> 'codigo', 30), left(coalesce(nullif(btrim(x ->> 'descripcion'), ''), x ->> 'codigo'), 500),
        nullif(left(x ->> 'descripcion_larga', 5000), ''), v_fam, coalesce(x ->> 'iva_tipo', 'general'),
        greatest(coalesce((x ->> 'coste')::numeric, 0), 0), greatest(coalesce((x ->> 'precio')::numeric, 0), 0),
        nullif(left(x ->> 'referencia_proveedor', 60), ''), nullif(left(x ->> 'codigo_barras', 60), ''),
        coalesce((x ->> 'controla_stock')::boolean, false), coalesce((x ->> 'stock')::numeric, 0),
        nullif(left(x ->> 'ubicacion', 60), ''), nullif(left(x ->> 'observaciones', 5000), ''),
        coalesce((x ->> 'activo')::boolean, true), 'factusol')
    on conflict (codigo) do update set descripcion = excluded.descripcion, descripcion_larga = excluded.descripcion_larga,
        familia_id = excluded.familia_id, iva_tipo = excluded.iva_tipo, coste = excluded.coste, precio = excluded.precio,
        referencia_proveedor = excluded.referencia_proveedor, codigo_barras = excluded.codigo_barras,
        controla_stock = excluded.controla_stock, stock = excluded.stock, ubicacion = excluded.ubicacion,
        observaciones = excluded.observaciones, activo = excluded.activo
      where a.origen = 'factusol';
    n_art := n_art + 1;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p -> 'clientes', '[]'::jsonb)) loop
    select id into v_fp from public.ventas_formas_pago where codigo = nullif(btrim(x ->> 'forma_pago'), '');
    select id into v_cliente from public.clientes where codigo = (x ->> 'codigo')::integer;
    if v_cliente is null and nullif(btrim(x ->> 'nif'), '') is not null then
      -- Un cliente que ya estaba en Proyectos con ese NIF (y solo uno): se le pone el código en vez de duplicarlo.
      select min(c.id::text)::uuid into v_cliente from public.clientes c
       where c.codigo is null and upper(regexp_replace(c.nif, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(x ->> 'nif', '[^A-Za-z0-9]', '', 'g'))
      having count(*) = 1;
    end if;
    if v_cliente is null then
      insert into public.clientes (codigo, nombre, nombre_comercial, nif, telefono, movil, email, direccion, cp, poblacion,
          provincia, pais, contacto, forma_pago_id, regimen_iva, recargo_equivalencia, retencion_pct, descuento_pct, iban,
          notas, activo, tipo, en_proyectos, importado_de)
      values ((x ->> 'codigo')::integer, left(coalesce(nullif(btrim(x ->> 'nombre'), ''), 'Cliente ' || (x ->> 'codigo')), 200),
          nullif(left(x ->> 'nombre_comercial', 200), ''), nullif(left(x ->> 'nif', 20), ''), nullif(left(x ->> 'telefono', 40), ''),
          nullif(left(x ->> 'movil', 60), ''), nullif(left(x ->> 'email', 200), ''), nullif(left(x ->> 'direccion', 300), ''),
          nullif(left(x ->> 'cp', 12), ''), nullif(left(x ->> 'poblacion', 120), ''), nullif(left(x ->> 'provincia', 80), ''),
          nullif(left(x ->> 'pais', 80), ''), nullif(left(x ->> 'contacto', 120), ''), v_fp,
          coalesce(x ->> 'regimen_iva', 'general'), coalesce((x ->> 'recargo_equivalencia')::boolean, false),
          least(greatest(coalesce((x ->> 'retencion_pct')::numeric, 0), 0), 100),
          least(greatest(coalesce((x ->> 'descuento_pct')::numeric, 0), 0), 100), nullif(left(x ->> 'iban', 40), ''),
          nullif(left(x ->> 'notas', 5000), ''), coalesce((x ->> 'activo')::boolean, true), 'particular', false, 'factusol');
    else
      -- Ya existe: se completan los datos fiscales. El nombre y lo de Proyectos solo cambian si el cliente vino de Factusol.
      update public.clientes c set
          codigo = (x ->> 'codigo')::integer,
          nombre = case when c.importado_de = 'factusol' then left(coalesce(nullif(btrim(x ->> 'nombre'), ''), c.nombre), 200) else c.nombre end,
          nombre_comercial = coalesce(nullif(left(x ->> 'nombre_comercial', 200), ''), c.nombre_comercial),
          nif = coalesce(nullif(left(x ->> 'nif', 20), ''), c.nif),
          telefono = coalesce(nullif(left(x ->> 'telefono', 40), ''), c.telefono),
          movil = coalesce(nullif(left(x ->> 'movil', 60), ''), c.movil),
          email = coalesce(nullif(left(x ->> 'email', 200), ''), c.email),
          direccion = coalesce(nullif(left(x ->> 'direccion', 300), ''), c.direccion),
          cp = coalesce(nullif(left(x ->> 'cp', 12), ''), c.cp),
          poblacion = coalesce(nullif(left(x ->> 'poblacion', 120), ''), c.poblacion),
          provincia = coalesce(nullif(left(x ->> 'provincia', 80), ''), c.provincia),
          pais = coalesce(nullif(left(x ->> 'pais', 80), ''), c.pais),
          contacto = coalesce(nullif(left(x ->> 'contacto', 120), ''), c.contacto),
          forma_pago_id = coalesce(v_fp, c.forma_pago_id),
          regimen_iva = coalesce(x ->> 'regimen_iva', c.regimen_iva),
          recargo_equivalencia = coalesce((x ->> 'recargo_equivalencia')::boolean, c.recargo_equivalencia),
          retencion_pct = least(greatest(coalesce((x ->> 'retencion_pct')::numeric, c.retencion_pct), 0), 100),
          descuento_pct = least(greatest(coalesce((x ->> 'descuento_pct')::numeric, c.descuento_pct), 0), 100),
          iban = coalesce(nullif(left(x ->> 'iban', 40), ''), c.iban)
       where c.id = v_cliente;
    end if;
    n_cli := n_cli + 1;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p -> 'documentos', '[]'::jsonb)) loop
    select id, origen into v_doc, v_origen from public.ventas_documentos
     where tipo = x ->> 'tipo' and ejercicio = (x ->> 'ejercicio')::integer and serie = upper(x ->> 'serie')
       and numero = (x ->> 'numero')::integer;
    if v_doc is not null and v_origen <> 'factusol' then
      -- Ese número ya lo usa un documento hecho en el panel: no se pisa.
      n_omit := n_omit + 1;
      if jsonb_array_length(v_omitidos) < 50 then
        v_omitidos := v_omitidos || jsonb_build_object('tipo', x ->> 'tipo', 'ejercicio', x -> 'ejercicio', 'serie', x ->> 'serie', 'numero', x -> 'numero');
      end if;
      continue;
    end if;
    v_cliente := null;
    if nullif(x ->> 'cliente_codigo', '') is not null then
      select id into v_cliente from public.clientes where codigo = (x ->> 'cliente_codigo')::integer;
    end if;
    select id into v_fp from public.ventas_formas_pago where codigo = nullif(btrim(x ->> 'forma_pago'), '');
    if v_doc is null then
      insert into public.ventas_documentos (tipo, serie, ejercicio, numero, fecha, estado, cliente_id, cliente_nombre,
          cliente_nif, cliente_direccion, cliente_cp, cliente_poblacion, cliente_provincia, cliente_pais, cliente_telefono,
          cliente_email, regimen_iva, recargo_equivalencia, descuento_pct, pronto_pago_pct, retencion_pct, neto,
          base_imponible, cuota_iva, cuota_recargo, retencion_importe, total, desglose, forma_pago_id, vencimientos,
          referencia, observaciones, notas_privadas, cobrado, estado_cobro, origen, emitida_en, creado_por)
      values (x ->> 'tipo', upper(x ->> 'serie'), (x ->> 'ejercicio')::integer, (x ->> 'numero')::integer, (x ->> 'fecha')::date,
          x ->> 'estado', v_cliente, left(coalesce(nullif(btrim(x ->> 'cliente_nombre'), ''), '(sin nombre)'), 200),
          nullif(left(x ->> 'cliente_nif', 20), ''), nullif(left(x ->> 'cliente_direccion', 300), ''),
          nullif(left(x ->> 'cliente_cp', 12), ''), nullif(left(x ->> 'cliente_poblacion', 120), ''),
          nullif(left(x ->> 'cliente_provincia', 80), ''), nullif(left(x ->> 'cliente_pais', 80), ''),
          nullif(left(x ->> 'cliente_telefono', 60), ''), nullif(left(x ->> 'cliente_email', 200), ''),
          coalesce(x ->> 'regimen_iva', 'general'), coalesce((x ->> 'recargo_equivalencia')::boolean, false),
          least(greatest(coalesce((x ->> 'descuento_pct')::numeric, 0), 0), 100),
          least(greatest(coalesce((x ->> 'pronto_pago_pct')::numeric, 0), 0), 100),
          least(greatest(coalesce((x ->> 'retencion_pct')::numeric, 0), 0), 100),
          coalesce((x ->> 'neto')::numeric, 0), coalesce((x ->> 'base_imponible')::numeric, 0),
          coalesce((x ->> 'cuota_iva')::numeric, 0), coalesce((x ->> 'cuota_recargo')::numeric, 0),
          coalesce((x ->> 'retencion_importe')::numeric, 0), coalesce((x ->> 'total')::numeric, 0),
          coalesce(x -> 'desglose', '[]'::jsonb), v_fp, coalesce(x -> 'vencimientos', '[]'::jsonb),
          nullif(left(x ->> 'referencia', 120), ''), nullif(left(x ->> 'observaciones', 4000), ''),
          nullif(left(x ->> 'notas_privadas', 10000), ''), 0, coalesce(x ->> 'estado_cobro', 'pendiente'), 'factusol',
          case when x ->> 'tipo' = 'factura' then ((x ->> 'fecha')::date)::timestamptz end, auth.uid())
      returning id into v_doc;
    else
      -- Ya importado: se pone al día (lo que el panel añadió encima —notas, proyecto, cobros propios— se conserva).
      update public.ventas_documentos d set
          fecha = (x ->> 'fecha')::date,
          estado = case when d.tipo = 'factura' then x ->> 'estado'
                        when d.estado in ('facturado', 'aceptado', 'rechazado') then d.estado else x ->> 'estado' end,
          cliente_id = coalesce(v_cliente, d.cliente_id),
          cliente_nombre = left(coalesce(nullif(btrim(x ->> 'cliente_nombre'), ''), d.cliente_nombre), 200),
          cliente_nif = nullif(left(x ->> 'cliente_nif', 20), ''), cliente_direccion = nullif(left(x ->> 'cliente_direccion', 300), ''),
          cliente_cp = nullif(left(x ->> 'cliente_cp', 12), ''), cliente_poblacion = nullif(left(x ->> 'cliente_poblacion', 120), ''),
          cliente_provincia = nullif(left(x ->> 'cliente_provincia', 80), ''), cliente_pais = nullif(left(x ->> 'cliente_pais', 80), ''),
          cliente_telefono = nullif(left(x ->> 'cliente_telefono', 60), ''), cliente_email = nullif(left(x ->> 'cliente_email', 200), ''),
          regimen_iva = coalesce(x ->> 'regimen_iva', 'general'),
          recargo_equivalencia = coalesce((x ->> 'recargo_equivalencia')::boolean, false),
          descuento_pct = least(greatest(coalesce((x ->> 'descuento_pct')::numeric, 0), 0), 100),
          pronto_pago_pct = least(greatest(coalesce((x ->> 'pronto_pago_pct')::numeric, 0), 0), 100),
          retencion_pct = least(greatest(coalesce((x ->> 'retencion_pct')::numeric, 0), 0), 100),
          neto = coalesce((x ->> 'neto')::numeric, 0), base_imponible = coalesce((x ->> 'base_imponible')::numeric, 0),
          cuota_iva = coalesce((x ->> 'cuota_iva')::numeric, 0), cuota_recargo = coalesce((x ->> 'cuota_recargo')::numeric, 0),
          retencion_importe = coalesce((x ->> 'retencion_importe')::numeric, 0), total = coalesce((x ->> 'total')::numeric, 0),
          desglose = coalesce(x -> 'desglose', '[]'::jsonb), forma_pago_id = v_fp,
          vencimientos = coalesce(x -> 'vencimientos', '[]'::jsonb),
          referencia = nullif(left(x ->> 'referencia', 120), ''), observaciones = nullif(left(x ->> 'observaciones', 4000), '')
       where d.id = v_doc;
      delete from public.ventas_lineas where documento_id = v_doc;
      delete from public.ventas_cobros where documento_id = v_doc and origen = 'factusol';
    end if;
    n_doc := n_doc + 1;

    v_pos := 0;
    for y in select * from jsonb_array_elements(coalesce(x -> 'lineas', '[]'::jsonb)) loop
      v_pos := v_pos + 1;
      v_art := null;
      if nullif(btrim(y ->> 'codigo'), '') is not null then
        select id into v_art from public.ventas_articulos where codigo = left(y ->> 'codigo', 30);
      end if;
      insert into public.ventas_lineas (documento_id, posicion, articulo_id, codigo, descripcion, cantidad, alto, ancho,
                                        precio, dto1, dto2, dto3, iva_pct, coste, importe)
      values (v_doc, coalesce((y ->> 'posicion')::integer, v_pos), v_art, nullif(left(y ->> 'codigo', 30), ''),
              left(coalesce(y ->> 'descripcion', ''), 8000), coalesce((y ->> 'cantidad')::numeric, 0),
              nullif((y ->> 'alto')::numeric, 0), nullif((y ->> 'ancho')::numeric, 0), coalesce((y ->> 'precio')::numeric, 0),
              least(greatest(coalesce((y ->> 'dto1')::numeric, 0), 0), 100), least(greatest(coalesce((y ->> 'dto2')::numeric, 0), 0), 100),
              least(greatest(coalesce((y ->> 'dto3')::numeric, 0), 0), 100),
              least(greatest(coalesce((y ->> 'iva_pct')::numeric, 0), 0), 100), coalesce((y ->> 'coste')::numeric, 0),
              coalesce((y ->> 'importe')::numeric, 0));
      n_lin := n_lin + 1;
    end loop;

    for y in select * from jsonb_array_elements(coalesce(x -> 'cobros', '[]'::jsonb)) loop
      if coalesce((y ->> 'importe')::numeric, 0) <> 0 then
        select id into v_fp from public.ventas_formas_pago where codigo = nullif(btrim(y ->> 'forma_pago'), '');
        insert into public.ventas_cobros (documento_id, fecha, importe, concepto, forma_pago_id, origen, creado_por)
        values (v_doc, coalesce((y ->> 'fecha')::date, (x ->> 'fecha')::date), (y ->> 'importe')::numeric,
                nullif(left(y ->> 'concepto', 200), ''), v_fp, 'factusol', auth.uid());
        n_cob := n_cob + 1;
      end if;
    end loop;
    -- Lo cobrado es la suma de sus cobros; el estado, el que dice Factusol (salvo que el panel haya apuntado cobros propios).
    update public.ventas_documentos d
       set cobrado = coalesce((select sum(importe) from public.ventas_cobros c where c.documento_id = d.id), 0),
           estado_cobro = case when exists (select 1 from public.ventas_cobros c where c.documento_id = d.id and c.origen = 'panel')
                               then d.estado_cobro else coalesce(x ->> 'estado_cobro', 'pendiente') end
     where d.id = v_doc;
  end loop;

  -- Rastro entre documentos: [{origen: {tipo, ejercicio, serie, numero}, destino: {…}}, …]
  for x in select * from jsonb_array_elements(coalesce(p -> 'relaciones', '[]'::jsonb)) loop
    select id into v_id from public.ventas_documentos
     where tipo = x -> 'origen' ->> 'tipo' and ejercicio = (x -> 'origen' ->> 'ejercicio')::integer
       and serie = upper(x -> 'origen' ->> 'serie') and numero = (x -> 'origen' ->> 'numero')::integer;
    select id into v_doc from public.ventas_documentos
     where tipo = x -> 'destino' ->> 'tipo' and ejercicio = (x -> 'destino' ->> 'ejercicio')::integer
       and serie = upper(x -> 'destino' ->> 'serie') and numero = (x -> 'destino' ->> 'numero')::integer;
    if v_id is not null and v_doc is not null and v_id <> v_doc then
      insert into public.ventas_relaciones (origen_id, destino_id) values (v_id, v_doc) on conflict do nothing;
      n_rel := n_rel + 1;
    end if;
  end loop;

  perform set_config('ventas.importando', '', true);
  return jsonb_build_object('formas_pago', n_fp, 'familias', n_fam, 'articulos', n_art, 'clientes', n_cli,
                            'documentos', n_doc, 'lineas', n_lin, 'cobros', n_cob, 'relaciones', n_rel,
                            'omitidos', n_omit, 'detalle_omitidos', v_omitidos);
end;
$$;

-- Datos de la empresa desde Factusol (F_EMP y F_AUT): solo rellena lo que en Ajustes siga vacío o por defecto.
create or replace function public.ventas_importar_config_factusol(p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform public.ventas_exigir_edicion();
  update public.ventas_config c set
      razon_social = coalesce(c.razon_social, nullif(left(p ->> 'razon_social', 200), '')),
      nombre_comercial = coalesce(c.nombre_comercial, nullif(left(p ->> 'nombre_comercial', 200), '')),
      nif = coalesce(c.nif, nullif(left(p ->> 'nif', 20), '')),
      direccion = coalesce(c.direccion, nullif(left(p ->> 'direccion', 300), '')),
      cp = coalesce(c.cp, nullif(left(p ->> 'cp', 12), '')),
      poblacion = coalesce(c.poblacion, nullif(left(p ->> 'poblacion', 120), '')),
      provincia = coalesce(c.provincia, nullif(left(p ->> 'provincia', 80), '')),
      telefono = coalesce(c.telefono, nullif(left(p ->> 'telefono', 60), '')),
      email = coalesce(c.email, nullif(left(p ->> 'email', 200), '')),
      web = coalesce(c.web, nullif(left(p ->> 'web', 200), '')),
      registro_mercantil = coalesce(c.registro_mercantil, nullif(left(p ->> 'registro_mercantil', 300), ''))
   where c.id = 1;
end;
$$;

-- ─── 11. Lecturas ───────────────────────────────────────────────────────────
-- Resumen para la cabecera de Ventas: cuántos documentos hay de cada tipo y lo pendiente de cobro.
create or replace function public.ventas_resumen()
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when not coalesce(public.can_read_section('ventas') and (select private.sesion_panel_permitida()), false) then '{}'::jsonb else jsonb_build_object(
    'presupuestos_pendientes', (select count(*) from public.ventas_documentos where tipo = 'presupuesto' and estado in ('pendiente', 'enviado') and origen = 'panel'),
    'albaranes_pendientes', (select count(*) from public.ventas_documentos where tipo = 'albaran' and estado = 'pendiente' and origen = 'panel'),
    'facturas_borrador', (select count(*) from public.ventas_documentos where tipo = 'factura' and estado = 'borrador'),
    'pendiente_cobro', (select coalesce(sum(total - cobrado), 0) from public.ventas_documentos
                         where tipo = 'factura' and estado = 'emitida' and estado_cobro in ('pendiente', 'parcial')),
    'facturas_pendientes_cobro', (select count(*) from public.ventas_documentos
                                   where tipo = 'factura' and estado = 'emitida' and estado_cobro in ('pendiente', 'parcial')),
    'ejercicios', (select coalesce(jsonb_agg(e order by e desc), '[]'::jsonb) from (select distinct ejercicio as e from public.ventas_documentos) s)
  ) end
$$;

-- ─── 12. Permisos ───────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['ventas_config', 'ventas_formas_pago', 'ventas_familias', 'ventas_articulos', 'ventas_documentos',
                           'ventas_lineas', 'ventas_relaciones', 'ventas_cobros', 'ventas_numeracion'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  foreach t in array array['ventas_config', 'ventas_formas_pago', 'ventas_familias', 'ventas_articulos', 'ventas_documentos',
                           'ventas_lineas', 'ventas_relaciones', 'ventas_cobros'] loop
    execute format('drop policy if exists "acceso_panel_no_bloqueado" on public.%I', t);
    execute format('create policy "acceso_panel_no_bloqueado" on public.%I as restrictive for all to authenticated
                      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()))', t);
    execute format('drop policy if exists %I on public.%I', t || '_lectura', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_read_section(''ventas'')))',
                   t || '_lectura', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
  -- Con «Editar»: crear, cambiar y borrar (los ajustes, solo cambiar; el rastro lo escribe la base).
  foreach t in array array['ventas_formas_pago', 'ventas_familias', 'ventas_articulos', 'ventas_documentos', 'ventas_lineas',
                           'ventas_cobros'] loop
    execute format('drop policy if exists %I on public.%I', t || '_alta', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.can_edit_section(''ventas'')))',
                   t || '_alta', t);
    execute format('drop policy if exists %I on public.%I', t || '_cambio', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.can_edit_section(''ventas''))) with check ((select public.can_edit_section(''ventas'')))',
                   t || '_cambio', t);
    execute format('drop policy if exists %I on public.%I', t || '_baja', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.can_edit_section(''ventas'')))',
                   t || '_baja', t);
    execute format('grant insert, update, delete on table public.%I to authenticated', t);
  end loop;
end;
$$;
drop policy if exists ventas_config_editar on public.ventas_config;
create policy ventas_config_editar on public.ventas_config for update to authenticated
  using ((select public.can_edit_section('ventas'))) with check ((select public.can_edit_section('ventas')));
grant update (razon_social, nombre_comercial, nif, direccion, cp, poblacion, provincia, telefono, email, web,
              registro_mercantil, iban, iva_general, iva_reducido, iva_superreducido, recargo_general, recargo_reducido,
              recargo_superreducido, serie_presupuesto, serie_albaran, serie_factura, serie_rectificativa,
              validez_presupuesto_dias, pie_presupuesto, pie_albaran, pie_factura)
  on public.ventas_config to authenticated;

-- Clientes: quien tiene Ventas también los lee, los crea y los cambia (borrarlos sigue siendo de Proyectos).
drop policy if exists clientes_lectura_ventas on public.clientes;
create policy clientes_lectura_ventas on public.clientes for select to authenticated
  using ((select public.can_read_section('ventas')));
drop policy if exists clientes_alta_ventas on public.clientes;
create policy clientes_alta_ventas on public.clientes for insert to authenticated
  with check ((select public.can_edit_section('ventas')));
drop policy if exists clientes_cambio_ventas on public.clientes;
create policy clientes_cambio_ventas on public.clientes for update to authenticated
  using ((select public.can_edit_section('ventas'))) with check ((select public.can_edit_section('ventas')));

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.ventas_importando()', 'public.ventas_interno()', 'public.ventas_exigir_edicion()',
    'public.ventas_guardar_documento(uuid, jsonb)', 'public.ventas_config_al_editar()',
    'public.ventas_marcar_actualizado()', 'public.ventas_recargo_de(numeric)',
    'public.ventas_calcular(uuid, text, boolean, numeric, numeric, numeric)',
    'public.ventas_siguiente_numero(text, integer, text)', 'public.ventas_documento_antes()',
    'public.ventas_documento_borrar()', 'public.ventas_linea_antes()', 'public.ventas_lineas_despues()',
    'public.ventas_cobro_antes()', 'public.ventas_apuntar_cobrado(uuid)', 'public.ventas_cobro_despues()',
    'public.ventas_relacion_despues_baja()', 'public.ventas_emitir_factura(uuid, date)',
    'public.ventas_convertir(uuid[], text)', 'public.ventas_rectificar(uuid, text)',
    'public.ventas_importar_factusol(jsonb)', 'public.ventas_importar_config_factusol(jsonb)', 'public.ventas_resumen()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
-- Estas dos solo las usa la base por dentro: nadie las llama desde fuera.
revoke all on function public.ventas_siguiente_numero(text, integer, text) from authenticated;
revoke all on function public.ventas_apuntar_cobrado(uuid) from authenticated;

-- ─── 13. Auditoría ──────────────────────────────────────────────────────────
-- Líneas, rastro y contador no se auditan (sección 1). En el resto, la auditoría se salta durante una importación
-- de Factusol: son decenas de miles de filas que no ha tecleado nadie.
drop trigger if exists trg_auditoria on public.ventas_numeracion;
drop trigger if exists trg_auditoria on public.ventas_lineas;
drop trigger if exists trg_auditoria on public.ventas_relaciones;
do $$
declare
  t text;
begin
  if to_regprocedure('public.fn_registrar_auditoria()') is not null then
    foreach t in array array['ventas_config', 'ventas_formas_pago', 'ventas_familias', 'ventas_articulos', 'ventas_documentos',
                             'ventas_cobros', 'clientes'] loop
      execute format('drop trigger if exists trg_auditoria on public.%I', t);
      execute format('create trigger trg_auditoria after insert or update or delete on public.%I
                        for each row when (not public.ventas_importando()) execute function public.fn_registrar_auditoria()', t);
    end loop;
  end if;
end;
$$;
