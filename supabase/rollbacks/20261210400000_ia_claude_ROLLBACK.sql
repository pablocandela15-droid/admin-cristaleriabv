-- ============================================================================
--  Vuelta atrás de 20261210400000_ia_claude.sql
-- ----------------------------------------------------------------------------
--  Deja la base como antes de preparar Claude. Antes de aplicarla, quita el
--  secreto ANTHROPIC_API_KEY (o pon IA_PROVEEDOR=openai) para que las Edge
--  Functions vuelvan a OpenAI.
--
--  Lo que se conserva a propósito:
--   · El gasto ya registrado en ia_uso (cada fila guarda su coste).
--   · Un modelo de Claude ELEGIDO a mano en ia_modelo_funcion o en
--     web_asistente con otro valor: no se toca (y sus tarifas y su fila en la
--     lista se quedan, para que no salga «sin precio» ni «no disponible»).
--   · La fila «chat-facturas» de ia_funciones (el chat sigue registrando su
--     gasto con ese nombre).
--  Se puede aplicar dos veces.
-- ============================================================================

-- ─── 5. Asistente de la web ─────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.web_asistente') is not null then
    alter table public.web_asistente alter column modelo set default 'gpt-5.4-mini';
    update public.web_asistente set modelo = 'gpt-5.4-mini' where modelo = 'claude-sonnet-5-5';
    comment on column public.web_asistente.modelo is null;
  end if;
end;
$$;

-- ─── 4. Textos informativos de cada función ─────────────────────────────────
do $$
begin
  if to_regclass('public.ia_modelo_funcion') is null then
    return;
  end if;
  perform set_config('ia_modelos.cambiado_por', 'vuelta atrás ia_claude', true);
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-5.6-luna (secreto OCR_MODELO; también trabajos de una página)' where funcion = 'procesar-factura' and modelo_codigo = 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-5.6-luna (secreto OCR_MODELO; también trabajos de una página)';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-5.6-luna (secreto OCR_MODELO_PIEZAS u OCR_MODELO; piezas)' where funcion = 'ocr-trabajo' and modelo_codigo = 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-5.6-luna (secreto OCR_MODELO_PIEZAS u OCR_MODELO; piezas)';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-5.6-luna (secreto CLASIFICAR_PRODUCTOS_MODELO)' where funcion = 'clasificar-productos' and modelo_codigo = 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-5.6-luna (secreto CLASIFICAR_PRODUCTOS_MODELO)';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-4.1-mini, en código' where funcion = 'procesar-logs-web' and modelo_codigo = 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-4.1-mini, en código' where funcion = 'resumen-logs-web' and modelo_codigo = 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-4.1-mini, en código (secreto PETICIONES_IA_MODELO)' where funcion = 'analizar-peticion' and modelo_codigo = 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código (secreto PETICIONES_IA_MODELO)';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-4.1-mini, en código (NEWSLETTER_IA_MODEL)' where funcion = 'newsletter-ia' and modelo_codigo = 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código (NEWSLETTER_IA_MODEL)';
  update public.ia_modelo_funcion set modelo_codigo = 'gpt-4.1-mini, en código (RRSS_IA_MODEL)' where funcion = 'rrss-ia' and modelo_codigo = 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código (RRSS_IA_MODEL)';
  -- Filas que añadió la migración, si nadie eligió un modelo en ellas.
  delete from public.ia_modelo_funcion
   where funcion in ('chat-facturas', 'visitas-ia', 'web-simulador') and modelo is null and modelo_respaldo is null;
end;
$$;

