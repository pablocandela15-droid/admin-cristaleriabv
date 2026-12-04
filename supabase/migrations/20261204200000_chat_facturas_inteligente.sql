-- Chat de facturas «inteligente» (04/12/2026)
--
-- Hasta ahora el chat solo tenía chat_buscar_facturas: líneas de factura donde aparecían TODAS las palabras tal cual
-- (sin erratas, plurales ni sinónimos), el proveedor como subcadena exacta («Hierros Játiva SL» no encontraba
-- «HIERROS JÁTIVA, S.L.») y un tope de 40 filas, así que no podía sumar ni contar. Esta migración añade:
--
--  · Búsqueda tolerante de productos (chat_lineas_coincidentes): cada palabra vale si aparece tal cual, sin espacios ni
--    puntos («80x3» = «80 x 3»), por sinónimo del oficio (gasoil = diésel = GOA, laminado = laminar, templado =
--    securit, cámara = FSConfort/Climalit…) o parecida por trigramas (erratas y plurales: «sikicona», «maparas»,
--    «tornillos»). Basta con que coincidan 3 de cada 5 palabras; las de relleno («de», «para», «precio»…) no cuentan.
--    Admite además un patrón regex (p_patron, sin distinguir mayúsculas).
--  · Proveedores aproximados (chat_proveedores_coinciden): sin S.L./S.A., puntos ni acentos, con erratas («aramr»,
--    «f sola», «herrajes elx»). Si uno destaca, solo ese; si empatan («hierros»), todos.
--  · chat_buscar_lineas: líneas con esos filtros + precio y orden (relevancia, reciente, antiguo, precio…).
--  · chat_buscar_documentos: facturas enteras (cabecera), también las que no tienen líneas: por número, importe,
--    proveedor, fechas, producto o estado (sin verificar, con alertas), con orden.
--  · chat_resumen_facturas: totales y cuentas en la base de datos (sin tope de filas), agrupados por proveedor, mes,
--    trimestre, año o producto, con fila TOTAL; con producto, cantidades y precio medio, mínimo, máximo y último.
--  · chat_buscar_proveedores: candidatos de proveedor con nº de facturas, gasto y fechas (o los que más gasto tienen).
--  · Índices de trigramas (GIN pg_trgm) para que todo lo anterior use índice: nombre de línea, nombre compacto,
--    número de factura y nombre de proveedor; y (proveedor_id, fecha) e importe en facturas.
--  · chat_buscar_facturas se mantiene (misma firma) y ahora usa la búsqueda nueva.
--
-- Todo solo para service_role (la Edge Function proyectos-chat comprueba antes «Ver» en Proyectos o Facturas),
-- salvo las funciones inmutables de normalización, que usan los índices y pueden ejecutarse al insertar.
-- Vuelta atrás: supabase/rollbacks/20261204200000_chat_facturas_inteligente_ROLLBACK.sql

-- Distancia de edición (levenshtein) para las erratas: «sikicona» → «silicona», «maparas» → «mampara».
create extension if not exists fuzzystrmatch with schema extensions;

-- ---------------------------------------------------------------------------------------------------------------
-- Normalización
-- ---------------------------------------------------------------------------------------------------------------

-- Texto sin acentos, en minúsculas y sin nada que no sea letra, cifra o «+»: «80 x 3» → «80x3», «F.SOLA» → «fsola».
create or replace function public.chat_compacto(p_texto text)
returns text
language sql immutable parallel safe
set search_path = public, extensions
as $$ select regexp_replace(public.texto_busqueda_compras(p_texto), '[^a-z0-9ñ+]+', '', 'g') $$;

-- Nombre de proveedor sin forma jurídica ni signos: «HIERROS JÁTIVA, S.L.» → «hierros jativa».
create or replace function public.chat_nombre_proveedor(p_texto text)
returns text
language sql immutable parallel safe
set search_path = public, extensions
as $$
  select btrim(regexp_replace(
           regexp_replace(' ' || regexp_replace(replace(public.texto_busqueda_compras(p_texto), '.', ''), '[^a-z0-9ñ]+', ' ', 'g') || ' ',
                          ' (sl|sa|slu|sll|sls|sau|slne|scoop|scoopv|coop|cv|gmbh|sc|cb|unipersonal)(?= )', ' ', 'g'),
           '\s+', ' ', 'g'))
