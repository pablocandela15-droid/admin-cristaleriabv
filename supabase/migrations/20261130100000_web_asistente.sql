-- ============================================================================
--  Web › Asistente: el chat de la web con IA, configurable desde el panel
-- ----------------------------------------------------------------------------
--  El asistente de la web (cristaleriabv) responde con un modelo «mini» de
--  OpenAI a través de la Edge Function `web-chat`. Si está apagado, se pasa de
--  un límite o falla, la web responde como siempre: en local, con las
--  preguntas frecuentes de Web › Contenido.
--
--  Tablas:
--   · web_asistente (una fila, id = 1): encendido, modelo, instrucciones y
--     tono, y los límites (mensajes al día, por visitante y hora, y gasto
--     máximo al mes en dólares, lo que factura OpenAI).
--   · web_asistente_peticiones: una fila por pregunta que llega a la función
--     (huella de IP con HMAC, nunca la IP ni el texto) para los límites y las
--     cifras de la pestaña. Se borran solas a los 90 días.
--
--  Permisos: la pestaña Web › Asistente va con la sección «web_contenido»
--  («Ver» consulta; «Editar» cambia). La web NO lee estas tablas: solo la
--  función, con el service role (web_asistente_reservar / _marcar).
--  El gasto sale de ia_uso (función «web-chat»), como el resto de la IA.
--
--  Vuelta atrás: supabase/rollbacks/20261130100000_web_asistente_ROLLBACK.sql.
-- ============================================================================

