-- Chat de facturas: base de conocimiento y más precisión.
--
-- Medido con una batería de 145 preguntas comprobadas contra los datos (docs/CHAT-FACTURAS.md): las búsquedas de
-- producto traían líneas de más («portes» → «soporte», «portero»; «gasoil» → «jgo acc» por «goa»; «cerradero» →
-- «cerradura» como si fuera una errata) y, con varias palabras, también las que solo coincidían en parte («goma negra
-- 16» → 194 líneas en vez de 24). Esta migración:
--
--  · chat_sinonimos_oficio: los sinónimos del oficio pasan a una tabla editable (antes, una lista fija en la función).
--    Un término acabado en «*» vale como raíz («lamin*» = laminado, laminar…).
--  · chat_apodos_proveedor: formas de llamar a un proveedor que no salen en su nombre («la gestoría», «la gasolinera»,
--    «el hosting»…).
--  · chat_vocabulario: vocabulario de productos (cada nombre distinto de línea, con nº de líneas, última fecha y último
--    precio), mantenido al día por un disparador. La búsqueda tolerante compara contra él (≈3.600 nombres) en vez de
--    contra todas las líneas (≈9.300) y después recupera las líneas por índice.
--  · Palabras enteras: una palabra corta (hasta 5 letras) solo vale entera o en plural («porte» no es «soporte» ni
--    «portero»); una larga vale como comienzo de palabra («tornillo» no es «destornillador»). Singular y plural cuentan
--    igual («tornillos» = «tornillo», «guantes» = «guante»).
--  · Erratas solo cuando la palabra no existe tal cual en el vocabulario («cerradero» existe, así que no se busca
--    «cerradura»; «tornilos» no existe, así que sí se busca «tornillos»).
--  · Con varias palabras, solo las líneas que coinciden con el máximo de palabras posible («goma negra 16» → las que
--    tienen las tres).
--
-- Vuelta atrás: supabase/rollbacks/20261205000000_chat_base_conocimiento_ROLLBACK.sql

-- ---------------------------------------------------------------------------------------------------------------
-- Sinónimos del oficio (editable)
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.chat_sinonimos_oficio (
  id bigint generated always as identity primary key,
  grupo text not null,
  termino text not null,
  created_at timestamptz not null default now(),
  unique (grupo, termino)
);
comment on table public.chat_sinonimos_oficio is
  'Chat de facturas: términos equivalentes (mismo grupo = sinónimos). Un término acabado en * vale como raíz.';
create index if not exists chat_sinonimos_oficio_termino_idx on public.chat_sinonimos_oficio (termino);
alter table public.chat_sinonimos_oficio enable row level security;

