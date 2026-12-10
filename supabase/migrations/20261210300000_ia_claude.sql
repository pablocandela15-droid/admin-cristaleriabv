-- ============================================================================
--  IA · la API de Claude en el gestor de gasto y en el centro de modelos
--  (10-dic-2026)
-- ----------------------------------------------------------------------------
--  El dueño pidió pasar toda la IA de texto y lectura a la API de Claude. Las
--  Edge Functions eligen ya el modelo de Claude de cada función cuando existe
--  el secreto ANTHROPIC_API_KEY (supabase/functions/_shared/ia/modelos.ts); sin
--  él, todo sigue en OpenAI como hasta ahora. Esta migración prepara la base:
--
--   1. ia_precios: tarifas oficiales de los modelos de Claude (USD por 1M de
--      tokens: entrada, lectura de caché, escritura de caché de 5 min, salida).
--      Con ellas ia_registrar_uso valora cada llamada y el gasto de Claude sale
--      en Costes y en Super Admin como el de cualquier otro modelo.
--   2. ia_modelos_disponibles: los claude-… son «de interés» y los cuatro
--      actuales quedan dados de alta (se pueden elegir en Super Admin ›
--      Servicios › Modelos aunque la lista aún no se haya actualizado con la
--      clave de Claude).
--   3. ia_modelos_registrar e ia_modelo_funcion_antes: mismos cálculos; solo
--      cambian los textos que daban por hecho que todo es de OpenAI. Y
--      ia_cuadre_openai deja fuera lo registrado con Claude (lo da aparte):
--      la factura de OpenAI no puede cuadrar con gasto que cobra Anthropic.
--   4. ia_modelo_funcion: el texto informativo de cada función dice el modelo
--      de Claude que usa (y a cuál de OpenAI vuelve sin la clave), y se añaden
--      las funciones que ya leían la tabla y no tenían fila (chat de Facturas y
--      Proyectos, mensajes de visitas y análisis de la foto del simulador).
--      NO se elige ningún modelo (modelo sigue NULL = el del código).
--   5. web_asistente: el asistente de la web pasa de gpt-5.4-mini a
--      claude-sonnet-5-5 (solo si seguía con el de serie). Sin la clave de
--      Claude la función vuelve sola a gpt-5.4-mini.
--
--  Lo que NO cambia: generar imágenes (simulador) y el dictado por voz siguen
--  en OpenAI (Claude no hace ninguna de las dos cosas), y el «gasto real» que
--  se descarga de OpenAI. Ver docs/IA-CLAUDE.md.
--
--  Se puede aplicar dos veces. Vuelta atrás:
--  supabase/rollbacks/20261210300000_ia_claude_ROLLBACK.sql
-- ============================================================================

do $$
begin
  if to_regclass('public.ia_precios') is null or to_regclass('public.ia_modelos_disponibles') is null
     or to_regclass('public.ia_modelo_funcion') is null or to_regclass('public.ia_funciones') is null then
    raise exception 'ia_claude: faltan ia_precios/ia_modelos_disponibles/ia_modelo_funcion/ia_funciones. No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Tarifas de Claude ───────────────────────────────────────────────────
-- on conflict do nothing: si alguien ya puso (o corrigió) una tarifa, se respeta.
insert into public.ia_precios (modelo, usd_por_m_input, usd_por_m_cached, usd_por_m_cache_write, usd_por_m_output, notas, fuente, verificado_en) values
  ('claude-haiku-5-5',  0.10, 0.01, 0.125, 0.50, 'Claude Haiku 5.5. Tarifa de peticiones de hasta 100.000 tokens de entrada (todas las de este panel); por encima son 0,50 / 2,50.', 'https://platform.claude.com/docs/en/about-claude/pricing (consultada 2026-12-10)', null),
  ('claude-sonnet-5-5', 2,    0.10, 2.50,  10,   'Claude Sonnet 5.5.', 'https://platform.claude.com/docs/en/about-claude/pricing (consultada 2026-12-10)', null),
  ('claude-opus-5-5',   4,    0.20, 5,     20,   'Claude Opus 5.5.', 'https://platform.claude.com/docs/en/about-claude/pricing (consultada 2026-12-10)', null),
  ('claude-fable-5-2',  8,    0.20, 10,    40,   'Claude Fable 5.2 (el más capaz; no lo usa ninguna función de serie).', 'https://platform.claude.com/docs/en/about-claude/pricing (consultada 2026-12-10)', null)