-- ─── 3. Textos de avisos y errores ──────────────────────────────────────────
create or replace function public.ia_modelos_registrar(p_modelos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahora      timestamptz := clock_timestamp();
  v_primera    boolean;
  v_nuevos     text[];
  v_retirados  text[];
  v_vuelven    text[];
  v_en_uso     text[];
  v_uso_ret    text[];
  v_uso_inex   text[];
  v_sin_precio text[];
  v_m          text;
  v_avisos     int := 0;
  v_quien      text;
begin
  if p_modelos is null or jsonb_typeof(p_modelos) <> 'array' then
    raise exception 'ia_modelos_registrar: se esperaba un array de modelos' using errcode = '22023';
  end if;
  -- Una lista vacía (fallo de la API) marcaría todo como retirado: se rechaza.
  if not exists (select 1 from jsonb_array_elements(p_modelos) e
                  where jsonb_typeof(e) = 'object' and coalesce(btrim(e ->> 'id'), '') <> '') then
    raise exception 'ia_modelos_registrar: la lista no trae ningún modelo; no se cambia nada' using errcode = '22023';
  end if;

  create temp table if not exists ia_modelos_entrada (id text primary key, owned_by text, creado timestamptz) on commit drop;
  truncate pg_temp.ia_modelos_entrada;
  insert into pg_temp.ia_modelos_entrada (id, owned_by, creado)
  select distinct on (btrim(e ->> 'id'))
         btrim(e ->> 'id'),
         left(nullif(e ->> 'owned_by', ''), 120),
         case when (e ->> 'created') ~ '^[0-9]{1,12}$' then to_timestamp((e ->> 'created')::bigint) end
    from jsonb_array_elements(p_modelos) e
   where jsonb_typeof(e) = 'object'
     and btrim(e ->> 'id') ~ '^[A-Za-z0-9][A-Za-z0-9._:\-]{0,119}$';

  v_primera := not exists (select 1 from public.ia_modelos_disponibles);

  v_nuevos := array(select e.id from pg_temp.ia_modelos_entrada e
                     where not exists (select 1 from public.ia_modelos_disponibles d where d.id = e.id)
                     order by e.id);
  v_vuelven := array(select d.id from public.ia_modelos_disponibles d join pg_temp.ia_modelos_entrada e on e.id = d.id
                      where d.retirado_en is not null order by d.id);
  v_retirados := array(select d.id from public.ia_modelos_disponibles d
                        where d.retirado_en is null
                          and not exists (select 1 from pg_temp.ia_modelos_entrada e where e.id = d.id)
                        order by d.id);

  insert into public.ia_modelos_disponibles as d (id, owned_by, creado_openai, primera_vez_visto, ultima_vez_visto, retirado_en, primera_carga)
  select e.id, e.owned_by, e.creado, v_ahora, v_ahora, null, v_primera from pg_temp.ia_modelos_entrada e
  on conflict (id) do update
    set owned_by = coalesce(excluded.owned_by, d.owned_by),
        creado_openai = coalesce(excluded.creado_openai, d.creado_openai),
        ultima_vez_visto = v_ahora,
        retirado_en = null;

  update public.ia_modelos_disponibles set retirado_en = v_ahora where id = any(v_retirados);

  -- En uso = elegido en ia_modelo_funcion (modelo o respaldo) o usado en ia_uso
  -- los últimos 30 días y que sea de OpenAI (está o estuvo en la lista).
  v_en_uso := array(
    select distinct u.m from (
      select f.modelo as m from public.ia_modelo_funcion f
      union select f.modelo_respaldo from public.ia_modelo_funcion f
      union select x.modelo from public.ia_uso x where x.created_at > now() - interval '30 days'
    ) u
    where u.m is not null and exists (select 1 from public.ia_modelos_disponibles d where d.id = u.m)
    order by u.m);
  v_uso_ret := array(select d.id from public.ia_modelos_disponibles d where d.id = any(v_en_uso) and d.retirado_en is not null order by d.id);
  v_uso_inex := array(
    select distinct u.m from (
      select f.modelo as m from public.ia_modelo_funcion f union select f.modelo_respaldo from public.ia_modelo_funcion f
    ) u
    where u.m is not null and not exists (select 1 from public.ia_modelos_disponibles d where d.id = u.m)
    order by u.m);
  v_sin_precio := array(select m from unnest(v_en_uso) m
                         where not (m = any(v_uso_ret))
                           and not exists (select 1 from public.ia_precios p where p.modelo = m)
                         order by m);

  -- Avisos (para super admin). No se repite uno igual que siga sin leer.
  if not v_primera and exists (select 1 from public.ia_modelos_disponibles d where d.id = any(v_nuevos) and d.de_interes) then
    insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_tipo, prioridad)
    select 'ia_modelo_nuevo',
           'OpenAI tiene ' || count(*) || case when count(*) = 1 then ' modelo nuevo' else ' modelos nuevos' end,
           left('Nuevos en la cuenta: ' || string_agg(d.id, ', ' order by d.id)
                || '. Revisa su precio y pruébalos en Super Admin › Servicios › Modelos.', 1000),
           'ia_modelos', 'normal'
      from public.ia_modelos_disponibles d where d.id = any(v_nuevos) and d.de_interes;
    v_avisos := v_avisos + 1;
  end if;

  foreach v_m in array v_uso_ret || v_uso_inex loop
    v_quien := (select string_agg(f.funcion, ', ' order by f.funcion) from public.ia_modelo_funcion f
                 where f.modelo = v_m or f.modelo_respaldo = v_m);
    if v_quien is null then
      v_quien := (select string_agg(distinct x.funcion, ', ') from public.ia_uso x
                   where x.modelo = v_m and x.created_at > now() - interval '30 days');
    end if;
    if not exists (select 1 from public.notificaciones_dashboard n
                    where n.tipo = 'ia_modelo_retirado' and not n.leida
                      and n.titulo = 'Modelo de IA en uso no disponible: ' || v_m) then
      insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_tipo, prioridad)
      values ('ia_modelo_retirado', 'Modelo de IA en uso no disponible: ' || v_m,
              left('OpenAI ya no lista ' || v_m || ' y lo usa: ' || coalesce(v_quien, '¿?')
                   || '. Cambia el modelo en Super Admin › Servicios › Modelos antes de que falle.', 1000),
              'ia_modelos', 'alta');
      v_avisos := v_avisos + 1;
    end if;
  end loop;

  foreach v_m in array v_sin_precio loop
    if not exists (select 1 from public.notificaciones_dashboard n
                    where n.tipo = 'ia_modelo_sin_precio' and not n.leida
                      and n.titulo = 'Modelo de IA sin precio: ' || v_m) then
      insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_tipo, prioridad)
      values ('ia_modelo_sin_precio', 'Modelo de IA sin precio: ' || v_m,
              left(v_m || ' está en uso y no tiene tarifa en ia_precios: su gasto sale «sin datos». Añade el precio oficial de OpenAI.', 1000),
              'ia_modelos', 'normal');
      v_avisos := v_avisos + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'primera_carga', v_primera,
    'total', (select count(*) from pg_temp.ia_modelos_entrada),
    'nuevos', to_jsonb(v_nuevos),
    'retirados', to_jsonb(v_retirados),
    'vuelven', to_jsonb(v_vuelven),
    'en_uso', to_jsonb(v_en_uso),
    'en_uso_no_disponibles', to_jsonb(v_uso_ret || v_uso_inex),
    'en_uso_sin_precio', to_jsonb(v_sin_precio),
    'avisos', v_avisos);
