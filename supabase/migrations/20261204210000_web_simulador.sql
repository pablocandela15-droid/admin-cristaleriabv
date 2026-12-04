-- ============================================================================
--  Web › Simulador: «Así quedará tu baño»
-- ----------------------------------------------------------------------------
--  El cliente sube en la web una foto de su baño, elige una mampara del
--  catálogo (las fotos de chat_fotos_conocimiento, las mismas del chat) con su
--  acabado y su vidrio, y la Edge Function `web-simulador` le devuelve su foto
--  con esa mampara puesta, hecha con un modelo de edición de imagen de OpenAI.
--
--  Tablas:
--   · web_simulador (una fila, id = 1): encendido, modelo de imagen, calidad,
--     catálogos que se ofrecen y límites (imágenes al día, por visitante y día,
--     y gasto máximo al mes en dólares).
--   · web_simulador_peticiones: una fila por imagen pedida (huella de IP con
--     HMAC, nunca la IP ni la foto) para los límites y las cifras. 90 días.
--
--  La foto del cliente NO se guarda en ningún sitio: va a OpenAI y la imagen
--  resultante vuelve al navegador del cliente.
--
--  Permisos: la pestaña Web › Simulador va con «web_contenido» («Ver»
--  consulta; «Editar» cambia y prueba). La web no lee estas tablas: solo la
--  función, con el service role (web_simulador_reservar / _marcar).
--  El gasto sale de ia_uso (función «web-simulador»).
--
--  Vuelta atrás: supabase/rollbacks/20261204210000_web_simulador_ROLLBACK.sql.
-- ============================================================================

-- ─── 1. Ajustes (una fila) ──────────────────────────────────────────────────
create table if not exists public.web_simulador (
  id                 smallint primary key default 1 check (id = 1),
  activo             boolean not null default false,
  modelo             text not null default 'gpt-image-2.6-sunburst'
                     check (modelo ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$'),
  -- Calidad del render. Más calidad = más detalle, pero más lento y más caro (el coste real sale en las cifras).
  calidad            text not null default 'high' check (calidad in ('medium', 'high', 'xhigh', 'max')),
  -- Catálogos (catalogo_id de chat_fotos_conocimiento) que se ofrecen. Vacío = todos los que tienen fotos.
  catalogos          text[] not null default '{}' check (cardinality(catalogos) <= 50),
  max_imagenes_dia   integer not null default 40 check (max_imagenes_dia between 1 and 2000),
  max_imagenes_ip_dia integer not null default 4 check (max_imagenes_ip_dia between 1 and 50),
  gasto_max_mes_usd  numeric(8,2) not null default 20 check (gasto_max_mes_usd between 1 and 2000),
  actualizado_en     timestamptz not null default now(),
  actualizado_por    uuid
);
comment on table public.web_simulador is
  'Simulador «Así quedará tu baño» de la web (una fila, id = 1), editable en Web › Simulador con «Editar» en '
  'web_contenido: encendido, modelo de imagen de OpenAI, calidad, catálogos que se ofrecen y límites (imágenes al día, '
  'por visitante y día y gasto al mes en USD). Lo lee solo la Edge Function web-simulador a través de web_simulador_reservar().';
insert into public.web_simulador (id) values (1) on conflict (id) do nothing;

create or replace function public.web_simulador_al_editar()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), old.actualizado_por);
  return new;
end;
$$;
drop trigger if exists web_simulador_al_editar on public.web_simulador;
create trigger web_simulador_al_editar before update on public.web_simulador
  for each row execute function public.web_simulador_al_editar();

-- ─── 2. Peticiones (límites y cifras) ───────────────────────────────────────
create table if not exists public.web_simulador_peticiones (
  id         bigint generated always as identity primary key,
  ip_hash    text not null check (char_length(ip_hash) between 16 and 128),
  -- ok = imagen hecha · error = falló (no se cobra al cliente, sí cuenta) · rechazada = la foto no era de un baño ·
  -- prueba = «Probar» del panel · limite_ip / limite_dia / limite_gasto = se pasó de un límite.
  resultado  text not null check (resultado in ('ok', 'error', 'rechazada', 'prueba', 'limite_ip', 'limite_dia', 'limite_gasto')),
  creado_en  timestamptz not null default now()
);
comment on table public.web_simulador_peticiones is
  'Imágenes que se piden al simulador de la web: huella de IP (HMAC con sal, nunca la IP), resultado y hora. Sin la '
  'foto. Para los límites y las cifras de Web › Simulador. Se borran a los 90 días.';
create index if not exists web_simulador_peticiones_ip_idx on public.web_simulador_peticiones (ip_hash, creado_en desc);
create index if not exists web_simulador_peticiones_fecha_idx on public.web_simulador_peticiones (creado_en desc);

-- ─── 3. Funciones ───────────────────────────────────────────────────────────
create or replace function public.web_simulador_inicio(p_unidad text)
returns timestamptz language sql stable set search_path = ''
as $$
  select date_trunc(p_unidad, now() at time zone 'Europe/Madrid') at time zone 'Europe/Madrid';
$$;

