-- ============================================================================
--  Chat de la web: base de conocimiento indexada (04/12/2026)
-- ----------------------------------------------------------------------------
--  Hasta ahora el asistente de la web solo sabía lo de Web › Contenido
--  (negocio, servicios y preguntas frecuentes), metido entero en cada pregunta.
--  No sabía lo que la web sí cuenta en otras páginas: cómo se trabaja (proceso,
--  pre-montaje incluido, garantía, formas de entrega), qué se puede calcular en
--  la calculadora y con qué opciones, o qué mamparas se hacen. Y preguntas con
--  faltas («orario», «telefno», «maparas») podían no casar con nada.
--
--  Esta migración añade:
--   · web_chat_conocimiento: fragmentos de conocimiento (título, texto,
--     palabras clave y sinónimos). Dos fuentes:
--       - «contenido»: se rehacen solos desde web_contenido (negocio, cada
--         servicio y cada pregunta frecuente) cada vez que se guarda en el
--         panel (trigger), así nunca se quedan viejos.
--       - «web»: lo que la web cuenta fuera del panel (proceso, calculadora,
--         mamparas…). Solo datos que ya están publicados en la web: nada de
--         plazos, años de garantía ni formas de pago que no estén en ella.
--   · Índices: GIN de texto completo en español (título y sinónimos pesan más
--     que el texto) y GIN de trigramas sobre el texto normalizado, para las
--     erratas y los plurales.
--   · web_chat_buscar(texto, límite): los fragmentos más relevantes para una
--     pregunta (texto completo con prefijos + parecido por trigramas palabra a
--     palabra), con su puntuación. La usa la Edge Function web-chat.
--
--  Solo para service_role (la función es pública pero lee con la service role);
--  el panel ve los fragmentos con «Ver» en Contenido.
--  Vuelta atrás: supabase/rollbacks/20261204230000_web_chat_conocimiento_ROLLBACK.sql
-- ============================================================================

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- Texto para buscar: minúsculas, sin acentos y con los espacios normalizados.
create or replace function public.web_chat_normalizar(p_texto text)
returns text
language sql immutable parallel safe
set search_path = public, extensions
as $$
  select btrim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p_texto, ''))), '\s+', ' ', 'g'))
$$;

-- Título + palabras clave (lo que más pesa al buscar). Inmutable para poder usarse en columnas generadas.
create or replace function public.web_chat_cabecera(p_titulo text, p_palabras text[])
returns text
language sql immutable parallel safe
set search_path = public, extensions
as $$ select public.web_chat_normalizar(coalesce(p_titulo, '') || ' ' || coalesce(array_to_string(p_palabras, ' '), '')) $$;

-- ─── 1. Fragmentos ──────────────────────────────────────────────────────────
-- Fuera de la auditoría: se rehace entera (borrar e insertar) cada vez que se guarda Web › Contenido; lo que importa
-- auditar es ese guardado, que ya queda en web_contenido.
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid) from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in ('instalar_auditoria_panel', 'fn_audit_nueva_tabla')
  loop
    if position('''web_chat_conocimiento''' in v_def) = 0 and position('''catalogos_paginas'')' in v_def) > 0 then
      execute replace(v_def, '''catalogos_paginas'')', '''catalogos_paginas'',''web_chat_conocimiento'')');
    end if;
  end loop;
end;
$$;

create table if not exists public.web_chat_conocimiento (
  id             text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{1,120}$'),
  fuente         text not null check (fuente in ('contenido', 'web')),
  tema           text not null check (char_length(btrim(tema)) between 1 and 60),
  titulo         text not null check (char_length(btrim(titulo)) between 1 and 300),
  texto          text not null check (char_length(btrim(texto)) between 1 and 4000),
  palabras_clave text[] not null default '{}' check (cardinality(palabras_clave) <= 80),
  activa         boolean not null default true,
  orden          integer not null default 0,
  cabecera       text generated always as (public.web_chat_cabecera(titulo, palabras_clave)) stored,
  busqueda       tsvector generated always as (
    setweight(to_tsvector('spanish'::regconfig, public.web_chat_cabecera(titulo, palabras_clave)), 'A')
    || setweight(to_tsvector('spanish'::regconfig, public.web_chat_normalizar(texto)), 'B')
  ) stored,
  normalizado    text generated always as (public.web_chat_cabecera(titulo, palabras_clave) || ' ' || public.web_chat_normalizar(texto)) stored,
  actualizado_en timestamptz not null default now()
);
comment on table public.web_chat_conocimiento is
  'Base de conocimiento del chat de la web: fragmentos (título, texto, palabras clave). fuente=contenido se rehace '
  'desde web_contenido (trigger); fuente=web es lo que la web publica fuera del panel. La Edge Function web-chat busca '
  'con web_chat_buscar() y mete los más relevantes en cada pregunta.';