end;
$$;

revoke all on function public.ia_modelos_registrar(jsonb) from public, anon, authenticated;
grant execute on function public.ia_modelos_registrar(jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.ia_modelo_funcion_antes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_m text;
  v_motivo text;
begin
  if tg_op = 'UPDATE' and new.funcion is distinct from old.funcion then
    raise exception 'La función de una fila de ia_modelo_funcion no se puede cambiar' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.modelo is not distinct from old.modelo
     and new.modelo_respaldo is not distinct from old.modelo_respaldo
     and new.notas is not distinct from old.notas
     and new.modelo_codigo is not distinct from old.modelo_codigo
     and new.centralizado is not distinct from old.centralizado then
    return new;
  end if;
  if (new.modelo is not null or new.modelo_respaldo is not null) and not new.centralizado then
    raise exception 'La función % todavía no lee el modelo de esta tabla (centralizado = false): cambiarlo aquí no tendría efecto', new.funcion
      using errcode = '23514';
  end if;
  foreach v_m in array array_remove(array[new.modelo, new.modelo_respaldo], null) loop
    if tg_op = 'UPDATE' and (v_m is not distinct from old.modelo or v_m is not distinct from old.modelo_respaldo) then
      continue; -- ya estaba puesto: no se revalida (puede haberse retirado después)
    end if;
    if not exists (select 1 from public.ia_modelos_disponibles d where d.id = v_m and d.retirado_en is null) then
      raise exception 'El modelo % no está entre los modelos disponibles de la cuenta de OpenAI (o está retirado). Actualiza la lista antes.', v_m
        using errcode = '23514';
    end if;
    -- 20261107620000_ia_modelos_herramientas: chat-facturas y chat-web llaman a
    -- Chat Completions CON herramientas; un modelo que «Probar» marcó como
    -- incompatible fallaría en cada pregunta.
    if new.usa_herramientas then
      select d.compatible_motivo into v_motivo
        from public.ia_modelos_disponibles d
       where d.id = v_m and d.compatible_herramientas is false;
      if found then
        raise exception 'El modelo % no sirve para % (usa herramientas con Chat Completions): %', v_m, new.funcion,
          coalesce(v_motivo, 'la prueba con herramientas falló') using errcode = '23514';
      end if;
    end if;
  end loop;
  new.cambiado_en := now();
  new.cambiado_por := auth.uid();
  -- Sin usuario (SQL a mano, service_role): quien lo haga puede firmar con
  -- `set local ia_modelos.cambiado_por = '…'`; si no, «sistema».
  new.cambiado_por_email := coalesce(nullif(auth.jwt() ->> 'email', ''),
                                     nullif(left(current_setting('ia_modelos.cambiado_por', true), 120), ''),
                                     'sistema');
  return new;
end;
$function$;

revoke all on function public.ia_modelo_funcion_antes() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ia_cuadre_openai(p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with reales as (
    select o.fecha, sum(o.usd) as usd
      from public.openai_costes_diarios o
     where o.fecha between p_desde and p_hasta
     group by o.fecha
  ), registrado as (
    select (i.created_at at time zone 'utc')::date as fecha, sum(i.coste_usd) as usd
      from public.ia_uso i
     where i.created_at >= (p_desde::timestamp at time zone 'utc')
       and i.created_at <  ((p_hasta + 1)::timestamp at time zone 'utc')
       and i.modelo not like 'vercel:%'
       and i.modelo not ilike 'sonar%'
       and i.funcion <> 'buscar-precios-mercado'
     group by 1
  )
  select jsonb_build_object(
           'dias', count(*),
           'primer_dia', min(r.fecha),
           'ultimo_dia', max(r.fecha),
           'real_usd', coalesce(round(sum(r.usd), 4), 0),
           'registrado_usd', coalesce(round(sum(coalesce(g.usd, 0)), 4), 0))
    from reales r
    left join registrado g on g.fecha = r.fecha;
$function$;

comment on function public.ia_cuadre_openai(date, date) is
  'Días con coste real de OpenAI entre dos fechas (UTC): lo facturado frente a lo que registraron las funciones de este proyecto (ia_uso + chat_web_uso). La diferencia es gasto de fuera (demo, pruebas). Solo super admin (RLS).';

revoke all on function public.ia_cuadre_openai(date, date) from public, anon;
grant execute on function public.ia_cuadre_openai(date, date) to authenticated, service_role;

-- ─── 2. Modelos de Claude de la lista ───────────────────────────────────────
-- Solo los que nadie tiene elegido.
delete from public.ia_modelos_disponibles d
 where d.id like 'claude-%'
   and not exists (select 1 from public.ia_modelo_funcion f where f.modelo = d.id or f.modelo_respaldo = d.id);

alter table public.ia_modelos_disponibles
  alter column de_interes set expression as (id ~ '^(gpt-|o[0-9]|text-embedding-)');

comment on table public.ia_modelos_disponibles is
  'Modelos que devuelve GET /v1/models de OpenAI (Edge Function ia-modelos-openai). retirado_en = dejó de salir en la lista. '
  'de_interes = familias gpt-*, o*, text-embedding-*. Dato derivado: no se audita.';

comment on table public.ia_modelo_funcion is
  'Modelo de OpenAI elegido por función. modelo NULL = el del código (modelo_codigo, informativo). Lo leen las Edge Functions '
  'con _shared/modelo-funcion.ts (caché 60 s; si falla, secreto o valor por defecto). Solo super admin.';

-- ─── 1. Tarifas de Claude ───────────────────────────────────────────────────
-- Las que no ha usado nadie ni están elegidas: el gasto ya registrado no depende de ellas.
delete from public.ia_precios p
 where p.modelo in ('claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2')
   and not exists (select 1 from public.ia_uso u where u.modelo = p.modelo)
   and not exists (select 1 from public.ia_modelo_funcion f where f.modelo = p.modelo or f.modelo_respaldo = p.modelo);
