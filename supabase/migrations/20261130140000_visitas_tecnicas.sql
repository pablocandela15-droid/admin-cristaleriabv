-- ============================================================================
--  Visitas técnicas: reservas desde la web, Google Calendar y ruta optimizada
-- ----------------------------------------------------------------------------
--  El cliente reserva en la web una hora libre dentro de las franjas del jefe
--  (por ejemplo, martes de 8 a 10, miércoles de 9 a 11 y viernes de 10 a 12).
--  Solo se ofrecen horas en las que cabe la visita (según su tipo y duración)
--  con el viaje desde la anterior y hasta la siguiente, sin pisar lo ocupado
--  en el Google Calendar de la cristalería. Cada visita es un evento allí.
--  Unos días antes (7 por defecto), el optimizador calcula el orden de las
--  visitas de cada franja que hace la ruta más corta y, si ahorra, propone a
--  los clientes afectados una hora nueva por WhatsApp. Nada cambia hasta que
--  el cliente acepta desde el enlace; si no contesta a tiempo o rechaza,
--  mantiene su hora.
--
--  Tablas:
--   · visitas_config (una fila): franjas, tipos de visita y duraciones,
--     antelación, paso de horas, margen, punto de salida, optimizador,
--     WhatsApp y web. Se edita en Visitas técnicas › Ajustes.
--   · visitas_tecnicas: cada visita (cliente, dirección y coordenadas, hora,
--     estado, evento de Google), enlazable a la solicitud de Presupuestos
--     (presupuesto_web_id) y al cliente o proyecto del módulo Proyectos
--     (cliente_id, proyecto_id: uuid sin FK; las FK las añade Proyectos).
--   · visitas_propuestas: los cambios de hora propuestos por el optimizador,
--     con la respuesta del cliente.
--   · visitas_optimizaciones: qué franjas se han optimizado ya (y el resultado).
--   · visitas_google / visitas_google_tokens / visitas_oauth_estados: la
--     conexión con Google Calendar (el refresh token, CIFRADO y solo service
--     role).
--   · visitas_geocache, visitas_limite: direcciones ya buscadas y límite de
--     reservas por huella de IP (solo service role).
--
--  Permisos: sección «visitas» («Ver» consulta; «Editar» cambia ajustes y
--  visitas). Las visitas y propuestas las escriben solo las Edge Functions
--  (service role), para que Google Calendar quede siempre al día.
--
--  Vuelta atrás: supabase/rollbacks/20261130140000_visitas_tecnicas_ROLLBACK.sql.
-- ============================================================================