-- ─── 1. Ajustes (una fila) ──────────────────────────────────────────────────
create table if not exists public.web_asistente (
  id                    smallint primary key default 1 check (id = 1),
  activo                boolean not null default false,
  modelo                text not null default 'gpt-5.4-mini'
                        check (modelo ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$'),
  -- Tono e instrucciones del negocio. Se le pasan a la IA debajo de sus reglas fijas (no las sustituyen).
  instrucciones         text not null default
    'Habla de tú, con tono cercano y profesional, como alguien del taller. Respuestas cortas (2 a 5 frases) y sin '
    'tecnicismos innecesarios. Si el cliente duda entre opciones, explícale la diferencia en una frase y recomiéndale '
    'que pida la visita técnica.' || E'\n\n' ||
    'Visita técnica: la visita (asesoramiento y toma de medidas) es gratuita en Crevillente (incluidas El Realengo y '
    'San Felipe Neri). Fuera de Crevillente se cobra el desplazamiento: 10 € por cada 10 km (o fracción) por carretera '
    'desde el taller. Ejemplos: Elche ≈ 20 €, Santa Pola ≈ 30 €, Alicante ≈ 40 €.'
                        check (char_length(instrucciones) <= 4000),
  max_mensajes_dia      integer not null default 200 check (max_mensajes_dia between 1 and 5000),
  max_mensajes_ip_hora  integer not null default 20 check (max_mensajes_ip_hora between 1 and 200),
  gasto_max_mes_usd     numeric(8,2) not null default 5 check (gasto_max_mes_usd between 0.5 and 1000),
  actualizado_en        timestamptz not null default now(),
  actualizado_por       uuid
);
comment on table public.web_asistente is
  'Asistente de la web con IA (una fila, id = 1), editable en Web › Asistente con «Editar» en web_contenido: encendido, '
  'modelo de OpenAI, instrucciones y tono, y límites (mensajes al día, por visitante y hora y gasto al mes en USD). '
  'Lo lee solo la Edge Function web-chat (service role) a través de web_asistente_reservar().';
insert into public.web_asistente (id) values (1) on conflict (id) do nothing;

create or replace function public.web_asistente_al_editar()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.id := 1;
  new.actualizado_en := now();
  new.actualizado_por := coalesce(auth.uid(), old.actualizado_por);
  return new;
end;
$$;
drop trigger if exists web_asistente_al_editar on public.web_asistente;
create trigger web_asistente_al_editar before update on public.web_asistente
  for each row execute function public.web_asistente_al_editar();

-- ─── 2. Peticiones (límites y cifras) ───────────────────────────────────────
create table if not exists public.web_asistente_peticiones (
  id         bigint generated always as identity primary key,
  ip_hash    text not null check (char_length(ip_hash) between 16 and 128),
  -- ia = respondió la IA · error = la IA falló (la web respondió en local) · prueba = «Probar» del panel ·
  -- limite_ip / limite_dia / limite_gasto = se pasó de un límite (la web respondió en local).
  resultado  text not null check (resultado in ('ia', 'error', 'prueba', 'limite_ip', 'limite_dia', 'limite_gasto')),
  creado_en  timestamptz not null default now()
);
comment on table public.web_asistente_peticiones is
  'Preguntas que llegan a la Edge Function web-chat: huella de IP (HMAC con sal, nunca la IP), resultado y hora. Sin '
  'el texto de la conversación. Para los límites del asistente y las cifras de Web › Asistente. Se borran a los 90 días.';
create index if not exists web_asistente_peticiones_ip_idx on public.web_asistente_peticiones (ip_hash, creado_en desc);
create index if not exists web_asistente_peticiones_fecha_idx on public.web_asistente_peticiones (creado_en desc);

-- ─── 3. Funciones ───────────────────────────────────────────────────────────
-- Inicio del día y del mes en hora de España (los límites se reinician a medianoche de aquí).
create or replace function public.web_asistente_inicio(p_unidad text)
returns timestamptz language sql stable set search_path = ''
as $$
  select date_trunc(p_unidad, now() at time zone 'Europe/Madrid') at time zone 'Europe/Madrid';
$$;

-- Gasto del mes del asistente (USD, lo que registra ia_uso). Sin ia_uso, 0.
create or replace function public.web_asistente_gasto_mes()
returns numeric language plpgsql stable security definer set search_path = ''
as $$
declare
  v numeric := 0;
begin
  if to_regclass('public.ia_uso') is not null then
    execute 'select coalesce(sum(coste_usd), 0) from public.ia_uso where funcion = $1 and created_at >= $2'
      into v using 'web-chat', public.web_asistente_inicio('month');
  end if;
  return coalesce(v, 0);
end;
$$;

-- La función web-chat pide paso para una pregunta de la web. Devuelve:
--   {ok:false, motivo:'apagado'}                         (no apunta nada)
--   {ok:false, motivo:'limite_ip'|'limite_dia'|'limite_gasto'}  (lo apunta)
--   {ok:true, id, modelo, instrucciones}                  (apunta 'ia'; si falla, web_asistente_marcar(id,'error'))
-- Con p_prueba (botón «Probar» del panel, ya autorizado por la función) no mira el encendido ni los límites.
create or replace function public.web_asistente_reservar(p_ip_hash text, p_prueba boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_cfg public.web_asistente;
  v_n   integer;
  v_id  bigint;
begin
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 128 then
    raise exception 'Huella de IP no válida' using errcode = '22023';
  end if;
  select * into v_cfg from public.web_asistente where id = 1;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'apagado');
  end if;

  if coalesce(p_prueba, false) then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'prueba') returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'modelo', v_cfg.modelo, 'instrucciones', v_cfg.instrucciones);
  end if;

  if not v_cfg.activo then
    return jsonb_build_object('ok', false, 'motivo', 'apagado');
  end if;

  -- Limpieza barata: lo de hace más de 90 días.
  delete from public.web_asistente_peticiones where creado_en < now() - interval '90 days';

  select count(*) into v_n from public.web_asistente_peticiones
   where ip_hash = p_ip_hash and resultado in ('ia', 'error') and creado_en > now() - interval '1 hour';
  if v_n >= v_cfg.max_mensajes_ip_hora then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_ip');
    return jsonb_build_object('ok', false, 'motivo', 'limite_ip');
  end if;

  select count(*) into v_n from public.web_asistente_peticiones
   where resultado in ('ia', 'error') and creado_en >= public.web_asistente_inicio('day');
  if v_n >= v_cfg.max_mensajes_dia then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_dia');
    return jsonb_build_object('ok', false, 'motivo', 'limite_dia');
  end if;

  if public.web_asistente_gasto_mes() >= v_cfg.gasto_max_mes_usd then
    insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'limite_gasto');
    return jsonb_build_object('ok', false, 'motivo', 'limite_gasto');
  end if;

  insert into public.web_asistente_peticiones (ip_hash, resultado) values (p_ip_hash, 'ia') returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'modelo', v_cfg.modelo, 'instrucciones', v_cfg.instrucciones);
end;
$$;