-- Gasto del mes del simulador (USD de ia_uso, función web-simulador). Sin ia_uso, 0.
create or replace function public.web_simulador_gasto_mes()
returns numeric language plpgsql stable security definer set search_path = ''
as $$
declare
  v numeric := 0;
begin
  if to_regclass('public.ia_uso') is not null then
    execute 'select coalesce(sum(coste_usd), 0) from public.ia_uso where funcion = $1 and created_at >= $2'
      into v using 'web-simulador', public.web_simulador_inicio('month');
  end if;
  return coalesce(v, 0);
end;
$$;

-- Lo que la web necesita saber sin gastar nada: si está encendido y qué catálogos ofrece.
create or replace function public.web_simulador_estado()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('activo', s.activo, 'catalogos', to_jsonb(s.catalogos)) from public.web_simulador s where s.id = 1),
    jsonb_build_object('activo', false, 'catalogos', '[]'::jsonb));
$$;

-- La función web-simulador pide paso para una imagen. Devuelve:
--   {ok:false, motivo:'apagado'}                                  (no apunta nada)
--   {ok:false, motivo:'limite_ip'|'limite_dia'|'limite_gasto'}     (lo apunta)
--   {ok:true, id, modelo, calidad}   (apunta 'ok'; si falla, web_simulador_marcar(id, 'error' | 'rechazada'))
-- Con p_prueba («Probar» del panel, ya autorizado por la función) no mira el encendido ni los límites.
create or replace function public.web_simulador_reservar(p_ip_hash text, p_prueba boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_cfg public.web_simulador;
  v_n   integer;
  v_id  bigint;
begin
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 128 then
    raise exception 'Huella de IP no válida' using errcode = '22023';
  end if;
  select * into v_cfg from public.web_simulador where id = 1;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'apagado');
  end if;

  if coalesce(p_prueba, false) then
    insert into public.web_simulador_peticiones (ip_hash, resultado) values (p_ip_hash, 'prueba') returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'modelo', v_cfg.modelo, 'calidad', v_cfg.calidad);
  end if;

  if not v_cfg.activo then
    return jsonb_build_object('ok', false, 'motivo', 'apagado');
  end if;

  delete from public.web_simulador_peticiones where creado_en < now() - interval '90 days';

  -- Por visitante: en el día de hoy (hora de España). Las rechazadas cuentan menos (no gastan imagen), pero cuentan.
  select count(*) into v_n from public.web_simulador_peticiones
   where ip_hash = p_ip_hash and resultado in ('ok', 'error') and creado_en >= public.web_simulador_inicio('day');
  if v_n >= v_cfg.max_imagenes_ip_dia then
    insert into public.web_simulador_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_ip');
    return jsonb_build_object('ok', false, 'motivo', 'limite_ip');
  end if;
  select count(*) into v_n from public.web_simulador_peticiones
   where ip_hash = p_ip_hash and resultado = 'rechazada' and creado_en >= public.web_simulador_inicio('day');
  if v_n >= greatest(v_cfg.max_imagenes_ip_dia * 2, 6) then
    insert into public.web_simulador_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_ip');
    return jsonb_build_object('ok', false, 'motivo', 'limite_ip');
  end if;

  select count(*) into v_n from public.web_simulador_peticiones
   where resultado in ('ok', 'error') and creado_en >= public.web_simulador_inicio('day');
  if v_n >= v_cfg.max_imagenes_dia then
    insert into public.web_simulador_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_dia');
    return jsonb_build_object('ok', false, 'motivo', 'limite_dia');
  end if;

  if public.web_simulador_gasto_mes() >= v_cfg.gasto_max_mes_usd then
    insert into public.web_simulador_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_gasto');
    return jsonb_build_object('ok', false, 'motivo', 'limite_gasto');
  end if;

  insert into public.web_simulador_peticiones (ip_hash, resultado) values (p_ip_hash, 'ok') returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'modelo', v_cfg.modelo, 'calidad', v_cfg.calidad);
end;
$$;

-- La imagen reservada falló o la foto no valía: se apunta (sigue contando para los límites).
create or replace function public.web_simulador_marcar(p_id bigint, p_resultado text)
returns void language sql security definer set search_path = ''
as $$
  update public.web_simulador_peticiones set resultado = p_resultado
   where id = p_id and p_resultado in ('error', 'rechazada') and resultado in ('ok', 'prueba');
$$;

-- Cifras para la pestaña Web › Simulador («Ver» en Contenido).
create or replace function public.web_simulador_resumen()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_dia timestamptz := public.web_simulador_inicio('day');
  v_mes timestamptz := public.web_simulador_inicio('month');
  v     jsonb;