-- ─── 1. Ajustes (una fila) ──────────────────────────────────────────────────
-- Franjas: [{dia: 1..7 (lunes..domingo), inicio: "HH:MM", fin: "HH:MM"}]. Tipos: [{clave, nombre, minutos}].
create or replace function public.visitas_franjas_validas(p jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare
  f jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 21 then return false; end if;
  for f in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(f) <> 'object'
       or jsonb_typeof(f->'dia') <> 'number' or (f->>'dia')::numeric not in (1, 2, 3, 4, 5, 6, 7)
       or coalesce(f->>'inicio', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or coalesce(f->>'fin', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or (f->>'fin')::time <= (f->>'inicio')::time then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create or replace function public.visitas_tipos_validos(p jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare
  t jsonb;
  claves text[] := '{}';
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 20 then return false; end if;
  for t in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(t) <> 'object'
       or coalesce(t->>'clave', '') !~ '^[a-z0-9_]{1,40}$'
       or char_length(btrim(coalesce(t->>'nombre', ''))) not between 1 and 80
       or jsonb_typeof(t->'minutos') <> 'number' or (t->>'minutos')::numeric not between 10 and 240
       or (t->>'clave') = any(claves) then
      return false;
    end if;
    claves := claves || (t->>'clave');
  end loop;
  return true;
end;
$$;

create table if not exists public.visitas_config (
  id                    smallint primary key default 1 check (id = 1),
  -- Encendido: la web ofrece reservar. Apagado, la web sigue con la solicitud por WhatsApp de siempre.
  activo                boolean not null default false,
  franjas               jsonb not null default
    '[{"dia":2,"inicio":"08:00","fin":"10:00"},{"dia":3,"inicio":"09:00","fin":"11:00"},{"dia":5,"inicio":"10:00","fin":"12:00"}]'::jsonb
                        check (public.visitas_franjas_validas(franjas)),
  tipos                 jsonb not null default
    '[{"clave":"medicion","nombre":"Medir ventanas o mampara","minutos":30},{"clave":"cerramiento","nombre":"Cerramiento","minutos":45},{"clave":"obra","nombre":"Obra grande","minutos":60}]'::jsonb
                        check (public.visitas_tipos_validos(tipos)),
  antelacion_min_dias   integer not null default 2 check (antelacion_min_dias between 0 and 60),
  antelacion_max_dias   integer not null default 42 check (antelacion_max_dias between 1 and 180),
  -- Cada cuántos minutos se ofrece una hora (15 → 8:00, 8:15…) y colchón entre visitas además del viaje.
  paso_minutos          integer not null default 15 check (paso_minutos in (5, 10, 15, 20, 30, 60)),
  margen_minutos        integer not null default 5 check (margen_minutos between 0 and 60),
  -- Días sin visitas (vacaciones, festivos) además de lo ocupado en Google Calendar.
  fechas_bloqueadas     date[] not null default '{}' check (cardinality(fechas_bloqueadas) <= 400),
  -- Punto de salida y vuelta de la ruta (el taller).
  origen_direccion      text not null default 'C/ Pío XII, 5, 03330 Crevillente (Alicante)' check (char_length(origen_direccion) between 3 and 250),
  origen_lat            numeric(9,6) not null default 38.249700 check (origen_lat between -90 and 90),
  origen_lng            numeric(9,6) not null default -0.809400 check (origen_lng between -180 and 180),
  -- Optimizador: cuántos días antes, cuánto tiene que ahorrar (minutos de coche) y horas del cliente para responder.
  optimizar_activo      boolean not null default true,
  dias_optimizacion     integer not null default 7 check (dias_optimizacion between 1 and 30),
  ahorro_minimo         integer not null default 10 check (ahorro_minimo between 1 and 240),
  horas_respuesta       integer not null default 24 check (horas_respuesta between 1 and 168),
  -- WhatsApp: con la API configurada, las propuestas salen solas con esta plantilla; si no, desde el panel.
  envio_automatico      boolean not null default true,
  whatsapp_plantilla    text not null default 'cambio_visita' check (whatsapp_plantilla ~ '^[a-z0-9_]{1,200}$'),
  whatsapp_idioma       text not null default 'es' check (whatsapp_idioma ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  -- Web pública (para el enlace de respuesta: <web_url>/visita/<código>).
  web_url               text not null default 'https://cristaleriabv.vercel.app'
                        check (web_url ~ '^https?://[A-Za-z0-9.-]+(:[0-9]{2,5})?$'),
  google_calendario_id  text not null default 'primary' check (char_length(google_calendario_id) between 1 and 300),
  actualizado_en        timestamptz not null default now(),
  actualizado_por       uuid,
  constraint visitas_config_antelacion check (antelacion_max_dias > antelacion_min_dias)
);
comment on table public.visitas_config is
  'Visitas técnicas (una fila, id = 1): franjas del jefe, tipos de visita con su duración, antelación, paso de horas, '
  'margen, días bloqueados, punto de salida, optimizador de rutas (días antes, ahorro mínimo, horas para responder), '
  'WhatsApp y web. Editable en Visitas técnicas › Ajustes con «Editar» en visitas.';
insert into public.visitas_config (id) values (1) on conflict (id) do nothing;

create or replace function public.visitas_config_al_editar()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), old.actualizado_por);
  return new;
end;
$$;
drop trigger if exists visitas_config_al_editar on public.visitas_config;
create trigger visitas_config_al_editar before update on public.visitas_config
  for each row execute function public.visitas_config_al_editar();

-- ─── 2. Visitas ─────────────────────────────────────────────────────────────
create sequence if not exists public.visitas_referencia_seq;

create table if not exists public.visitas_tecnicas (
  id                  uuid primary key default gen_random_uuid(),
  referencia          text not null unique default ('VT-' || lpad(nextval('public.visitas_referencia_seq')::text, 5, '0')),
  -- reservada → hecha | cancelada | no_presentado
  estado              text not null default 'reservada' check (estado in ('reservada', 'hecha', 'cancelada', 'no_presentado')),
  fecha               date not null,
  hora_inicio         time not null,
  duracion_min        integer not null check (duracion_min between 10 and 480),
  hora_fin            time generated always as (hora_inicio + make_interval(mins => duracion_min)) stored,
  tipo_clave          text not null check (tipo_clave ~ '^[a-z0-9_]{1,40}$'),
  tipo_nombre         text not null check (char_length(tipo_nombre) between 1 and 80),
  cliente_nombre      text not null check (char_length(cliente_nombre) between 2 and 120),
  cliente_telefono    text not null check (char_length(cliente_telefono) between 6 and 30),
  cliente_email       text check (cliente_email is null or (char_length(cliente_email) <= 200 and cliente_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  direccion           text not null check (char_length(direccion) between 3 and 250),
  poblacion           text not null check (char_length(poblacion) between 2 and 120),
  direccion_mapa      text check (direccion_mapa is null or char_length(direccion_mapa) <= 400),
  lat                 numeric(9,6) check (lat is null or lat between -90 and 90),
  lng                 numeric(9,6) check (lng is null or lng between -180 and 180),
  notas               text check (notas is null or char_length(notas) <= 1000),
  notas_internas      text check (notas_internas is null or char_length(notas_internas) <= 2000),
  origen              text not null default 'web' check (origen in ('web', 'panel')),
  -- Enlaces: solicitud de Presupuestos y, cuando exista el módulo, cliente y proyecto (sin FK: las añade Proyectos).
  presupuesto_web_id  uuid references public.presupuestos(id) on delete set null,
  cliente_id          uuid,
  proyecto_id         uuid,
  -- Google Calendar: pendiente (hay que crear o cambiar el evento) · ok · error · sin_conexion
  google_evento_id    text check (google_evento_id is null or char_length(google_evento_id) <= 1024),
  google_estado       text not null default 'pendiente' check (google_estado in ('pendiente', 'ok', 'error', 'sin_conexion')),
  google_error        text check (google_error is null or char_length(google_error) <= 500),
  google_intentos     integer not null default 0,
  -- Hora original (la que reservó el cliente) si la ha cambiado una propuesta aceptada.
  hora_reservada      time,
  cancelada_en        timestamptz,
  motivo_cancelacion  text check (motivo_cancelacion is null or char_length(motivo_cancelacion) <= 500),
  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now(),
  creado_por          uuid,
  constraint visitas_coordenadas check ((lat is null) = (lng is null)),
  constraint visitas_mismo_dia check (extract(hour from hora_inicio) * 60 + extract(minute from hora_inicio) + duracion_min <= 1439)
);
comment on table public.visitas_tecnicas is
  'Visitas técnicas (toma de medidas) reservadas desde la web o desde el panel: cliente, dirección y coordenadas, fecha, '
  'hora y duración, estado y su evento de Google Calendar. Enlaza con la solicitud de Presupuestos (presupuesto_web_id) '
  'y con Proyectos (cliente_id, proyecto_id). La escriben solo las Edge Functions visitas-web y visitas-panel.';
create index if not exists visitas_tecnicas_fecha_idx on public.visitas_tecnicas (fecha, hora_inicio) where estado <> 'cancelada';
create index if not exists visitas_tecnicas_google_idx on public.visitas_tecnicas (google_estado) where google_estado in ('pendiente', 'error');
create index if not exists visitas_tecnicas_presupuesto_idx on public.visitas_tecnicas (presupuesto_web_id) where presupuesto_web_id is not null;
create index if not exists visitas_tecnicas_proyecto_idx on public.visitas_tecnicas (proyecto_id) where proyecto_id is not null;
create index if not exists visitas_tecnicas_cliente_idx on public.visitas_tecnicas (cliente_id) where cliente_id is not null;

create or replace function public.visitas_al_actualizar()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.actualizado_en := now();
  -- Cambia algo que sale en el calendario: hay que volver a sincronizar.
  if (new.fecha, new.hora_inicio, new.duracion_min, new.estado, new.cliente_nombre, new.cliente_telefono, new.direccion,
      new.poblacion, new.tipo_nombre, coalesce(new.notas, ''))
     is distinct from
     (old.fecha, old.hora_inicio, old.duracion_min, old.estado, old.cliente_nombre, old.cliente_telefono, old.direccion,
      old.poblacion, old.tipo_nombre, coalesce(old.notas, ''))
     and new.google_estado is not distinct from old.google_estado then
    new.google_estado := 'pendiente';
    new.google_intentos := 0;
  end if;
  if new.estado = 'cancelada' and old.estado <> 'cancelada' then
    new.cancelada_en := coalesce(new.cancelada_en, now());
  end if;
  return new;
end;
$$;
drop trigger if exists visitas_al_actualizar on public.visitas_tecnicas;
create trigger visitas_al_actualizar before update on public.visitas_tecnicas
  for each row execute function public.visitas_al_actualizar();

-- ─── 3. Propuestas de cambio y optimizaciones ───────────────────────────────
create table if not exists public.visitas_optimizaciones (
  id             uuid primary key default gen_random_uuid(),
  fecha          date not null,
  franja_inicio  time not null,
  franja_fin     time not null,
  ejecutada_en   timestamptz not null default now(),
  -- sin_cambios (no ahorra lo suficiente o hay menos de 2) · propuesta · error
  resultado      text not null check (resultado in ('sin_cambios', 'propuesta', 'error')),
  viaje_actual   integer,
  viaje_nuevo    integer,
  fuente_rutas   text check (fuente_rutas is null or fuente_rutas in ('ors', 'osrm', 'estimacion')),
  detalle        jsonb not null default '{}'::jsonb,
  manual         boolean not null default false,
  unique (fecha, franja_inicio)
);
comment on table public.visitas_optimizaciones is
  'Una fila por franja optimizada (automática unos días antes, o a mano desde el panel): minutos de coche con el orden '
  'actual y con el propuesto, de dónde salen los tiempos (ORS, OSRM o estimación) y el resultado.';

create table if not exists public.visitas_propuestas (
  id               uuid primary key default gen_random_uuid(),
  optimizacion_id  uuid not null references public.visitas_optimizaciones(id) on delete cascade,
  visita_id        uuid not null references public.visitas_tecnicas(id) on delete cascade,
  hora_actual      time not null,
  hora_propuesta   time not null,
  -- pendiente → aceptada (→ aplicada) | rechazada | caducada | anulada (la visita cambió o se canceló)
  estado           text not null default 'pendiente' check (estado in ('pendiente', 'aceptada', 'rechazada', 'caducada', 'anulada')),
  aplicada         boolean not null default false,
  -- Aceptada, pero no se pudo aplicar porque otra visita del día no se movió (y ya no se moverá).
  sin_aplicar      boolean not null default false,
  mensaje          text check (mensaje is null or char_length(mensaje) <= 1500),
  caduca_en        timestamptz not null,
  -- whatsapp_api (salió sola) · manual (desde el panel). null = sin enviar.
  enviada_por      text check (enviada_por is null or enviada_por in ('whatsapp_api', 'manual')),
  enviada_en       timestamptz,
  envio_error      text check (envio_error is null or char_length(envio_error) <= 500),
  respondida_en    timestamptz,
  creado_en        timestamptz not null default now(),
  check (hora_propuesta <> hora_actual)
);
comment on table public.visitas_propuestas is
  'Cambio de hora propuesto a un cliente por el optimizador de rutas. Solo se aplica si el cliente lo acepta desde su '
  'enlace (visitas-web, código firmado con HMAC: no se guarda) antes de caduca_en; si no, mantiene su hora.';
create index if not exists visitas_propuestas_visita_idx on public.visitas_propuestas (visita_id, creado_en desc);
create index if not exists visitas_propuestas_pendientes_idx on public.visitas_propuestas (caduca_en) where estado = 'pendiente';
create unique index if not exists visitas_propuestas_una_abierta on public.visitas_propuestas (visita_id)
  where estado = 'pendiente' or (estado = 'aceptada' and not aplicada and not sin_aplicar);

-- ─── 4. Google Calendar ─────────────────────────────────────────────────────
create table if not exists public.visitas_google (
  id             smallint primary key default 1 check (id = 1),
  conectado      boolean not null default false,
  email          text check (email is null or char_length(email) <= 200),
  conectado_en   timestamptz,
  conectado_por  uuid,
  comprobado_en  timestamptz,
  error          text check (error is null or char_length(error) <= 500),
  actualizado_en timestamptz not null default now()
);
comment on table public.visitas_google is
  'Conexión de Visitas técnicas con Google Calendar (una fila): si está conectada, la cuenta y el último error. SIN '
  'tokens. La escriben solo las funciones visitas-panel y visitas-google-oauth.';
insert into public.visitas_google (id) values (1) on conflict (id) do nothing;

create table if not exists public.visitas_google_tokens (
  id             smallint primary key default 1 check (id = 1),
  refresh_token  text check (refresh_token is null or (char_length(refresh_token) <= 20000 and refresh_token ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')),
  actualizado_en timestamptz not null default now()
);
comment on table public.visitas_google_tokens is
  'Refresh token de Google Calendar CIFRADO (AES-GCM con la clave de los secretos de las funciones). Solo service role.';
insert into public.visitas_google_tokens (id) values (1) on conflict (id) do nothing;

create table if not exists public.visitas_oauth_estados (
  hash        text primary key check (hash ~ '^[0-9a-f]{64}$'),
  usuario_id  uuid not null,
  volver_a    text not null check (char_length(volver_a) <= 200 and volver_a ~ '^https?://[A-Za-z0-9.-]+(:[0-9]{2,5})?$'),
  creado_en   timestamptz not null default now(),
  caduca_en   timestamptz not null default now() + interval '15 minutes',
  usado_en    timestamptz
);
comment on table public.visitas_oauth_estados is
  '«state» del OAuth de Google Calendar: su sha256, de un solo uso y 15 minutos. Solo service role.';

-- ─── 5. Auxiliares (solo service role) ──────────────────────────────────────
create table if not exists public.visitas_geocache (
  clave       text primary key check (char_length(clave) <= 400),
  lat         numeric(9,6) not null,
  lng         numeric(9,6) not null,
  etiqueta    text check (etiqueta is null or char_length(etiqueta) <= 400),
  fuente      text,
  creado_en   timestamptz not null default now()
);
comment on table public.visitas_geocache is 'Direcciones ya buscadas (texto normalizado → coordenadas), 180 días. Solo service role.';

create table if not exists public.visitas_limite (
  id         bigint generated always as identity primary key,
  ip_hash    text not null check (char_length(ip_hash) between 16 and 128),
  accion     text not null check (accion in ('huecos', 'reservar', 'responder')),
  creado_en  timestamptz not null default now()
);
comment on table public.visitas_limite is 'Peticiones públicas de visitas por huella de IP (HMAC, nunca la IP), para los límites. Se purga sola.';
create index if not exists visitas_limite_ip_idx on public.visitas_limite (ip_hash, accion, creado_en desc);

-- ─── 6. Funciones para las Edge Functions (service role) ────────────────────
-- Límite por huella de IP y acción. true = puede seguir (y lo apunta).
create or replace function public.visitas_pasar_limite(p_ip_hash text, p_accion text, p_max integer, p_minutos integer default 60)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 128 then
    raise exception 'Huella de IP no válida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('visitas_limite:' || p_ip_hash));
  delete from public.visitas_limite where creado_en < now() - interval '1 day';
  select count(*) into v_n from public.visitas_limite
   where ip_hash = p_ip_hash and accion = p_accion and creado_en > now() - make_interval(mins => greatest(p_minutos, 1));
  if v_n >= greatest(p_max, 1) then return false; end if;
  insert into public.visitas_limite (ip_hash, accion) values (p_ip_hash, p_accion);
  return true;
end;
$$;

-- Guarda una visita nueva. La Edge Function ya ha comprobado los huecos con los tiempos de viaje; aquí, con el día
-- bloqueado, se vuelve a mirar que no pise otra visita (por si dos clientes reservan la misma hora a la vez).
-- Devuelve {ok: true, id, referencia} o {ok: false, motivo: 'ocupada'}.
create or replace function public.visitas_crear(p_datos jsonb, p_usuario uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_fecha date := (p_datos->>'fecha')::date;
  v_inicio time := (p_datos->>'hora_inicio')::time;
  v_dur integer := (p_datos->>'duracion_min')::integer;
  v_margen integer;
  v_id uuid;
  v_ref text;
  v_presupuesto uuid;
  v_origen text := coalesce(p_datos->>'origen', 'web');
begin
  if v_fecha is null or v_inicio is null or v_dur is null then
    raise exception 'Faltan la fecha, la hora o la duración' using errcode = '22023';
  end if;
  select margen_minutos into v_margen from public.visitas_config where id = 1;
  perform pg_advisory_xact_lock(hashtext('visitas_dia:' || v_fecha::text));
  if coalesce((p_datos->>'forzar')::boolean, false) is false and exists (
    select 1 from public.visitas_tecnicas v
     where v.fecha = v_fecha and v.estado <> 'cancelada'
       and v.hora_inicio < v_inicio + make_interval(mins => v_dur + coalesce(v_margen, 0))
       and v.hora_fin + make_interval(mins => coalesce(v_margen, 0)) > v_inicio) then
    return jsonb_build_object('ok', false, 'motivo', 'ocupada');
  end if;

  -- Solicitud de Presupuestos de la web (por su número, de las últimas 24 h y sin visita).
  if nullif(p_datos->>'presupuesto_numero', '') is not null then
    select p.id into v_presupuesto from public.presupuestos p
     where p.numero = p_datos->>'presupuesto_numero' and p.origen = 'web' and p.creado_en > now() - interval '1 day'
       and not exists (select 1 from public.visitas_tecnicas x where x.presupuesto_web_id = p.id)
     limit 1;
  elsif nullif(p_datos->>'presupuesto_web_id', '') is not null then
    v_presupuesto := (p_datos->>'presupuesto_web_id')::uuid;
  end if;

  insert into public.visitas_tecnicas (fecha, hora_inicio, duracion_min, tipo_clave, tipo_nombre, cliente_nombre,
    cliente_telefono, cliente_email, direccion, poblacion, direccion_mapa, lat, lng, notas, notas_internas, origen,
    presupuesto_web_id, cliente_id, proyecto_id, google_estado, creado_por)
  values (v_fecha, v_inicio, v_dur, p_datos->>'tipo_clave', p_datos->>'tipo_nombre', btrim(p_datos->>'cliente_nombre'),
    btrim(p_datos->>'cliente_telefono'), nullif(btrim(coalesce(p_datos->>'cliente_email', '')), ''),
    btrim(p_datos->>'direccion'), btrim(p_datos->>'poblacion'), nullif(p_datos->>'direccion_mapa', ''),
    nullif(p_datos->>'lat', '')::numeric, nullif(p_datos->>'lng', '')::numeric,
    nullif(btrim(coalesce(p_datos->>'notas', '')), ''), nullif(btrim(coalesce(p_datos->>'notas_internas', '')), ''),
    v_origen, v_presupuesto, nullif(p_datos->>'cliente_id', '')::uuid, nullif(p_datos->>'proyecto_id', '')::uuid,
    case when exists (select 1 from public.visitas_google g where g.id = 1 and g.conectado) then 'pendiente' else 'sin_conexion' end,
    p_usuario)
  returning id, referencia into v_id, v_ref;

  insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_id, referencia_tipo, origen, datos)
  values ('visita_nueva',
          case when v_origen = 'web' then 'Nueva visita técnica reservada en la web' else 'Visita técnica apuntada' end,
          left(v_ref || ' · ' || to_char(v_fecha, 'DD/MM') || ' ' || to_char(v_inicio, 'HH24:MI') || ' · '
               || btrim(p_datos->>'cliente_nombre') || ' · ' || btrim(p_datos->>'poblacion'), 500),
          v_id, 'visita', case when v_origen = 'web' then 'visitas-web' else 'visitas-panel' end,
          jsonb_build_object('referencia', v_ref, 'fecha', v_fecha, 'hora', to_char(v_inicio, 'HH24:MI'),
                             'enlace', '/visitas?id=' || v_id::text));

  return jsonb_build_object('ok', true, 'id', v_id, 'referencia', v_ref);
end;
$$;

-- Aplica de una vez las propuestas aceptadas que ya se pueden aplicar (la Edge Function ha comprobado los viajes).
-- Cada visita pasa a su hora nueva y guarda la reservada. Devuelve cuántas se han aplicado.
create or replace function public.visitas_aplicar_propuestas(p_ids uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer := 0;
  p record;
begin
  for p in select pr.* from public.visitas_propuestas pr
            where pr.id = any(p_ids) and pr.estado = 'aceptada' and not pr.aplicada and not pr.sin_aplicar
            for update loop
    update public.visitas_tecnicas
       set hora_reservada = coalesce(hora_reservada, hora_inicio), hora_inicio = p.hora_propuesta
     where id = p.visita_id and estado = 'reservada' and hora_inicio = p.hora_actual;
    if found then
      update public.visitas_propuestas set aplicada = true where id = p.id;
      v_n := v_n + 1;
    else
      update public.visitas_propuestas set estado = 'anulada' where id = p.id;
    end if;
  end loop;
  return v_n;
end;
$$;

-- Respuesta del cliente desde su enlace. Devuelve el estado de la propuesta (y no hace nada si ya no está pendiente).
create or replace function public.visitas_responder_propuesta(p_id uuid, p_acepta boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v public.visitas_propuestas;
  vi public.visitas_tecnicas;
begin
  select * into v from public.visitas_propuestas where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'no_existe'); end if;
  select * into vi from public.visitas_tecnicas where id = v.visita_id;
  if v.estado = 'pendiente' and (vi.estado <> 'reservada' or vi.hora_inicio <> v.hora_actual) then
    update public.visitas_propuestas set estado = 'anulada' where id = p_id returning * into v;
  elsif v.estado = 'pendiente' and v.caduca_en <= now() then
    update public.visitas_propuestas set estado = 'caducada' where id = p_id returning * into v;
  elsif v.estado = 'pendiente' then
    update public.visitas_propuestas
       set estado = case when p_acepta then 'aceptada' else 'rechazada' end, respondida_en = now()
     where id = p_id returning * into v;
    insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_id, referencia_tipo, origen, datos)
    values ('visita_respuesta',
            case when p_acepta then 'Un cliente acepta el cambio de hora' else 'Un cliente mantiene su hora' end,
            left(vi.referencia || ' · ' || vi.cliente_nombre || ' · ' || to_char(vi.fecha, 'DD/MM') || ' '
                 || to_char(v.hora_actual, 'HH24:MI') || case when p_acepta then ' → ' || to_char(v.hora_propuesta, 'HH24:MI') else '' end, 500),
            vi.id, 'visita', 'visitas-web',
            jsonb_build_object('referencia', vi.referencia, 'acepta', p_acepta, 'enlace', '/visitas?id=' || vi.id::text));
  end if;
  return jsonb_build_object('ok', true, 'estado', v.estado, 'aplicada', v.aplicada, 'visita_id', v.visita_id, 'fecha', vi.fecha);
end;
$$;

-- Caduca las propuestas sin respuesta y cierra las aceptadas que ya no se podrán aplicar (en su optimización no
-- queda nada pendiente). Devuelve {caducadas, sin_aplicar}.
create or replace function public.visitas_cerrar_propuestas()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_cad integer;
  v_sin integer;
begin
  update public.visitas_propuestas set estado = 'caducada' where estado = 'pendiente' and caduca_en <= now();
  get diagnostics v_cad = row_count;
  -- Propuestas de visitas que ya no están como se propuso (cambiadas a mano o canceladas).
  update public.visitas_propuestas pr set estado = 'anulada'
    from public.visitas_tecnicas v
   where pr.visita_id = v.id and pr.estado = 'pendiente' and (v.estado <> 'reservada' or v.hora_inicio <> pr.hora_actual);
  update public.visitas_propuestas pr set sin_aplicar = true
   where pr.estado = 'aceptada' and not pr.aplicada and not pr.sin_aplicar
     and not exists (select 1 from public.visitas_propuestas o where o.optimizacion_id = pr.optimizacion_id and o.estado = 'pendiente');
  get diagnostics v_sin = row_count;
  if v_sin > 0 then
    insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_tipo, origen, datos)
    values ('visita_respuesta', 'Cambios de hora aceptados que no se han podido aplicar',
            v_sin || ' cliente(s) aceptaron una hora nueva, pero otra visita del día no se movió. Mantienen su hora: avísales.',
            'visita', 'visitas-programador', jsonb_build_object('enlace', '/visitas?pestana=propuestas'));
  end if;
  return jsonb_build_object('caducadas', v_cad, 'sin_aplicar', v_sin);
end;
$$;

-- Purga: estados OAuth viejos, direcciones de hace más de 180 días y el límite por IP.
create or replace function public.visitas_purgar()
returns void language sql security definer set search_path = ''
as $$
  delete from public.visitas_oauth_estados where creado_en < now() - interval '1 day';
  delete from public.visitas_geocache where creado_en < now() - interval '180 days';
  delete from public.visitas_limite where creado_en < now() - interval '1 day';
$$;

-- ─── 7. Permisos ────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['visitas_config', 'visitas_tecnicas', 'visitas_propuestas', 'visitas_optimizaciones',
                           'visitas_google', 'visitas_google_tokens', 'visitas_oauth_estados', 'visitas_geocache',
                           'visitas_limite'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  foreach t in array array['visitas_config', 'visitas_tecnicas', 'visitas_propuestas', 'visitas_optimizaciones', 'visitas_google'] loop
    execute format('drop policy if exists "acceso_panel_no_bloqueado" on public.%I', t);
    execute format('create policy "acceso_panel_no_bloqueado" on public.%I as restrictive for all to authenticated
                      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()))', t);
    execute format('drop policy if exists %I on public.%I', t || '_lectura', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_read_section(''visitas'')))',
                   t || '_lectura', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end;
$$;
grant usage on sequence public.visitas_referencia_seq to service_role;

drop policy if exists visitas_config_editar on public.visitas_config;
create policy visitas_config_editar on public.visitas_config for update to authenticated
  using ((select public.can_edit_section('visitas'))) with check ((select public.can_edit_section('visitas')));
grant update (activo, franjas, tipos, antelacion_min_dias, antelacion_max_dias, paso_minutos, margen_minutos,
              fechas_bloqueadas, origen_direccion, origen_lat, origen_lng, optimizar_activo, dias_optimizacion,
              ahorro_minimo, horas_respuesta, envio_automatico, whatsapp_plantilla, whatsapp_idioma, web_url,
              google_calendario_id)
  on public.visitas_config to authenticated;

-- Notas internas y enlaces con Proyectos sí se pueden cambiar desde el panel (no salen en el calendario).
drop policy if exists visitas_tecnicas_editar on public.visitas_tecnicas;
create policy visitas_tecnicas_editar on public.visitas_tecnicas for update to authenticated
  using ((select public.can_edit_section('visitas'))) with check ((select public.can_edit_section('visitas')));
grant update (notas_internas, cliente_id, proyecto_id, presupuesto_web_id) on public.visitas_tecnicas to authenticated;

revoke all on function public.visitas_franjas_validas(jsonb) from public, anon;
revoke all on function public.visitas_tipos_validos(jsonb) from public, anon;
grant execute on function public.visitas_franjas_validas(jsonb) to authenticated, service_role;
grant execute on function public.visitas_tipos_validos(jsonb) to authenticated, service_role;
revoke all on function public.visitas_config_al_editar() from public, anon, authenticated;
revoke all on function public.visitas_al_actualizar() from public, anon, authenticated;
revoke all on function public.visitas_pasar_limite(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.visitas_crear(jsonb, uuid) from public, anon, authenticated;
revoke all on function public.visitas_aplicar_propuestas(uuid[]) from public, anon, authenticated;
revoke all on function public.visitas_responder_propuesta(uuid, boolean) from public, anon, authenticated;
revoke all on function public.visitas_cerrar_propuestas() from public, anon, authenticated;
revoke all on function public.visitas_purgar() from public, anon, authenticated;
grant execute on function public.visitas_pasar_limite(text, text, integer, integer) to service_role;
grant execute on function public.visitas_crear(jsonb, uuid) to service_role;
grant execute on function public.visitas_aplicar_propuestas(uuid[]) to service_role;
grant execute on function public.visitas_responder_propuesta(uuid, boolean) to service_role;
grant execute on function public.visitas_cerrar_propuestas() to service_role;
grant execute on function public.visitas_purgar() to service_role;

-- Datos derivados o secretos: fuera de la auditoría. Los ajustes y las visitas sí se auditan (event trigger).
drop trigger if exists trg_auditoria on public.visitas_google_tokens;
drop trigger if exists trg_auditoria on public.visitas_oauth_estados;
drop trigger if exists trg_auditoria on public.visitas_geocache;
drop trigger if exists trg_auditoria on public.visitas_limite;
drop trigger if exists trg_auditoria on public.visitas_optimizaciones;

-- ─── 8. Avisos de la campana: los de visitas los ve quien ve Visitas técnicas ─
-- Misma función que RRSS (20261125100000), con una rama más: visita_* → sección «visitas».
create or replace function public.seccion_aviso(p_tipo text)
returns text language sql immutable set search_path = public
as $$
  select case
    when p_tipo like 'peticion\_%' then 'solo_super_admin'
    when p_tipo like 'facturas\_%' or p_tipo = 'subida_precio' then 'facturas'
    when p_tipo like 'presupuesto\_%' then 'presupuestos'
    when p_tipo like 'rrss\_%' then 'rrss'
    when p_tipo like 'visita\_%' then 'visitas'
    else 'dashboard'
  end
$$;
drop policy if exists notificaciones_visitas_solo_seccion on public.notificaciones_dashboard;
create policy notificaciones_visitas_solo_seccion on public.notificaciones_dashboard
  as restrictive for select to authenticated
  using (tipo not like 'visita\_%' or (select public.can_read_section('visitas')));

-- Telegram: las reservas nuevas y las respuestas de los clientes, al momento (se puede quitar en Servicios).
do $$
begin
  if to_regclass('public.avisos_telegram_config') is not null then
    update public.avisos_telegram_config
       set tipos_al_momento = (select array_agg(distinct t) from unnest(tipos_al_momento || array['visita_nueva', 'visita_respuesta']) t);
  end if;
end;
$$;

-- ─── 9. IA: la función aparece en Costes con su gasto ───────────────────────
do $$
begin
  if to_regclass('public.ia_funciones') is not null then
    execute $q$
      insert into public.ia_funciones (funcion, descripcion, instrumentada, unidad, orden, activo, que_hace, accion) values
        ('visitas-ia', 'Visitas técnicas · mensaje al cliente con el cambio de hora que propone el optimizador de rutas.',
         true, 'mensaje', 985, true, 'Redacta el WhatsApp que explica al cliente el cambio de hora propuesto.',
         'Redactar un aviso de cambio de hora')
      on conflict (funcion) do update set activo = true
    $q$;
  end if;
end;
$$;

-- ─── 10. Tarea programada ───────────────────────────────────────────────────
-- Llama a visitas-programador (cada hora a los 7 minutos): sincroniza con Google lo pendiente, caduca propuestas y,
-- a partir de las 9:00 de España, optimiza las franjas del día que toque (una vez cada una).
create or replace function public.visitas_disparar()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secreto text;
begin
  if to_regclass('vault.decrypted_secrets') is null or not exists (select 1 from pg_namespace where nspname = 'net') then
    return 'sin_vault';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''project_url'' limit 1' into v_url;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''ocr_trabajos_secret'' limit 1' into v_secreto;
  if coalesce(v_url, '') = '' or coalesce(v_secreto, '') = '' then
    return 'sin_vault';
  end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 150000)'
    using rtrim(v_url, '/') || '/functions/v1/visitas-programador',
          jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
          jsonb_build_object('accion', 'programador');
  return 'llamada';
end;
$$;
revoke all on function public.visitas_disparar() from public, anon, authenticated;
grant execute on function public.visitas_disparar() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobname) from cron.job j where j.jobname in ('visitas-programador', 'visitas-mantenimiento');
    perform cron.schedule('visitas-programador', '7 * * * *', $cron$ select public.visitas_disparar(); $cron$);
    perform cron.schedule('visitas-mantenimiento', '45 3 * * *', $cron$ select public.visitas_purgar(); $cron$);
  else
    raise notice 'Sin pg_cron: las tareas visitas-programador y visitas-mantenimiento NO se han instalado.';
  end if;
end;
$$;
