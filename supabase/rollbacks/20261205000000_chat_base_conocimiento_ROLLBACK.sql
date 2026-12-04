-- Vuelta atrás de 20261205000000_chat_base_conocimiento.sql: quita la base de conocimiento (sinónimos editables, apodos de
-- proveedor, vocabulario y su disparador) y deja las funciones del chat como en 20261204200000_chat_facturas_inteligente.
drop trigger if exists chat_vocabulario_sincronizar on public.productos_factura;
drop function if exists public.chat_vocabulario_sincronizar();
drop index if exists public.productos_factura_nombre_busqueda_idx;

-- chat_sinonimos vuelve a ser inmutable: hay que recrearla (y chat_regex_palabra) antes de borrar la tabla.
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

drop table if exists public.chat_vocabulario;
drop table if exists public.chat_apodos_proveedor;
drop table if exists public.chat_sinonimos_oficio;

revoke all on function public.chat_proveedores_coinciden(text) from public, anon, authenticated;
revoke all on function public.chat_lineas_coincidentes(text, text) from public, anon, authenticated;
grant execute on function public.chat_proveedores_coinciden(text) to service_role;
grant execute on function public.chat_lineas_coincidentes(text, text) to service_role;