$$;

-- Sinónimos del oficio y del gasto habitual. Devuelve siempre la palabra y sus equivalentes.
create or replace function public.chat_sinonimos(p_palabra text)
returns text[]
language sql immutable parallel safe
set search_path = public
as $$
  select coalesce(
    (select g from (values
       (array['gasoil','gasoleo','diesel','goa']),
       (array['gasolina','plomo']),
       (array['carburante','combustible','diesel','plomo','goa']),
       (array['laminado','laminada','laminados','laminar','lamin','stadip']),
       (array['templado','templada','templados','securit','templ']),
       (array['camara','climalit','fsconfort','d.a.','doble acristalamiento']),
       (array['espejo','espejos','mirror']),
       (array['transporte','portes','porte','envio']),
       (array['telefono','telefonia','linea fija','tarifa plana','vegafibra','fibra optica','fibra 1000']),
       (array['internet','vegafibra','fibra optica','fibra 1000']),
       (array['asesoria','gestoria','asesoramiento']),
       (array['junta','juntas','goma']),
       (array['manilla','manillas','maneta','manivela']),
       (array['bisagra','bisagras','pernio']),
       (array['pinza','pinzas','soporte']),
       (array['mampara','mamparas','ducha'])
     ) v(g)
     where p_palabra = any (g)
     limit 1),
    array[p_palabra])
$$;

-- Palabras útiles de una pregunta: sin acentos, sin palabras de relleno, conservando medidas («4+4», «6/14», «80x3»).
create or replace function public.chat_palabras(p_texto text)
returns text[]
language sql immutable parallel safe
set search_path = public, extensions
as $$
  select coalesce(array_agg(distinct w), '{}')
    from (select regexp_replace(t, '^[.,/-]+|[.,/-]+$', '', 'g') as w
            from unnest(string_to_array(regexp_replace(public.texto_busqueda_compras(left(coalesce(p_texto, ''), 200)),
                                                       '[^a-z0-9ñ+/.,-]+', ' ', 'g'), ' ')) t) x
   where w <> ''
     and (char_length(w) >= 2 or w ~ '^[0-9]$')
     and w not in ('de','del','la','el','los','las','lo','un','una','unos','unas','y','o','e','en','con','sin','para',
                   'por','al','que','se','mi','me','su','sus','nos','le','les','es','son','hay','tiene','tenemos',
                   'precio','precios','factura','facturas','compra','compras','comprado','comprada','compramos',
                   'ultimo','ultima','ultimos','ultimas','cuanto','cuanta','cuantos','cuantas','cuesta','coste',
                   'costo','vale','pagamos','pagado','proveedor','proveedores')
$$;

-- Regex de una palabra con sus sinónimos (literal, escapado). Las cifras sueltas no valen dentro de otra cifra: «8» no es «28».
create or replace function public.chat_regex_palabra(p_palabra text, p_compacta boolean default false)
returns text
language sql immutable parallel safe
set search_path = public, extensions
as $$
  select '(' || string_agg(case when a ~ '^[0-9]+([.,][0-9]+)?$' then '(^|[^0-9])' || e || '($|[^0-9])' else e end, '|') || ')'
    from (select regexp_replace(case when p_compacta then public.chat_compacto(a) else a end, '([^a-z0-9ñ])', '\\\1', 'g') as e, a
            from unnest(public.chat_sinonimos(p_palabra)) a) s
   where e <> ''
$$;

-- ¿Alguna palabra del texto se parece a esta (errata, plural, género)? Hasta 1 letra de diferencia en palabras de
-- 4-5 letras y 2 en las de 6 o más. Solo para palabras sin cifras.
create or replace function public.chat_palabra_parecida(p_palabra text, p_texto text)
returns boolean
language sql immutable parallel safe
set search_path = public, extensions
as $$
  select exists (
    select 1 from regexp_split_to_table(coalesce(p_texto, ''), '[^a-z0-9ñ]+') t
     where char_length(t) >= 3 and abs(char_length(t) - char_length(p_palabra)) <= 2
       and extensions.levenshtein(p_palabra, t) <= case when char_length(p_palabra) >= 6 then 2 else 1 end)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Índices