insert into public.chat_sinonimos_oficio (grupo, termino)
select g, t from (values
  ('gasoil', array['gasoil','gasoleo','diesel','goa']),
  ('gasolina', array['gasolina','plomo']),
  ('combustible', array['carburante','combustible']),
  ('laminado', array['laminado','laminada','laminados','laminar','lamin*','stadip']),
  ('templado', array['templado','templada','templados','templar','securit','templ*']),
  ('camara', array['camara','climalit','fsconfort','d.a.','doble acristalamiento']),
  ('espejo', array['espejo','espejos','mirror']),
  ('transporte', array['transporte','portes','porte','envio']),
  ('telefono', array['telefono','telefonia','linea fija','tarifa plana','vegafibra','fibra optica','fibra 1000']),
  ('internet', array['internet','vegafibra','fibra optica','fibra 1000']),
  ('asesoria', array['asesoria','gestoria','asesoramiento']),
  ('junta', array['junta','juntas','goma']),
  ('manilla', array['manilla','manillas','maneta','manivela']),
  ('bisagra', array['bisagra','bisagras','pernio']),
  ('pinza', array['pinza','pinzas','soporte']),
  ('mampara', array['mampara','mamparas','ducha']),
  ('adhesivo', array['adhesivo','pegamento','cola']),
  ('masilla', array['masilla','sellador','sellante']),
  -- Colores en masculino y femenino («silicona negra» = «… negro»).
  ('negro', array['negro','negra']), ('blanco', array['blanco','blanca']), ('rojo', array['rojo','roja']),
  ('amarillo', array['amarillo','amarilla']), ('incoloro', array['incoloro','incolora']), ('oscuro', array['oscuro','oscura'])
) v(g, ts), unnest(ts) t
on conflict (grupo, termino) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- Apodos de proveedor (editable)
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.chat_apodos_proveedor (
  id bigint generated always as identity primary key,
  apodo text not null,
  proveedor_id bigint not null references public.proveedores (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (apodo, proveedor_id)
);
comment on table public.chat_apodos_proveedor is
  'Chat de facturas: otras formas de llamar a un proveedor (sin acentos, en minúsculas): «gestoria», «gasolinera»…';
create index if not exists chat_apodos_proveedor_proveedor_idx on public.chat_apodos_proveedor (proveedor_id);
alter table public.chat_apodos_proveedor enable row level security;

-- Se enlazan por nombre; si un proveedor no existe (otra instalación), simplemente no se añade.
insert into public.chat_apodos_proveedor (apodo, proveedor_id)
select v.apodo, pr.id
  from (values
    ('gestoria', 'imperi12'), ('asesoria', 'imperi12'), ('asesor', 'imperi12'), ('contable', 'imperi12'),
    ('gasolinera', 'b2mobility'), ('combustible', 'b2mobility'), ('tarjeta gasoil', 'b2mobility'),
    ('prevencion', 'aspy'), ('riesgos laborales', 'aspy'), ('reconocimiento medico', 'aspy'), ('medicina del trabajo', 'aspy'),
    ('ruedas', 'neumaticos'), ('taller coche', 'neumaticos'),
    ('hosting', 'axarnet'), ('dominio', 'axarnet'), ('correo', 'axarnet'),
    ('telefono', 'avatel'), ('movil', 'avatel'),
    ('oxigeno', 'air liquide'), ('gases', 'air liquide'), ('botellas de gas', 'air liquide')
  ) v(apodo, patron)
  join public.proveedores pr on public.texto_busqueda_compras(pr.nombre) ~ ('\m' || v.patron)
on conflict (apodo, proveedor_id) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- Vocabulario de productos (precalculado y al día)
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.chat_vocabulario (
  nombre_busqueda text primary key,
  compacto text not null,
  lineas integer not null default 0
);
comment on table public.chat_vocabulario is
  'Chat de facturas: cada nombre distinto de línea de factura (normalizado) con su nº de líneas. Lo mantiene un disparador.';
alter table public.chat_vocabulario enable row level security;

create index if not exists chat_vocabulario_nombre_trgm_idx
  on public.chat_vocabulario using gin (nombre_busqueda extensions.gin_trgm_ops);
create index if not exists chat_vocabulario_compacto_trgm_idx
  on public.chat_vocabulario using gin (compacto extensions.gin_trgm_ops);
-- Para volver del vocabulario a las líneas.
create index if not exists productos_factura_nombre_busqueda_idx
  on public.productos_factura (nombre_busqueda);

insert into public.chat_vocabulario (nombre_busqueda, compacto, lineas)
select nombre_busqueda, public.chat_compacto(nombre_busqueda), count(*)
  from public.productos_factura
 where coalesce(nombre_busqueda, '') <> ''
 group by nombre_busqueda
on conflict (nombre_busqueda) do update set lineas = excluded.lineas, compacto = excluded.compacto;

create or replace function public.chat_vocabulario_sincronizar()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and coalesce(old.nombre_busqueda, '') <> '' then
    update public.chat_vocabulario set lineas = lineas - 1 where nombre_busqueda = old.nombre_busqueda;
    delete from public.chat_vocabulario where nombre_busqueda = old.nombre_busqueda and lineas <= 0;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and coalesce(new.nombre_busqueda, '') <> '' then
    insert into public.chat_vocabulario (nombre_busqueda, compacto, lineas)
    values (new.nombre_busqueda, public.chat_compacto(new.nombre_busqueda), 1)
    on conflict (nombre_busqueda) do update set lineas = public.chat_vocabulario.lineas + 1;
  end if;
  return null;
end;
$$;
revoke all on function public.chat_vocabulario_sincronizar() from public, anon, authenticated;

drop trigger if exists chat_vocabulario_sincronizar on public.productos_factura;
create trigger chat_vocabulario_sincronizar
  after insert or delete or update of nombre on public.productos_factura
  for each row execute function public.chat_vocabulario_sincronizar();

-- ---------------------------------------------------------------------------------------------------------------
-- Normalización
-- ---------------------------------------------------------------------------------------------------------------

-- Palabras útiles de una pregunta (ahora sin unidades): sin acentos, sin palabras de relleno, conservando medidas («4+4», «6/14», «80x3»).
create or replace function public.chat_palabras(p_texto text)
returns text[]
language sql immutable parallel safe
set search_path = public, extensions
as $$
  with p as (select distinct w
    from (select regexp_replace(t, '^[.,/-]+|[.,/-]+$', '', 'g') as w
            from unnest(string_to_array(regexp_replace(public.texto_busqueda_compras(left(coalesce(p_texto, ''), 200)),
                                                       '[^a-z0-9ñ+/.,-]+', ' ', 'g'), ' ')) t) x
   where w <> ''
     and (char_length(w) >= 2 or w ~ '^[0-9bcdfghjknpqrstvwz]$')  -- letras sueltas («t cuadrado»), salvo y/o/e/a/x/m/l
     and w not in ('de','del','la','el','los','las','lo','un','una','unos','unas','y','o','e','en','con','sin','para',
                   'por','al','que','se','mi','me','su','sus','nos','le','les','es','son','hay','tiene','tenemos',
                   'precio','precios','factura','facturas','compra','compras','comprado','comprada','compramos',
                   'ultimo','ultima','ultimos','ultimas','cuanto','cuanta','cuantos','cuantas','cuesta','coste',
                   'costo','vale','pagamos','pagado','proveedor','proveedores',
                   -- Unidades: «5 mm» se busca por la cifra («5mm», «5 mm»).
                   'mm','cm','m','l','ml','kg','gr','ud','uds','unid','litro','litros','euro','euros'))
  -- «vidrio» lo llevan casi todas las líneas: solo cuenta si es la única palabra.
  select coalesce(array_agg(w), '{}') from p
   where not (w in ('vidrio', 'vidrios', 'cristal', 'cristales') and exists (select 1 from p p2 where p2.w not in ('vidrio', 'vidrios', 'cristal', 'cristales')))
$$;

-- La palabra, su singular y sus sinónimos (de la tabla). «tornillos» → {tornillos, tornillo}; «gasoil» → {gasoil,
-- gasoleo, diesel, goa}.
create or replace function public.chat_sinonimos(p_palabra text)
returns text[]
language sql stable parallel safe
set search_path = public
as $$
  with formas0 as (
    select p_palabra as w
    union select left(p_palabra, -1) where p_palabra ~ '^[a-zñ]{5,}s$'
    union select left(p_palabra, -2) where p_palabra ~ '^[a-zñ]{4,}[rlndzjy]es$'
  ),
  -- Participios en masculino y femenino: «templada» = «templado», «lacados» = «lacada».
  formas as (
    select w from formas0
    union select left(w, -1) || case right(w, 1) when 'a' then 'o' else 'a' end from formas0 where w ~ '^[a-zñ]{2,}[ai]d[ao]$'
  )
  select array_agg(distinct t)
    from (select w as t from formas
          union
          select s2.termino from public.chat_sinonimos_oficio s1
            join public.chat_sinonimos_oficio s2 on s2.grupo = s1.grupo
           where s1.termino in (select w from formas) or s1.termino in (select w || '*' from formas)) x
$$;

-- Regex de una palabra con sus sinónimos. Palabras cortas (hasta 5 letras), enteras o en plural; largas, como comienzo
-- de palabra; «raíz*», como comienzo; cifras, sin otra cifra al lado («8» no es «28»).
create or replace function public.chat_regex_palabra(p_palabra text, p_compacta boolean default false)
returns text
language sql stable parallel safe
set search_path = public, extensions
as $$
  select '(' || string_agg(
           case
             when p_compacta then e
             when a ~ '\*$' then '\m' || regexp_replace(left(a, -1), '([^a-z0-9ñ])', '\\\1', 'g')
             when a ~ '^[a-zñ]{1,5}$' then '\m' || a || '(s|es)?\M'
             when a ~ '^[a-zñ]+$' then '\m' || a
             else case when a ~ '^[0-9]' then '(^|[^0-9])' when a ~ '^[a-zñ]' then '\m' else '' end || e
                  || case when a ~ '[0-9]$' then '($|[^0-9])' else '' end
           end, '|') || ')'
    from (select regexp_replace(case when p_compacta then public.chat_compacto(a) else a end, '([^a-z0-9ñ])', '\\\1', 'g') as e, a
            from unnest(public.chat_sinonimos(p_palabra)) a) s
   where e <> ''
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Coincidencias
-- ---------------------------------------------------------------------------------------------------------------

-- Proveedores que encajan con un nombre aproximado o un apodo. Si uno destaca, solo ese; si varios empatan, todos.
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
                    -- Apodos («la gestoría», «la gasolinera»): la pregunta los contiene enteros.
                    case when exists (select 1 from public.chat_apodos_proveedor ap
                                       where ap.proveedor_id = pr.id
                                         and (' ' || q.t || ' ') like '% ' || public.chat_nombre_proveedor(ap.apodo) || ' %')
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

-- Líneas de factura que encajan con unas palabras (tolerante) y/o un patrón regex. Compara contra el vocabulario y
-- devuelve solo las que coinciden con el máximo de palabras posible.
create or replace function public.chat_lineas_coincidentes(p_texto text, p_patron text default null)
returns table (linea_id bigint, coinciden integer, palabras integer, parecido real)
language sql stable
set search_path = public, extensions
as $$
  with pal0 as (
    select w, public.chat_regex_palabra(w) as re, public.chat_regex_palabra(w, true) as rec,
           -- Sin espacios ni puntos solo para medidas y códigos («80 x 3» = «80x3», «4+4»).
           w ~ '[0-9]|[^a-z0-9ñ]' as compacta
      from unnest(public.chat_palabras(p_texto)) w
  ),
  -- Erratas solo si la palabra no aparece tal cual (ni un sinónimo) en ningún producto.
  pal as (
    select pal0.*,
           (char_length(w) >= 4 and w !~ '[0-9]'
            and not exists (select 1 from public.chat_vocabulario v where v.nombre_busqueda ~ pal0.re)) as difusa
      from pal0
  ),
  n as (select count(*)::int as n from pal),
  pat as (select nullif(btrim(extensions.unaccent('extensions.unaccent'::regdictionary, left(coalesce(p_patron, ''), 120))), '') as re),
  cand as (
    select x.nb
      from pal cross join lateral (
        select v.nombre_busqueda as nb from public.chat_vocabulario v where v.nombre_busqueda ~ pal.re
        union
        select v.nombre_busqueda from public.chat_vocabulario v where pal.compacta and v.compacto ~ pal.rec
        union
        select v.nombre_busqueda from public.chat_vocabulario v
         where pal.difusa and extensions.word_similarity(pal.w, v.nombre_busqueda) >= 0.3
      ) x
    union
    select v.nombre_busqueda from public.chat_vocabulario v, pat, n
     where n.n = 0 and pat.re is not null and v.nombre_busqueda ~* pat.re
  ),
  sc as (
    select c.nb,
           (select count(*) from pal
             where c.nb ~ pal.re
                or (pal.compacta and public.chat_compacto(c.nb) ~ pal.rec)
                or (pal.difusa and public.chat_palabra_parecida(pal.w, c.nb)))::int as coinciden,
           -- Exacta (o sinónimo) = 1; parecida = 0,7; si no, lo que se parezca por trigramas.
           coalesce((select avg(case when c.nb ~ pal.re or (pal.compacta and public.chat_compacto(c.nb) ~ pal.rec) then 1
                                     when pal.difusa and public.chat_palabra_parecida(pal.w, c.nb) then 0.7
                                     else extensions.word_similarity(pal.w, c.nb) * 0.5 end) from pal), 1)::real as parecido
      from cand c
  ),
  ok as (select sc.* from sc, pat where pat.re is null or sc.nb ~* pat.re),
  -- Las que coinciden con más palabras, siempre que sean al menos la mitad (la respuesta dice cuántas, p. ej. «2/3»).
  mejor as (select coalesce(max(coinciden), 0) as m from ok)
  select l.id, ok.coinciden, n.n, ok.parecido
    from ok cross join n cross join mejor
    join public.productos_factura l on l.nombre_busqueda = ok.nb
   where n.n = 0 or (ok.coinciden = mejor.m and ok.coinciden >= greatest(1, ceil(n.n * 0.5)))
$$;

-- Resúmenes: igual que antes, pero el «último precio» desempata por factura y línea (dos compras el mismo día).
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
           l.cantidad, l.unidad, l.precio_unitario, l.total, l.id as lid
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
           (array_agg(precio_unitario order by fecha desc, fid desc, lid desc) filter (where precio_unitario is not null))[1] as ultimo_precio,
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

-- Permisos: solo la Edge Function (service_role); las tablas, también editables desde el panel por el personal con
-- permiso de Facturas en una versión futura (de momento, por SQL).
revoke all on function public.chat_proveedores_coinciden(text) from public, anon, authenticated;
revoke all on function public.chat_lineas_coincidentes(text, text) from public, anon, authenticated;
revoke all on function public.chat_resumen_facturas(text, text, text, text, date, date, integer) from public, anon, authenticated;
grant execute on function public.chat_proveedores_coinciden(text) to service_role;
grant execute on function public.chat_lineas_coincidentes(text, text) to service_role;
grant execute on function public.chat_resumen_facturas(text, text, text, text, date, date, integer) to service_role;
revoke all on table public.chat_sinonimos_oficio, public.chat_apodos_proveedor, public.chat_vocabulario from anon, authenticated;
grant select, insert, update, delete on table public.chat_sinonimos_oficio, public.chat_apodos_proveedor, public.chat_vocabulario to service_role;