drop trigger if exists trg_auditoria on public.web_chat_conocimiento;

create index if not exists web_chat_conocimiento_busqueda_idx on public.web_chat_conocimiento using gin (busqueda);
create index if not exists web_chat_conocimiento_trgm_idx on public.web_chat_conocimiento using gin (normalizado extensions.gin_trgm_ops);
create index if not exists web_chat_conocimiento_fuente_idx on public.web_chat_conocimiento (fuente, orden) where activa;

alter table public.web_chat_conocimiento enable row level security;
revoke all on table public.web_chat_conocimiento from public, anon, authenticated;
grant all on table public.web_chat_conocimiento to service_role;
drop policy if exists "acceso_panel_no_bloqueado" on public.web_chat_conocimiento;
create policy "acceso_panel_no_bloqueado" on public.web_chat_conocimiento as restrictive for all to authenticated
  using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
drop policy if exists web_chat_conocimiento_lectura on public.web_chat_conocimiento;
create policy web_chat_conocimiento_lectura on public.web_chat_conocimiento for select to authenticated
  using ((select public.can_read_section('web_contenido')));
grant select (id, fuente, tema, titulo, texto, palabras_clave, activa, orden, actualizado_en) on table public.web_chat_conocimiento to authenticated;

-- ─── 2. Sinónimos de cada servicio (lo que escribe un cliente) ──────────────
create or replace function public.web_chat_sinonimos_servicio(p_slug text)
returns text[]
language sql immutable parallel safe
set search_path = ''
as $$
  select case p_slug
    when 'mamparas' then array['mampara', 'mamparas', 'maparas', 'ducha', 'baño', 'bano', 'bañera', 'banera', 'plato', 'plato de ducha',
                               'ducha de obra', 'walk-in', 'corredera', 'abatible', 'antical', 'perfil', 'perfileria']
    when 'aluminio' then array['ventana', 'ventanas', 'puerta', 'puertas', 'balconera', 'pvc', 'aluminio', 'carpinteria',
                               'oscilobatiente', 'corredera', 'doble acristalamiento', 'climalit', 'aislar', 'ruido', 'frio', 'calor']
    when 'cerramientos' then array['cerramiento', 'cerrar', 'terraza', 'balcon', 'porche', 'atico', 'acristalar', 'cortina de cristal']
    when 'barandillas' then array['barandilla', 'barandillas', 'baranda', 'escalera', 'balcon', 'piscina', 'terraza', 'pasamanos', 'vidrio laminado']
    when 'espejos' then array['espejo', 'espejos', 'redondo', 'biselado', 'canto pulido', 'gimnasio', 'recibidor', 'cuerpo entero']
    when 'armarios' then array['armario', 'armarios', 'terraza', 'lavadero', 'vestidor', 'puertas correderas', 'lacado']
    when 'domino' then array['dominó', 'domino', 'divisor', 'separar', 'separador', 'cocina', 'salon', 'despacho', 'oficina',
                             'puerta de cristal', 'pivotante', 'corredera', 'cassette', 'tabique']
    when 'otros' then array['cristal', 'mesa', 'sobremesa', 'estanteria', 'vitrina', 'cuadro', 'roto', 'rota', 'rotura', 'cambiar',
                            'sustituir', 'reponer', 'a medida', 'cortar']
    else array[]::text[]
  end
$$;

-- ─── 3. Fragmentos desde web_contenido ──────────────────────────────────────
create or replace function public.web_chat_conocimiento_rehacer()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_neg  jsonb;
  v_serv jsonb;
  v_faq  jsonb;
  v_n    integer := 0;
  v_txt  text;
  r      record;
  i      integer;