-- ---------------------------------------------------------------------------------------------------------------
create index if not exists productos_factura_nombre_trgm_idx
  on public.productos_factura using gin (nombre_busqueda extensions.gin_trgm_ops);
create index if not exists productos_factura_compacto_trgm_idx
  on public.productos_factura using gin (public.chat_compacto(nombre_busqueda) extensions.gin_trgm_ops);
create index if not exists facturas_numero_compacto_trgm_idx
  on public.facturas using gin (public.chat_compacto(numero_documento) extensions.gin_trgm_ops);
create index if not exists facturas_proveedor_fecha_idx
  on public.facturas (proveedor_id, fecha desc);
create index if not exists facturas_total_idx
  on public.facturas (total);
create index if not exists proveedores_nombre_chat_trgm_idx
  on public.proveedores using gin (public.chat_nombre_proveedor(nombre) extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------------------------------------------------
-- Coincidencias
-- ---------------------------------------------------------------------------------------------------------------

-- Proveedores que encajan con un nombre aproximado. Si uno destaca, solo ese; si varios empatan, todos.
create or replace function public.chat_proveedores_coinciden(p_texto text)
returns table (proveedor_id bigint, nombre text, parecido real)
language sql stable
set search_path = public, extensions
as $$
  with q as (
    select public.chat_nombre_proveedor(left(coalesce(p_texto, ''), 120)) as t,
           public.chat_compacto(public.chat_nombre_proveedor(left(coalesce(p_texto, ''), 120))) as c
  ),
  cand as (
    select pr.id, coalesce(pr.nombre_comercial, pr.nombre)::text as nombre,
           greatest(extensions.word_similarity(q.t, public.chat_nombre_proveedor(pr.nombre)),
                    extensions.word_similarity(q.t, public.chat_nombre_proveedor(coalesce(pr.nombre_comercial, ''))),
                    case when char_length(q.c) >= 3
                              and (public.chat_compacto(pr.nombre) like '%' || q.c || '%'
                                   or public.chat_compacto(coalesce(pr.nombre_comercial, '')) like '%' || q.c || '%')
                         then 1 else 0 end,
                    -- Otras formas en que aparece en los documentos (proveedores_alias).
                    (select max(extensions.word_similarity(q.t, public.chat_nombre_proveedor(a.texto_original)))
                       from public.proveedores_alias a where a.proveedor_id = pr.id and a.texto_original is not null))::real as parecido
      from public.proveedores pr, q
     where q.t <> ''
  )
  select id, nombre, parecido
    from cand
   where parecido >= 0.5 and parecido >= (select max(parecido) from cand) - 0.12
$$;

-- Líneas de factura que encajan con unas palabras (tolerante) y/o un patrón regex.
create or replace function public.chat_lineas_coincidentes(p_texto text, p_patron text default null)
returns table (linea_id bigint, coinciden integer, palabras integer, parecido real)
language sql stable
set search_path = public, extensions
as $$
  with pal as (
    select w, public.chat_regex_palabra(w) as re, public.chat_regex_palabra(w, true) as rec,
           (char_length(w) >= 4 and w !~ '[0-9]') as difusa
      from unnest(public.chat_palabras(p_texto)) w
  ),
  n as (select count(*)::int as n from pal),
  pat as (select nullif(btrim(extensions.unaccent('extensions.unaccent'::regdictionary, left(coalesce(p_patron, ''), 120))), '') as re),
  -- Candidatas: las que contienen la palabra o un sinónimo (con índice de trigramas) y, para las erratas, las que se
  -- le parecen por trigramas (Supabase no deja bajar pg_trgm.word_similarity_threshold en una función, así que esta
  -- parte compara sin índice: con miles de líneas son milisegundos).
  cand as (
    select x.id
      from pal cross join lateral (
        select l.id from public.productos_factura l where l.nombre_busqueda ~ pal.re
        union
        select l.id from public.productos_factura l where public.chat_compacto(l.nombre_busqueda) ~ pal.rec
        union
        select l.id from public.productos_factura l
         where pal.difusa and extensions.word_similarity(pal.w, l.nombre_busqueda) >= 0.3
      ) x
    union
    select l.id from public.productos_factura l, pat, n
     where n.n = 0 and pat.re is not null and l.nombre_busqueda ~* pat.re
  ),
  sc as (
    select l.id, l.nombre_busqueda as nb,
           (select count(*) from pal
             where l.nombre_busqueda ~ pal.re
                or public.chat_compacto(l.nombre_busqueda) ~ pal.rec
                or (pal.difusa and public.chat_palabra_parecida(pal.w, l.nombre_busqueda)))::int as coinciden,
           -- Exacta (o sinónimo) = 1; parecida = 0,7; si no, lo que se parezca por trigramas.
           coalesce((select avg(case when l.nombre_busqueda ~ pal.re or public.chat_compacto(l.nombre_busqueda) ~ pal.rec then 1
                                     when pal.difusa and public.chat_palabra_parecida(pal.w, l.nombre_busqueda) then 0.7
                                     else extensions.word_similarity(pal.w, l.nombre_busqueda) * 0.5 end) from pal), 1)::real as parecido
      from cand c join public.productos_factura l on l.id = c.id
  ),
  -- Basta con 3 de cada 5 palabras. Si así no sale nada, las que tengan al menos la mitad (la respuesta dice
  -- cuántas coinciden, p. ej. «1/2», para que la IA lo explique).
  ok as (select sc.*, pat.re as patron from sc, pat where pat.re is null or sc.nb ~* pat.re),
  umbral as (select case when exists (select 1 from ok, n where ok.coinciden >= ceil(n.n * 0.6)) then ceil(n.n * 0.6)
                         else greatest(1, ceil(n.n * 0.5)) end as u
               from n)
  select ok.id, ok.coinciden, n.n, ok.parecido
    from ok, n, umbral
   where ok.coinciden >= umbral.u
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Herramientas del chat
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.chat_buscar_lineas(p_texto text default null, p_patron text default null, p_proveedor text default null,
                                                     p_desde date default null, p_hasta date default null,
                                                     p_precio_min numeric default null, p_precio_max numeric default null,
                                                     p_orden text default 'relevancia', p_n integer default 40)
returns table (factura_id bigint, fecha date, proveedor text, numero text, producto text, cantidad numeric, unidad text,
               precio_unitario numeric, descuento_pct numeric, total_linea numeric, total_factura numeric, coincidencia text)
language sql stable
set search_path = public, extensions
as $$
  with opc as (
    select cardinality(public.chat_palabras(p_texto)) > 0 or nullif(btrim(coalesce(p_patron, '')), '') is not null as hay_producto,
           nullif(btrim(coalesce(p_proveedor, '')), '') is not null as hay_proveedor
  ),
  m as (select * from public.chat_lineas_coincidentes(p_texto, p_patron) where (select hay_producto from opc)),
  prov as (select proveedor_id from public.chat_proveedores_coinciden(p_proveedor) where (select hay_proveedor from opc))
  select f.id, f.fecha, coalesce(pr.nombre_comercial, pr.nombre, f.proveedor)::text, f.numero_documento::text, l.nombre::text,
         l.cantidad, l.unidad::text, l.precio_unitario, l.descuento_pct, l.total, f.total,
         case when m.linea_id is not null and m.palabras > 0 then m.coinciden || '/' || m.palabras end
    from public.productos_factura l
    join public.facturas f on f.id = l.factura_id
    left join public.proveedores pr on pr.id = f.proveedor_id
    left join m on m.linea_id = l.id
    cross join opc
   where (not opc.hay_producto or m.linea_id is not null)
     and (not opc.hay_proveedor
          or f.proveedor_id in (select proveedor_id from prov)
          or (f.proveedor_id is null
              and extensions.word_similarity(public.chat_nombre_proveedor(p_proveedor), public.chat_nombre_proveedor(f.proveedor)) >= 0.6))
     and (p_desde is null or f.fecha >= p_desde)
     and (p_hasta is null or f.fecha <= p_hasta)
     and (p_precio_min is null or l.precio_unitario >= p_precio_min)
     and (p_precio_max is null or l.precio_unitario <= p_precio_max)
   order by
     m.coinciden desc nulls last,  -- siempre primero las que encajan con más palabras; luego el orden pedido
     case when p_orden = 'precio_alto' then l.precio_unitario end desc nulls last,
     case when p_orden = 'precio_bajo' then l.precio_unitario end asc nulls last,
     case when p_orden = 'importe_alto' then l.total end desc nulls last,
     case when p_orden = 'antiguo' then f.fecha end asc,
     case when coalesce(p_orden, 'relevancia') not in ('reciente', 'antiguo', 'precio_alto', 'precio_bajo', 'importe_alto') then m.parecido end desc nulls last,
     f.fecha desc, f.id desc, l.orden nulls last, l.id
   limit least(greatest(coalesce(p_n, 40), 1), 100)
$$;

-- Compatibilidad: misma firma de siempre, ahora con la búsqueda tolerante.
create or replace function public.chat_buscar_facturas(p_texto text default null, p_proveedor text default null,
                                                       p_desde date default null, p_hasta date default null, p_n integer default 40)
returns table (factura_id bigint, fecha date, proveedor text, numero text, producto text, cantidad numeric, unidad text,
               precio_unitario numeric, descuento_pct numeric, total_linea numeric, total_factura numeric)
language sql stable
set search_path = public, extensions
as $$
  select b.factura_id, b.fecha, b.proveedor, b.numero, b.producto, b.cantidad, b.unidad, b.precio_unitario, b.descuento_pct,
         b.total_linea, b.total_factura
    from public.chat_buscar_lineas(p_texto, null, p_proveedor, p_desde, p_hasta, null, null, 'relevancia', p_n) b
$$;

-- Facturas enteras (cabecera), también las que no tienen líneas.
create or replace function public.chat_buscar_documentos(p_proveedor text default null, p_desde date default null, p_hasta date default null,
                                                         p_numero text default null, p_importe_min numeric default null,
                                                         p_importe_max numeric default null, p_producto text default null,
                                                         p_estado text default null, p_orden text default 'reciente', p_n integer default 30)
returns table (factura_id bigint, fecha date, proveedor text, cif text, numero text, base numeric, iva numeric, total numeric,
               retencion_irpf numeric, verificada boolean, alertas integer, lineas integer, resumen text)
language sql stable
set search_path = public, extensions
as $$
  with opc as (
    select cardinality(public.chat_palabras(p_producto)) > 0 as hay_producto,
           nullif(btrim(coalesce(p_proveedor, '')), '') is not null as hay_proveedor,
           public.chat_compacto(p_numero) as num
  ),
  m as (select distinct l.factura_id
          from public.chat_lineas_coincidentes(p_producto, null) c
          join public.productos_factura l on l.id = c.linea_id
         where (select hay_producto from opc)),
  prov as (select proveedor_id from public.chat_proveedores_coinciden(p_proveedor) where (select hay_proveedor from opc))
  select f.id, f.fecha, coalesce(pr.nombre_comercial, pr.nombre, f.proveedor)::text, coalesce(f.cif, pr.cif)::text,
         f.numero_documento::text, f.subtotal, f.iva, f.total, f.retencion_irpf, coalesce(f.verificada, false),
         coalesce(jsonb_array_length(case when jsonb_typeof(f.alertas_validacion) = 'array' then f.alertas_validacion end), 0),
         (select count(*)::int from public.productos_factura l where l.factura_id = f.id),
         (select left(string_agg(l.nombre, ' · ' order by l.orden nulls last, l.id), 300)
            from (select l2.nombre, l2.orden, l2.id from public.productos_factura l2 where l2.factura_id = f.id
                   order by l2.orden nulls last, l2.id limit 4) l)
    from public.facturas f
    left join public.proveedores pr on pr.id = f.proveedor_id
    cross join opc
   where (not opc.hay_producto or f.id in (select factura_id from m))
     and (not opc.hay_proveedor
          or f.proveedor_id in (select proveedor_id from prov)
          or (f.proveedor_id is null
              and extensions.word_similarity(public.chat_nombre_proveedor(p_proveedor), public.chat_nombre_proveedor(f.proveedor)) >= 0.6))
     and (opc.num = '' or public.chat_compacto(f.numero_documento) like '%' || opc.num || '%')
     and (p_desde is null or f.fecha >= p_desde)
     and (p_hasta is null or f.fecha <= p_hasta)
     and (p_importe_min is null or f.total >= p_importe_min)
     and (p_importe_max is null or f.total <= p_importe_max)
     and (p_estado is null
          or (p_estado = 'sin_verificar' and f.verificada is not true)
          or (p_estado = 'verificadas' and f.verificada is true)
          or (p_estado = 'con_alertas' and jsonb_typeof(f.alertas_validacion) = 'array' and jsonb_array_length(f.alertas_validacion) > 0))
   order by
     case when p_orden = 'importe_alto' then f.total end desc nulls last,
     case when p_orden = 'importe_bajo' then f.total end asc nulls last,
     case when p_orden = 'antiguo' then f.fecha end asc,
     f.fecha desc, f.id desc
   limit least(greatest(coalesce(p_n, 30), 1), 100)
$$;

-- Totales y cuentas, con fila TOTAL. Con producto/patrón suma líneas (cantidades y precios); sin él, facturas enteras.
create or replace function public.chat_resumen_facturas(p_agrupar text default 'ninguno', p_proveedor text default null,
                                                        p_producto text default null, p_patron text default null,
                                                        p_desde date default null, p_hasta date default null, p_n integer default 24)
returns table (grupo text, facturas integer, lineas integer, base numeric, iva numeric, total numeric, cantidad numeric,
               unidad text, precio_medio numeric, precio_min numeric, precio_max numeric, ultimo_precio numeric,
               primera date, ultima date)
language sql stable
set search_path = public, extensions
as $$
  with opc as (
    select cardinality(public.chat_palabras(p_producto)) > 0 or nullif(btrim(coalesce(p_patron, '')), '') is not null as hay_producto,
           nullif(btrim(coalesce(p_proveedor, '')), '') is not null as hay_proveedor,
           coalesce(p_agrupar, 'ninguno') as g
  ),
  prov as (select proveedor_id from public.chat_proveedores_coinciden(p_proveedor) where (select hay_proveedor from opc)),
  fac as (
    select f.*, coalesce(pr.nombre_comercial, pr.nombre, f.proveedor)::text as prov_nombre
      from public.facturas f
      left join public.proveedores pr on pr.id = f.proveedor_id
      cross join opc
     where (not opc.hay_proveedor
            or f.proveedor_id in (select proveedor_id from prov)
            or (f.proveedor_id is null
                and extensions.word_similarity(public.chat_nombre_proveedor(p_proveedor), public.chat_nombre_proveedor(f.proveedor)) >= 0.6))
       and (p_desde is null or f.fecha >= p_desde)
       and (p_hasta is null or f.fecha <= p_hasta)
  ),
  clave as (
    select f.id,
           case (select g from opc)
             when 'proveedor' then f.prov_nombre
             when 'mes' then to_char(f.fecha, 'YYYY-MM')
             when 'trimestre' then to_char(f.fecha, 'YYYY') || '-T' || to_char(f.fecha, 'Q')
             when 'anio' then to_char(f.fecha, 'YYYY')
             else 'TOTAL'
           end as k
      from fac f
  ),
  lin as (
    select f.id as fid, f.fecha, case when (select g from opc) = 'producto' then l.nombre_busqueda else c.k end as k,
           l.cantidad, l.unidad, l.precio_unitario, l.total
      from public.chat_lineas_coincidentes(p_producto, p_patron) m
      join public.productos_factura l on l.id = m.linea_id
      join fac f on f.id = l.factura_id
      join clave c on c.id = f.id
     where (select hay_producto from opc)
  ),
  res_lin as (
    select case when grouping(k) = 1 then 'TOTAL' else k end as grupo, grouping(k) as es_total,
           count(distinct fid)::int as facturas, count(*)::int as lineas, round(sum(total), 2) as base, null::numeric as iva,
           null::numeric as total, round(sum(cantidad), 3) as cantidad, mode() within group (order by unidad)::text as unidad,
           round(avg(precio_unitario), 4) as precio_medio, min(precio_unitario) as precio_min, max(precio_unitario) as precio_max,
           (array_agg(precio_unitario order by fecha desc) filter (where precio_unitario is not null))[1] as ultimo_precio,
           min(fecha) as primera, max(fecha) as ultima
      from lin
     group by grouping sets ((k), ())
    having count(*) > 0
  ),
  res_fac as (
    select case when grouping(c.k) = 1 then 'TOTAL' else c.k end as grupo, grouping(c.k) as es_total,
           count(*)::int as facturas, null::int as lineas, round(sum(f.subtotal), 2) as base, round(sum(f.iva), 2) as iva,
           round(sum(f.total), 2) as total, null::numeric as cantidad, null::text as unidad, null::numeric as precio_medio,
           null::numeric as precio_min, null::numeric as precio_max, null::numeric as ultimo_precio,
           min(f.fecha) as primera, max(f.fecha) as ultima
      from fac f join clave c on c.id = f.id
     where not (select hay_producto from opc)
     group by grouping sets ((c.k), ())
    having count(*) > 0
  ),
  todo as (select * from res_lin union all select * from res_fac)
  select grupo, facturas, lineas, base, iva, total, cantidad, unidad, precio_medio, precio_min, precio_max, ultimo_precio, primera, ultima
    from todo
   where not (es_total = 0 and grupo = 'TOTAL' and (select g from opc) not in ('proveedor', 'producto'))
   order by es_total desc,
            case when (select g from opc) in ('mes', 'trimestre', 'anio') then grupo end desc,
            coalesce(total, base) desc nulls last, grupo
   limit least(greatest(coalesce(p_n, 24), 1), 60) + 1
$$;

-- Proveedores candidatos (nombre aproximado) con su actividad; sin texto, los de más gasto.
create or replace function public.chat_buscar_proveedores(p_texto text default null, p_n integer default 10)
returns table (proveedor text, nombre_fiscal text, cif text, categoria text, parecido real, facturas integer, total numeric,
               primera date, ultima date)
language sql stable
set search_path = public, extensions
as $$
  with c as (
    select proveedor_id, parecido from public.chat_proveedores_coinciden(p_texto)
     where nullif(btrim(coalesce(p_texto, '')), '') is not null
  )
  select coalesce(pr.nombre_comercial, pr.nombre)::text, pr.nombre::text, pr.cif::text, pr.categoria::text, c.parecido,
         count(f.id)::int, round(sum(f.total), 2), min(f.fecha), max(f.fecha)
    from public.proveedores pr
    left join c on c.proveedor_id = pr.id
    left join public.facturas f on f.proveedor_id = pr.id
   where nullif(btrim(coalesce(p_texto, '')), '') is null or c.proveedor_id is not null
   group by pr.id, c.parecido
   order by c.parecido desc nulls last, sum(f.total) desc nulls last
   limit least(greatest(coalesce(p_n, 10), 1), 40)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Permisos: las búsquedas, solo service_role. Las de normalización quedan con el permiso por defecto (las usan los
-- índices al insertar líneas, facturas y proveedores).
-- ---------------------------------------------------------------------------------------------------------------
revoke all on function public.chat_proveedores_coinciden(text) from public, anon, authenticated;
revoke all on function public.chat_lineas_coincidentes(text, text) from public, anon, authenticated;
revoke all on function public.chat_buscar_lineas(text, text, text, date, date, numeric, numeric, text, integer) from public, anon, authenticated;
revoke all on function public.chat_buscar_facturas(text, text, date, date, integer) from public, anon, authenticated;
revoke all on function public.chat_buscar_documentos(text, date, date, text, numeric, numeric, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.chat_resumen_facturas(text, text, text, text, date, date, integer) from public, anon, authenticated;
revoke all on function public.chat_buscar_proveedores(text, integer) from public, anon, authenticated;
grant execute on function public.chat_proveedores_coinciden(text) to service_role;
grant execute on function public.chat_lineas_coincidentes(text, text) to service_role;
grant execute on function public.chat_buscar_lineas(text, text, text, date, date, numeric, numeric, text, integer) to service_role;
grant execute on function public.chat_buscar_facturas(text, text, date, date, integer) to service_role;
grant execute on function public.chat_buscar_documentos(text, date, date, text, numeric, numeric, text, text, text, integer) to service_role;
grant execute on function public.chat_resumen_facturas(text, text, text, text, date, date, integer) to service_role;
grant execute on function public.chat_buscar_proveedores(text, integer) to service_role;

update public.ia_funciones
   set descripcion = 'Chat de facturas y proyectos (Proyectos › Chat): catálogos, líneas y facturas de proveedores (búsqueda tolerante '
                     'a erratas, sinónimos y regex), resúmenes y totales, proveedores aproximados y proyectos. '
                     'Hasta 8 llamadas de chat por pregunta. Clave OPENAI_API_KEY_CHAT.'
 where funcion = 'chat-facturas';