-- La IA falló en una pregunta reservada: se apunta como error (sigue contando para los límites).
create or replace function public.web_asistente_marcar(p_id bigint, p_resultado text)
returns void language sql security definer set search_path = ''
as $$
  update public.web_asistente_peticiones set resultado = p_resultado
   where id = p_id and p_resultado in ('ia', 'error') and resultado = 'ia';
$$;

-- Cifras para la pestaña Web › Asistente («Ver» en Contenido).
create or replace function public.web_asistente_resumen()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_dia timestamptz := public.web_asistente_inicio('day');
  v_mes timestamptz := public.web_asistente_inicio('month');
  v     jsonb;
begin
  if not coalesce(public.can_read_section('web_contenido'), false) then
    raise exception 'No tienes permiso para ver el asistente' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'hoy_ia',        count(*) filter (where creado_en >= v_dia and resultado = 'ia'),
    'hoy_error',     count(*) filter (where creado_en >= v_dia and resultado = 'error'),
    'hoy_limitadas', count(*) filter (where creado_en >= v_dia and resultado like 'limite%'),
    'mes_ia',        count(*) filter (where resultado = 'ia'),
    'mes_error',     count(*) filter (where resultado = 'error'),
    'mes_limitadas', count(*) filter (where resultado like 'limite%'),
    'mes_pruebas',   count(*) filter (where resultado = 'prueba'),
    'gasto_mes_usd', public.web_asistente_gasto_mes()
  ) into v
  from public.web_asistente_peticiones where creado_en >= least(v_dia, v_mes);
  return v;
end;
$$;

-- ─── 4. Permisos ────────────────────────────────────────────────────────────
alter table public.web_asistente enable row level security;
alter table public.web_asistente_peticiones enable row level security;
revoke all on table public.web_asistente from public, anon, authenticated;
revoke all on table public.web_asistente_peticiones from public, anon, authenticated;
grant all on table public.web_asistente to service_role;
grant all on table public.web_asistente_peticiones to service_role;

drop policy if exists "acceso_panel_no_bloqueado" on public.web_asistente;
create policy "acceso_panel_no_bloqueado" on public.web_asistente as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists web_asistente_lectura on public.web_asistente;
create policy web_asistente_lectura on public.web_asistente for select to authenticated
  using ((select public.can_read_section('web_contenido')));
drop policy if exists web_asistente_editar on public.web_asistente;
create policy web_asistente_editar on public.web_asistente for update to authenticated
  using ((select public.can_edit_section('web_contenido'))) with check ((select public.can_edit_section('web_contenido')));
grant select on table public.web_asistente to authenticated;
grant update (activo, modelo, instrucciones, max_mensajes_dia, max_mensajes_ip_hora, gasto_max_mes_usd)
  on public.web_asistente to authenticated;

revoke all on function public.web_asistente_al_editar() from public, anon, authenticated;
revoke all on function public.web_asistente_inicio(text) from public, anon, authenticated;
revoke all on function public.web_asistente_gasto_mes() from public, anon, authenticated;
revoke all on function public.web_asistente_reservar(text, boolean) from public, anon, authenticated;
revoke all on function public.web_asistente_marcar(bigint, text) from public, anon, authenticated;
revoke all on function public.web_asistente_resumen() from public, anon;
grant execute on function public.web_asistente_reservar(text, boolean) to service_role;
grant execute on function public.web_asistente_marcar(bigint, text) to service_role;
grant execute on function public.web_asistente_resumen() to authenticated, service_role;

-- Datos derivados (cada pregunta): sin trigger de auditoría. Los ajustes sí se auditan (event trigger).
drop trigger if exists trg_auditoria on public.web_asistente_peticiones;

-- ─── 5. IA: la función aparece en Costes con su gasto ───────────────────────
do $$
begin
  if to_regclass('public.ia_funciones') is not null then
    execute $q$
      insert into public.ia_funciones (funcion, descripcion, instrumentada, unidad, orden, activo, que_hace, accion) values
        ('web-chat', 'Web · asistente virtual de la web con IA (modelo, instrucciones y límites en Web › Asistente).',
         true, 'respuesta', 980, true, 'Responde a las preguntas de los visitantes en el chat de la web.',
         'Responder una pregunta del chat de la web')
      on conflict (funcion) do update set activo = true
    $q$;
  end if;
end;
$$;