on conflict (modelo) do nothing;

-- ─── 2. Modelos de Claude en la lista ───────────────────────────────────────
alter table public.ia_modelos_disponibles
  alter column de_interes set expression as (id ~ '^(gpt-|o[0-9]|text-embedding-|claude-)');

comment on table public.ia_modelos_disponibles is
  'Modelos de las cuentas de IA: los de OpenAI (GET /v1/models) y los de Claude (Models API), que junta la Edge Function '
  'ia-modelos-openai. retirado_en = dejó de salir en la lista de su proveedor. '
  'de_interes = familias gpt-*, o*, text-embedding-* y claude-*. Dato derivado: no se audita.';

comment on table public.ia_modelo_funcion is
  'Modelo de IA (de Claude o de OpenAI) elegido por función. modelo NULL = el del código (modelo_codigo, informativo). Lo leen las '
  'Edge Functions con _shared/ia/modelos.ts y _shared/modelo-funcion.ts (caché 60 s; si falla, el del código). Solo super admin.';

-- primera_carga = true: ya existían cuando se dan de alta, no son «nuevos» (no avisan).
insert into public.ia_modelos_disponibles (id, owned_by, primera_carga) values
  ('claude-haiku-5-5', 'anthropic', true),
  ('claude-sonnet-5-5', 'anthropic', true),
  ('claude-opus-5-5', 'anthropic', true),
  ('claude-fable-5-2', 'anthropic', true)
on conflict (id) do nothing;

-- ─── 3. Textos de avisos y errores (mismos cálculos) ────────────────────────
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
  -- los últimos 30 días y que esté o haya estado en la lista (de OpenAI o de Claude).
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
           'Hay ' || count(*) || case when count(*) = 1 then ' modelo de IA nuevo' else ' modelos de IA nuevos' end,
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
              left(case when v_m like 'claude-%' then 'Claude' else 'OpenAI' end || ' ya no lista ' || v_m || ' y lo usa: ' || coalesce(v_quien, '¿?')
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
              left(v_m || ' está en uso y no tiene tarifa en ia_precios: su gasto sale «sin datos». Añade su precio oficial.', 1000),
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
      raise exception 'El modelo % no está entre los modelos disponibles de la cuenta (OpenAI o Claude) o está retirado. Actualiza la lista antes.', v_m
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

-- El cuadre con la factura de OpenAI compara solo lo registrado con modelos de
-- OpenAI; lo de Claude (que factura Anthropic) se devuelve aparte.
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
       and i.modelo not ilike 'claude-%'
     group by 1
  ), claude as (
    -- Lo de Claude va en la factura de Anthropic: no puede cuadrar con la de OpenAI. Se da aparte.
    select (i.created_at at time zone 'utc')::date as fecha, sum(i.coste_usd) as usd
      from public.ia_uso i
     where i.created_at >= (p_desde::timestamp at time zone 'utc')
       and i.created_at <  ((p_hasta + 1)::timestamp at time zone 'utc')
       and i.modelo ilike 'claude-%'
     group by 1
  )
  select jsonb_build_object(
           'dias', count(*),
           'primer_dia', min(r.fecha),
           'ultimo_dia', max(r.fecha),
           'real_usd', coalesce(round(sum(r.usd), 4), 0),
           'registrado_usd', coalesce(round(sum(coalesce(g.usd, 0)), 4), 0),
           'registrado_claude_usd', coalesce(round(sum(coalesce(c.usd, 0)), 4), 0))
    from reales r
    left join registrado g on g.fecha = r.fecha
    left join claude c on c.fecha = r.fecha;