begin
  if not coalesce(public.can_read_section('web_contenido'), false) then
    raise exception 'No tienes permiso para ver el simulador' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'hoy_ok',         count(*) filter (where creado_en >= v_dia and resultado = 'ok'),
    'hoy_error',      count(*) filter (where creado_en >= v_dia and resultado = 'error'),
    'hoy_rechazadas', count(*) filter (where creado_en >= v_dia and resultado = 'rechazada'),
    'hoy_limitadas',  count(*) filter (where creado_en >= v_dia and resultado like 'limite%'),
    'mes_ok',         count(*) filter (where creado_en >= v_mes and resultado = 'ok'),
    'mes_error',      count(*) filter (where creado_en >= v_mes and resultado = 'error'),
    'mes_rechazadas', count(*) filter (where creado_en >= v_mes and resultado = 'rechazada'),
    'mes_limitadas',  count(*) filter (where creado_en >= v_mes and resultado like 'limite%'),
    'mes_pruebas',    count(*) filter (where creado_en >= v_mes and resultado = 'prueba'),
    'gasto_mes_usd',  public.web_simulador_gasto_mes()
  ) into v
  from public.web_simulador_peticiones where creado_en >= least(v_dia, v_mes);
  return v;
end;
$$;

-- ─── 4. Permisos ────────────────────────────────────────────────────────────
alter table public.web_simulador enable row level security;
alter table public.web_simulador_peticiones enable row level security;
revoke all on table public.web_simulador from public, anon, authenticated;
revoke all on table public.web_simulador_peticiones from public, anon, authenticated;
grant all on table public.web_simulador to service_role;
grant all on table public.web_simulador_peticiones to service_role;

drop policy if exists "acceso_panel_no_bloqueado" on public.web_simulador;
create policy "acceso_panel_no_bloqueado" on public.web_simulador as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists web_simulador_lectura on public.web_simulador;
create policy web_simulador_lectura on public.web_simulador for select to authenticated
  using ((select public.can_read_section('web_contenido')));
drop policy if exists web_simulador_editar on public.web_simulador;
create policy web_simulador_editar on public.web_simulador for update to authenticated
  using ((select public.can_edit_section('web_contenido'))) with check ((select public.can_edit_section('web_contenido')));
grant select on table public.web_simulador to authenticated;
grant update (activo, modelo, calidad, catalogos, max_imagenes_dia, max_imagenes_ip_dia, gasto_max_mes_usd)
  on public.web_simulador to authenticated;

revoke all on function public.web_simulador_al_editar() from public, anon, authenticated;
revoke all on function public.web_simulador_inicio(text) from public, anon, authenticated;
revoke all on function public.web_simulador_gasto_mes() from public, anon, authenticated;
revoke all on function public.web_simulador_estado() from public, anon, authenticated;
revoke all on function public.web_simulador_reservar(text, boolean) from public, anon, authenticated;
revoke all on function public.web_simulador_marcar(bigint, text) from public, anon, authenticated;
revoke all on function public.web_simulador_resumen() from public, anon;
grant execute on function public.web_simulador_estado() to service_role;
grant execute on function public.web_simulador_reservar(text, boolean) to service_role;
grant execute on function public.web_simulador_marcar(bigint, text) to service_role;
grant execute on function public.web_simulador_resumen() to authenticated, service_role;

-- Datos derivados (cada imagen): sin trigger de auditoría. Los ajustes sí se auditan (event trigger).
drop trigger if exists trg_auditoria on public.web_simulador_peticiones;

-- ─── 5. IA: la función en Costes y la tarifa de los modelos de imagen ───────
do $$
begin
  if to_regclass('public.ia_funciones') is not null then
    execute $q$
      insert into public.ia_funciones (funcion, descripcion, instrumentada, unidad, orden, activo, que_hace, accion) values
        ('web-simulador', 'Web · simulador «Así quedará tu baño» (modelo, calidad y límites en Web › Simulador).',
         true, 'imagen', 985, true, 'Pone en la foto del baño del cliente la mampara que elige en la web.',
         'Hacer una imagen del simulador de la web')
      on conflict (funcion) do update set activo = true
    $q$;
  end if;
  -- Tarifas de imagen (USD por 1M de tokens): entrada de imagen 8, en caché 2, salida 30. La entrada de texto (5)
  -- se cobra aquí como imagen: es una parte mínima del prompt y así nunca se queda corto.
  if to_regclass('public.ia_precios') is not null then
    execute $q$
      insert into public.ia_precios (modelo, usd_por_m_input, usd_por_m_cached, usd_por_m_cache_write, usd_por_m_output, notas, fuente, verificado_en) values
        ('gpt-image-2.6-sunburst', 8, 2, null, 30, 'Modelo de imagen (edición). Entrada de texto 5 $/M, contada como imagen.', 'https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst (consultada 2026-12-04)', null),
        ('gpt-image-2.6-flare',    8, 2, null, 30, 'Modelo de imagen rápido. Entrada de texto 5 $/M, contada como imagen.', 'https://developers.openai.com/api/docs/pricing (consultada 2026-12-04)', null),
        ('gpt-image-2.5-sunburst', 8, 2, null, 30, 'Modelo de imagen. Entrada de texto 5 $/M, contada como imagen.', 'https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst (consultada 2026-12-04)', null),
        ('gpt-image-2',            8, 2, null, 30, 'Modelo de imagen. Entrada de texto 5 $/M, contada como imagen.', 'https://developers.openai.com/api/docs/pricing (consultada 2026-12-04)', null)
      on conflict (modelo) do nothing
    $q$;
  end if;
end;
$$;