begin
  select valor into v_neg from public.web_contenido where clave = 'negocio';
  select valor into v_serv from public.web_contenido where clave = 'servicios';
  select valor into v_faq from public.web_contenido where clave = 'faq';

  delete from public.web_chat_conocimiento where fuente = 'contenido';

  -- Negocio: contacto, horario, dirección y zona (cada uno, su fragmento: así casa la pregunta concreta).
  if jsonb_typeof(v_neg) = 'object' then
    v_txt := concat_ws(' ',
      nullif(btrim(v_neg->>'description'), ''),
      case when jsonb_typeof(v_neg->'yearsExperience') = 'number' then 'Más de ' || (v_neg->>'yearsExperience') || ' años de experiencia.' end);
    if btrim(coalesce(v_txt, '')) <> '' then
      insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
      values ('negocio-quienes-somos', 'contenido', 'negocio', coalesce(nullif(btrim(v_neg->>'name'), ''), 'Quiénes somos'), v_txt,
              array['quienes sois', 'empresa', 'experiencia', 'años', 'anos', 'taller', 'cristaleria'], 1);
      v_n := v_n + 1;
    end if;

    select string_agg(concat_ws(': ', nullif(btrim(h->>'days'), ''), nullif(btrim(h->>'time'), '')), '. ')
      into v_txt from jsonb_array_elements(case when jsonb_typeof(v_neg->'hours') = 'array' then v_neg->'hours' else '[]'::jsonb end) h;
    if btrim(coalesce(v_txt, '')) <> '' then
      insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
      values ('negocio-horario', 'contenido', 'negocio', 'Horario de la oficina y el taller', 'Horario: ' || v_txt || '.',
              array['horario', 'orario', 'hora', 'horas', 'abris', 'abierto', 'cerrado', 'sabado', 'sabados', 'domingo', 'festivo',
                    'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'mañana', 'tarde', 'cuando abris'], 2);
      v_n := v_n + 1;
    end if;

    select string_agg(concat_ws(': ', nullif(btrim(t->>'label'), ''), nullif(btrim(t->>'display'), '')), ' · ')
      into v_txt from jsonb_array_elements(case when jsonb_typeof(v_neg->'phones') = 'array' then v_neg->'phones' else '[]'::jsonb end) t;
    v_txt := concat_ws(' ',
      case when btrim(coalesce(v_txt, '')) <> '' then 'Teléfono: ' || v_txt || '.' end,
      case when btrim(coalesce(v_neg->>'whatsapp', '')) <> '' then 'WhatsApp: el mismo teléfono de la oficina (botón «WhatsApp» de la web).' end,
      case when btrim(coalesce(v_neg->>'email', '')) <> '' then 'Email: ' || btrim(v_neg->>'email') || '.' end,
      'Formulario de contacto en la página /contacto.');
    insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
    values ('negocio-contacto', 'contenido', 'negocio', 'Teléfono, WhatsApp, email y contacto', v_txt,
            array['telefono', 'telefno', 'tlf', 'tfno', 'movil', 'numero', 'llamar', 'whatsapp', 'wasap', 'guasap', 'email', 'correo',
                  'mail', 'contacto', 'contactar', 'hablar con alguien', 'persona'], 3);
    v_n := v_n + 1;

    if jsonb_typeof(v_neg->'address') = 'object' then
      v_txt := concat_ws(', ', nullif(btrim(v_neg->'address'->>'street'), ''),
        nullif(btrim(concat_ws(' ', v_neg->'address'->>'postalCode', v_neg->'address'->>'city')), ''),
        nullif(btrim(v_neg->'address'->>'province'), ''));
      if btrim(coalesce(v_txt, '')) <> '' then
        insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
        values ('negocio-direccion', 'contenido', 'negocio', 'Dirección del taller', 'Dirección del taller: ' || v_txt || '.',
                array['direccion', 'donde', 'estais', 'ubicacion', 'taller', 'tienda', 'nave', 'calle', 'como llegar', 'recoger'], 4);
        v_n := v_n + 1;
      end if;
    end if;

    if btrim(coalesce(v_neg->>'serviceArea', '')) <> '' then
      insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
      values ('negocio-zona', 'contenido', 'negocio', 'Zona de trabajo', 'Zona de trabajo: ' || btrim(v_neg->>'serviceArea'),
              array['zona', 'pueblo', 'venis', 'trabajais en', 'elche', 'alicante', 'santa pola', 'crevillente', 'torrevieja', 'murcia',
                    'provincia', 'catral', 'albatera', 'aspe', 'novelda', 'guardamar', 'orihuela', 'cerca'], 5);
      v_n := v_n + 1;
    end if;
  end if;

  -- Un fragmento por servicio, con sus sinónimos.
  if jsonb_typeof(v_serv) = 'object' then
    i := 10;
    for r in select key, value from jsonb_each(v_serv) loop
      continue when jsonb_typeof(r.value) <> 'object' or btrim(coalesce(r.value->>'name', '')) = '';
      select string_agg(btrim(f), '; ') into v_txt
        from jsonb_array_elements_text(case when jsonb_typeof(r.value->'features') = 'array' then r.value->'features' else '[]'::jsonb end) f
       where btrim(f) <> '';
      insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
      values (left('servicio-' || regexp_replace(lower(r.key), '[^a-z0-9-]+', '-', 'g'), 120), 'contenido', 'servicio',
              btrim(r.value->>'name') || coalesce(': ' || nullif(btrim(r.value->>'short'), ''), ''),
              concat_ws(' ', coalesce(nullif(btrim(r.value->>'intro'), ''), btrim(r.value->>'short')),
                        case when v_txt is not null then 'Incluye: ' || v_txt || '.' end,
                        'Más información en la página /servicios/' || r.key || '.'),
              public.web_chat_sinonimos_servicio(r.key)
                || coalesce((select array_agg(lower(btrim(x))) from jsonb_array_elements_text(
                     case when jsonb_typeof(r.value->'ideas') = 'array' then r.value->'ideas' else '[]'::jsonb end) x where btrim(x) <> ''), '{}'),
              i);
      i := i + 1;
      v_n := v_n + 1;
    end loop;
  end if;

  -- Una por pregunta frecuente, con sus etiquetas.
  if jsonb_typeof(v_faq) = 'array' then
    for i in 0 .. jsonb_array_length(v_faq) - 1 loop
      continue when btrim(coalesce(v_faq->i->>'q', '')) = '' or btrim(coalesce(v_faq->i->>'a', '')) = '';
      insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden)
      values ('faq-' || (i + 1), 'contenido', 'faq', btrim(v_faq->i->>'q'), btrim(v_faq->i->>'a'),
              coalesce((select array_agg(lower(btrim(x))) from jsonb_array_elements_text(
                case when jsonb_typeof(v_faq->i->'tags') = 'array' then v_faq->i->'tags' else '[]'::jsonb end) x where btrim(x) <> ''), '{}'),
              100 + i);
      v_n := v_n + 1;
    end loop;
  end if;
  return v_n;
end;
$$;
revoke all on function public.web_chat_conocimiento_rehacer() from public, anon, authenticated;
grant execute on function public.web_chat_conocimiento_rehacer() to service_role;

create or replace function public.web_chat_conocimiento_tras_contenido()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.web_chat_conocimiento_rehacer();
  return null;
end;
$$;
revoke all on function public.web_chat_conocimiento_tras_contenido() from public, anon, authenticated;

drop trigger if exists web_chat_conocimiento_contenido on public.web_contenido;
create trigger web_chat_conocimiento_contenido
  after insert or update or delete on public.web_contenido
  for each statement execute function public.web_chat_conocimiento_tras_contenido();

-- ─── 4. Búsqueda ────────────────────────────────────────────────────────────
-- Palabras que no ayudan a buscar.
create or replace function public.web_chat_palabras(p_texto text)
returns text[]
language sql immutable parallel safe
set search_path = public, extensions
as $$
  select coalesce(array_agg(distinct w), '{}')
    from regexp_split_to_table(public.web_chat_normalizar(p_texto), '[^a-z0-9ñ]+') w
   where char_length(w) >= 3
     and w not in ('que', 'qué', 'los', 'las', 'del', 'una', 'uno', 'unos', 'unas', 'por', 'para', 'con', 'sin', 'como', 'cual',
                   'cuanto', 'cuanta', 'esta', 'este', 'esto', 'eso', 'ese', 'esa', 'hay', 'tiene', 'tienen', 'teneis', 'tenéis',
                   'hola', 'buenas', 'buenos', 'dias', 'tardes', 'gracias', 'favor', 'quiero', 'queria', 'quisiera', 'necesito',
                   'podeis', 'puedo', 'puede', 'pueden', 'hacer', 'hace', 'haceis', 'vosotros', 'vuestro', 'vuestra', 'mas', 'muy',
                   'me', 'mi', 'mis', 'nos', 'les', 'sus', 'pero', 'porque', 'cuando', 'donde', 'algo', 'alguna', 'alguno', 'saber')
$$;

create or replace function public.web_chat_buscar(p_texto text, p_limite integer default 6)
returns table (id text, tema text, titulo text, texto text, puntos real)
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_palabras text[] := public.web_chat_palabras(left(coalesce(p_texto, ''), 1000));
  v_consulta tsquery;
begin
  if cardinality(v_palabras) = 0 then
    return;
  end if;
  -- Cada palabra con su raíz en español y como prefijo («mampar:*» casa mampara y mamparas), unidas con O.
  select string_agg(format('%s:*', quote_literal(x)), ' | ')::tsquery
    into v_consulta
    from (select distinct coalesce(nullif(array_to_string(tsvector_to_array(to_tsvector('spanish'::regconfig, w)), ' '), ''), w) as x
            from unnest(v_palabras) w) s
   where x ~ '^[a-z0-9ñ]+$';

  return query
    with candidatos as (
      select c.id, c.tema, c.titulo, c.texto, c.orden,
             coalesce(ts_rank_cd(c.busqueda, v_consulta, 1), 0)::real as texto_completo,
             -- Erratas: la palabra más parecida de la pregunta a la cabecera (título + sinónimos) y al texto.
             (select coalesce(max(greatest(word_similarity(w, c.cabecera) * 1.0, word_similarity(w, c.normalizado) * 0.6)), 0)
                from unnest(v_palabras) w where char_length(w) >= 4)::real as parecido
        from public.web_chat_conocimiento c
       where c.activa
         and (c.busqueda @@ v_consulta
              or exists (select 1 from unnest(v_palabras) w where char_length(w) >= 4 and w <% c.normalizado))
    )
    select k.id, k.tema, k.titulo, k.texto, (k.texto_completo * 4 + k.parecido)::real as puntos
      from candidatos k
     where k.texto_completo > 0 or k.parecido >= 0.55
     order by puntos desc, k.orden
     limit greatest(1, least(coalesce(p_limite, 6), 20));
end;
$$;
revoke all on function public.web_chat_buscar(text, integer) from public, anon, authenticated;
grant execute on function public.web_chat_buscar(text, integer) to service_role;

-- ─── 5. Lo que la web publica fuera del panel ───────────────────────────────
insert into public.web_chat_conocimiento (id, fuente, tema, titulo, texto, palabras_clave, orden) values
  ('web-proceso', 'web', 'proceso', 'Cómo trabajamos: del asesoramiento a la entrega',
   'Pasos: 1) Asesoramiento: escuchamos lo que necesitas y te aconsejamos. 2) Presupuesto orientativo gratuito y sin compromiso: lo calculas tú en dos minutos en la calculadora de la web (/presupuesto). 3) Toma de medidas: visitamos tu casa o negocio (gratis en Crevillente; fuera, 10 € por cada 10 km de desplazamiento). 4) Presupuesto detallado con todos los costes. 5) Diseño y fabricación en nuestro taller. 6) Pre-montaje en el taller para asegurar un ajuste perfecto, incluido en el precio. 7) Control de calidad antes de la entrega. 8) Garantía en todos los trabajos. 9) Entrega: recogida en el taller, envío a domicilio o instalación completa por nuestro equipo.',
   array['proceso', 'pasos', 'como trabajais', 'como funciona', 'fabricacion', 'fabricais', 'taller', 'premontaje', 'pre-montaje',
         'control de calidad', 'instalacion', 'instalais', 'montaje', 'montais', 'colocais', 'solo vendeis', 'entrega'], 200),
  ('web-presupuesto-detallado', 'web', 'presupuesto', 'Presupuesto detallado y su coste',
   'Tras la visita técnica elaboramos un presupuesto detallado con todos los costes (materiales, fabricación, transporte e instalación). El coste del presupuesto detallado depende de la magnitud del proyecto y se descuenta del precio final si lo aceptas. El presupuesto orientativo de la calculadora de la web es gratuito.',
   array['presupuesto', 'presupuesto final', 'presupuesto detallado', 'coste del presupuesto', 'cobrais el presupuesto', 'gratis',
         'gratuito', 'sin compromiso', 'cuando', 'definitivo'], 201),
  ('web-garantia', 'web', 'proceso', 'Garantía',
   'Todos nuestros trabajos tienen garantía. Las condiciones concretas de cada trabajo se indican en su presupuesto; para dudas concretas, pregunta a la oficina.',
   array['garantia', 'garantias', 'cubre', 'defecto', 'avería', 'averia', 'se rompe', 'reclamacion'], 202),
  ('web-entrega', 'web', 'proceso', 'Formas de entrega: recogida, envío o instalación',
   'Puedes elegir: recogida del pedido en nuestro taller de Crevillente, envío a tu domicilio o instalación completa por nuestro equipo. En la calculadora de la web se ve el coste orientativo de cada opción.',
   array['entrega', 'recoger', 'recogida', 'envio', 'enviais', 'mandais', 'domicilio', 'instalacion', 'instalais', 'montaje',
         'colocacion', 'lo pongo yo', 'solo el cristal'], 203),
  ('web-calculadora', 'web', 'presupuesto', 'Calculadora de presupuestos de la web',
   'En la página /presupuesto el cliente calcula al momento un precio orientativo, sin compromiso, en 4 pasos: servicio, configuración (medidas y opciones), visita y entrega, y resumen. Se puede calcular: mampara a medida (o modelos estándar), cristal dominó (divisores y puertas), espejos, cerramientos, aluminio y PVC, barandillas, armarios y otros cristales a medida. El precio final se confirma siempre tras la visita técnica. Al final se puede enviar la solicitud o mandarla por WhatsApp.',
   array['precio', 'precios', 'cuanto cuesta', 'cuanto vale', 'coste', 'tarifa', 'presupuesto', 'calcular', 'calculadora',
         'aproximado', 'orientativo', 'barato', 'caro', 'euros', 'presupuestar'], 204),
  ('web-mamparas-opciones', 'web', 'mamparas', 'Mamparas: tipos y opciones que se pueden elegir',
   'Tipos de mampara: frontal (un lado), de esquina en L, de nicho (entre tres paredes), sobre bañera y panel fijo tipo walk-in (sin puerta). Composición: fija, fijo + puerta, 2 puertas, 3 hojas, corredera o abatible. Cristal templado de seguridad de 6, 8 (el recomendado) o 10 mm, con opción de extraclaro (más transparente), tratamiento antical, acabado al ácido (translúcido) o serigrafía/decorado. Perfilería: sin perfil (solo fijaciones), mínima (perfil fino) o completa. Acabado del perfil: cromo, negro mate, blanco u oro cepillado. Todo a medida del hueco; también modelos estándar con entrega más rápida.',
   array['mampara', 'mamparas', 'maparas', 'ducha', 'bañera', 'banera', 'tipos', 'modelos', 'frontal', 'esquina', 'angular', 'nicho',
         'walk-in', 'panel fijo', 'corredera', 'abatible', 'plegable', 'templado', '6 mm', '8 mm', '10 mm', 'grosor', 'extraclaro',
         'antical', 'acido', 'translucido', 'serigrafia', 'sin perfil', 'perfileria', 'perfil', 'negro', 'cromo', 'blanco', 'oro',
         'dorado', 'acabado', 'color', 'ducha de obra', 'plato'], 205),
  ('web-mamparas-catalogo', 'web', 'mamparas', 'Mamparas de catálogo: medidas y modelos',
   'Además de las fabricadas en el taller, trabajamos modelos de catálogo de ducha y bañera: correderas, abatibles, plegables, fijas (walk-in) y curvas; frontales o de esquina; muchos sin guía inferior en el suelo. Se hacen a medida; los anchos habituales van de unos 70-80 cm hasta 1,80 m o más según el modelo, y la altura estándar es de 1,95 m (hasta 2,20 m en muchos modelos). Acabados plata/cromo, negro, blanco, oro y otros; vidrio transparente, satinado/al ácido, gris o decorado. En el chat se pueden ver fotos si el cliente describe la mampara que quiere.',
   array['catalogo', 'modelo', 'modelos', 'medida', 'medidas', 'ancho', 'alto', 'altura', 'cm', 'metro', 'sin guia', 'guia inferior',
         'carril', 'suelo', 'fotos', 'foto', 'ver', 'curva', 'plegable', 'satinado', 'gris'], 206),
  ('web-visita', 'web', 'visita', 'Visita técnica y desplazamiento',
   'La visita técnica (asesoramiento y toma de medidas) es gratuita en Crevillente. Fuera de Crevillente se cobra el desplazamiento: 10 € por cada 10 km (o fracción) por carretera desde el taller. La calculadora de la web calcula el coste del desplazamiento al momento. Para pedir la visita: formulario de /contacto, WhatsApp o teléfono de la oficina.',
   array['visita', 'visita tecnica', 'medir', 'medidas', 'tomar medidas', 'venir', 'venis', 'desplazamiento', 'kilometros', 'km',
         'gratis', 'gratuita', 'cobrais', 'cita', 'reservar', 'quedar'], 207)
on conflict (id) do update set fuente = excluded.fuente, tema = excluded.tema, titulo = excluded.titulo, texto = excluded.texto,
  palabras_clave = excluded.palabras_clave, orden = excluded.orden, activa = true, actualizado_en = now();

-- Y los del panel, ya.
select public.web_chat_conocimiento_rehacer();