$function$;

comment on function public.ia_cuadre_openai(date, date) is
  'Días con coste real de OpenAI entre dos fechas (UTC): lo facturado frente a lo que registraron las funciones de este proyecto con modelos de OpenAI (ia_uso). La diferencia es gasto de fuera (demo, pruebas). Lo registrado con modelos de Claude va aparte (registrado_claude_usd): lo factura Anthropic. Solo super admin (RLS).';

revoke all on function public.ia_cuadre_openai(date, date) from public, anon;
grant execute on function public.ia_cuadre_openai(date, date) to authenticated, service_role;

-- ─── 4. Qué modelo usa cada función (texto informativo) ─────────────────────
-- El chat de Facturas y Proyectos registra su gasto como «chat-facturas» y no
-- tenía fila en el catálogo: sin ella no puede tener modelo en el centro.
insert into public.ia_funciones (funcion, descripcion, instrumentada, unidad, orden, activo, que_hace, accion)
values ('chat-facturas', 'Chat con IA de Facturas y Proyectos (pregunta a los datos del panel). Registra cada llamada en ia_uso.',
        true, 'pregunta', 30, true, 'Contesta a las preguntas del chat de Facturas y Proyectos.', 'Contestar una pregunta en el chat')
on conflict (funcion) do nothing;

do $$
begin
  -- Firma del cambio en ia_modelo_funcion (cambiado_por_email) en lugar de «sistema».
  perform set_config('ia_modelos.cambiado_por', 'migración ia_claude', true);

  insert into public.ia_modelo_funcion (funcion, modelo_codigo, centralizado, usa_herramientas)
  select v.funcion, v.codigo, v.centralizado, v.herramientas
    from (values
    ('procesar-factura', 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-5.6-luna (secreto OCR_MODELO; también trabajos de una página)', true, false),
    ('ocr-trabajo', 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-5.6-luna (secreto OCR_MODELO_PIEZAS u OCR_MODELO; piezas)', true, false),
    ('clasificar-productos', 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-5.6-luna (secreto CLASIFICAR_PRODUCTOS_MODELO)', true, false),
    ('procesar-logs-web', 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código', true, false),
    ('resumen-logs-web', 'claude-haiku-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código', true, false),
    ('analizar-peticion', 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código (secreto PETICIONES_IA_MODELO)', true, false),
    ('newsletter-ia', 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código (NEWSLETTER_IA_MODEL)', true, false),
    ('rrss-ia', 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-4.1-mini, en código (RRSS_IA_MODEL)', true, false),
    ('chat-facturas', 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-5.4-mini, en código', true, true),
    ('visitas-ia', 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-5.4-mini, en código', true, false),
    ('web-simulador', 'claude-haiku-5-5 para analizar la foto (sin la clave de Claude, gpt-5.4-mini). La imagen la genera OpenAI: modelo en Web › Simulador', true, false)
    ) as v(funcion, codigo, centralizado, herramientas)
   where exists (select 1 from public.ia_funciones f where f.funcion = v.funcion)
  on conflict (funcion) do update
    set modelo_codigo = excluded.modelo_codigo,
        centralizado = excluded.centralizado,
        usa_herramientas = excluded.usa_herramientas
    where public.ia_modelo_funcion.modelo_codigo is distinct from excluded.modelo_codigo
       or public.ia_modelo_funcion.centralizado is distinct from excluded.centralizado
       or public.ia_modelo_funcion.usa_herramientas is distinct from excluded.usa_herramientas;
end;
$$;

-- ─── 5. Asistente de la web ─────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.web_asistente') is not null then
    alter table public.web_asistente alter column modelo set default 'claude-sonnet-5-5';
    update public.web_asistente set modelo = 'claude-sonnet-5-5' where modelo = 'gpt-5.4-mini';
    comment on column public.web_asistente.modelo is
      'Modelo de IA del asistente (de Claude o de OpenAI). Sin la clave de su proveedor, la Edge Function web-chat usa el otro.';
  end if;
end;
$$;
