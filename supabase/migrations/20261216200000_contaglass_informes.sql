-- ============================================================================
--  ContaGlass: informes como los de ContaSOL (menú «Asientos / IVA › Informes»)
-- ----------------------------------------------------------------------------
--  Solo lectura: funciones nuevas, sin tablas ni cambios de datos. Todas exigen
--  «Ver» en la sección «contabilidad» (conta_exigir_lectura).
--
--   · conta_tipos_asientos: de qué tipo es cada asiento de un ejercicio. Los
--     importados de ContaSOL llegan como «normal», así que se reconocen la
--     regularización (cuentas de los grupos 6 y 7 contra la 129), el cierre y
--     la apertura (por su concepto y su fecha) para poder dejarlos fuera.
--   · conta_saldos_cuentas: debe, haber y saldo anterior por cuenta, en uno o
--     varios niveles de dígitos y entre unos códigos (sumas y saldos, pérdidas
--     y ganancias y balance de situación).
--   · conta_saldos_mensuales: debe y haber de cada mes (0 = apertura).
--   · conta_diario: el diario de movimientos (asientos con sus apuntes).
--   · conta_extracto: el extracto de movimientos (mayor de varias cuentas) con
--     la contrapartida de cada apunte.
--   · conta_asientos_descuadrados.
--
--  Un rango de cuentas va por prefijos, como en ContaSOL: de «430» a «430» son
--  todas las que empiezan por 430; de «6» a «7», los grupos 6 y 7 enteros.
--  Vuelta atrás: supabase/rollbacks/20261216200000_contaglass_informes_ROLLBACK.sql
-- ============================================================================

-- ¿Está la cuenta entre «desde» y «hasta» (prefijos; vacíos = sin límite)?
create or replace function public.conta_en_rango(p_cuenta text, p_desde text, p_hasta text)
returns boolean language sql immutable set search_path = ''
as $$
  select (coalesce(p_desde, '') = '' or left(p_cuenta, length(p_desde)) >= p_desde)
     and (coalesce(p_hasta, '') = '' or left(p_cuenta, length(p_hasta)) <= p_hasta)
$$;

-- Tipo de cada asiento del ejercicio: el que tenga puesto o, si es «normal», el que se deduce de sus apuntes.
create or replace function public.conta_tipos_asientos(p_ejercicio integer)
returns table (id uuid, tipo text)
language sql stable security definer set search_path = public
as $$
  select s.id,
         case
           when s.tipo <> 'normal' then s.tipo
           -- Regularización: lleva la 129 y todo lo demás son cuentas de gastos e ingresos (grupos 6 y 7).
           when bool_or(a.cuenta like '129%') and bool_and(a.cuenta like '129%' or left(a.cuenta, 1) in ('6', '7')) and count(*) >= 2 then 'regularizacion'
           when s.concepto ~* '(^|[^a-z])cierre' and s.fecha = coalesce(e.fin, make_date(p_ejercicio, 12, 31)) then 'cierre'
           when s.concepto ~* '(^|[^a-z])apertura' and s.fecha = coalesce(e.inicio, make_date(p_ejercicio, 1, 1)) then 'apertura'
           else 'normal'
         end
    from public.conta_asientos s
    join public.conta_apuntes a on a.asiento_id = s.id
    left join public.conta_ejercicios e on e.ejercicio = s.ejercicio
   where s.ejercicio = p_ejercicio
   group by s.id, s.tipo, s.concepto, s.fecha, e.fin, e.inicio
$$;

-- Debe, haber y saldo anterior (apuntes del ejercicio antes de «desde») de cada cuenta, en los niveles pedidos:
-- 0 = cuentas auxiliares (enteras); 1, 2, 3… = agrupadas por esos primeros dígitos. Sin los asientos de los tipos
-- de p_excluir (apertura, regularizacion, cierre).
create or replace function public.conta_saldos_cuentas(
  p_ejercicio integer, p_desde date default null, p_hasta date default null,
  p_cuenta_desde text default null, p_cuenta_hasta text default null,
  p_niveles integer[] default array[0], p_excluir text[] default '{}')
returns table (nivel integer, cuenta text, descripcion text, anterior numeric, debe numeric, haber numeric)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.conta_exigir_lectura();
  return query
    with tipos as (select * from public.conta_tipos_asientos(p_ejercicio)),
    base as (
      select a.cuenta,
             coalesce(sum(a.debe - a.haber) filter (where p_desde is not null and a.fecha < p_desde), 0) as anterior,
             coalesce(sum(a.debe) filter (where p_desde is null or a.fecha >= p_desde), 0) as debe,
             coalesce(sum(a.haber) filter (where p_desde is null or a.fecha >= p_desde), 0) as haber
        from public.conta_apuntes a
        join tipos t on t.id = a.asiento_id
       where a.ejercicio = p_ejercicio
         and (p_hasta is null or a.fecha <= p_hasta)
         and not (t.tipo = any(coalesce(p_excluir, '{}')))
         and public.conta_en_rango(a.cuenta, p_cuenta_desde, p_cuenta_hasta)
       group by a.cuenta
    ),
    niveles as (
      select n, case when n = 0 then b.cuenta else left(b.cuenta, n) end as cuenta, b.anterior, b.debe, b.haber
        from base b cross join unnest(coalesce(p_niveles, array[0])) n
       where n = 0 or length(b.cuenta) > n
    )
    select x.n, x.cuenta, k.descripcion, sum(x.anterior), sum(x.debe), sum(x.haber)
      from niveles x
      left join public.conta_cuentas k on k.codigo = x.cuenta
     group by x.n, x.cuenta, k.descripcion
     order by x.cuenta, x.n;
end;
$$;

-- Debe y haber de cada mes (1–12; 0 = los asientos de apertura), por cuenta o agrupado por los primeros p_nivel dígitos.
create or replace function public.conta_saldos_mensuales(
  p_ejercicio integer, p_cuenta_desde text default null, p_cuenta_hasta text default null,
  p_nivel integer default null, p_excluir text[] default '{}')
returns table (cuenta text, descripcion text, mes integer, debe numeric, haber numeric)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.conta_exigir_lectura();
  return query
    with tipos as (select * from public.conta_tipos_asientos(p_ejercicio)),
    base as (
      select case when coalesce(p_nivel, 0) > 0 and length(a.cuenta) > p_nivel then left(a.cuenta, p_nivel) else a.cuenta end as cuenta,
             case when t.tipo = 'apertura' then 0 else extract(month from a.fecha)::integer end as mes,
             a.debe, a.haber
        from public.conta_apuntes a
        join tipos t on t.id = a.asiento_id
       where a.ejercicio = p_ejercicio
         and not (t.tipo = any(coalesce(p_excluir, '{}')))
         and public.conta_en_rango(a.cuenta, p_cuenta_desde, p_cuenta_hasta)
    )
    select b.cuenta, k.descripcion, b.mes, sum(b.debe), sum(b.haber)
      from base b
      left join public.conta_cuentas k on k.codigo = b.cuenta
     group by b.cuenta, k.descripcion, b.mes
     order by b.cuenta, b.mes;
end;
$$;

-- Diario de movimientos: los asientos (por fecha y número) con sus apuntes, por páginas, y las sumas de todo lo pedido.
create or replace function public.conta_diario(
  p_ejercicio integer, p_desde date default null, p_hasta date default null,
  p_numero_desde integer default null, p_numero_hasta integer default null,
  p_limite integer default 100, p_salto integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_total integer;
  v_debe numeric;
  v_haber numeric;
  v_asientos jsonb;
begin
  perform public.conta_exigir_lectura();
  select count(*)::integer, coalesce(sum(t.debe), 0), coalesce(sum(t.haber), 0) into v_total, v_debe, v_haber
    from (select s.id,
                 (select coalesce(sum(a.debe), 0) from public.conta_apuntes a where a.asiento_id = s.id) as debe,
                 (select coalesce(sum(a.haber), 0) from public.conta_apuntes a where a.asiento_id = s.id) as haber
            from public.conta_asientos s
           where s.ejercicio = p_ejercicio
             and (p_desde is null or s.fecha >= p_desde) and (p_hasta is null or s.fecha <= p_hasta)
             and (p_numero_desde is null or s.numero >= p_numero_desde) and (p_numero_hasta is null or s.numero <= p_numero_hasta)) t;
  select coalesce(jsonb_agg(x order by x.fecha, x.numero, x.diario), '[]'::jsonb) into v_asientos from (
    select s.id, s.diario, s.numero, s.fecha, s.concepto, s.tipo, s.origen,
           (select coalesce(jsonb_agg(jsonb_build_object('cuenta', a.cuenta, 'descripcion', k.descripcion, 'concepto', a.concepto,
                                                         'documento', a.documento, 'debe', a.debe, 'haber', a.haber) order by a.orden), '[]'::jsonb)
              from public.conta_apuntes a left join public.conta_cuentas k on k.codigo = a.cuenta
             where a.asiento_id = s.id) as apuntes
      from public.conta_asientos s
     where s.ejercicio = p_ejercicio
       and (p_desde is null or s.fecha >= p_desde) and (p_hasta is null or s.fecha <= p_hasta)
       and (p_numero_desde is null or s.numero >= p_numero_desde) and (p_numero_hasta is null or s.numero <= p_numero_hasta)
     order by s.fecha, s.numero, s.diario
     limit greatest(1, least(coalesce(p_limite, 100), 5000)) offset greatest(0, coalesce(p_salto, 0))) x;
  return jsonb_build_object('total', v_total, 'debe', v_debe, 'haber', v_haber, 'asientos', v_asientos);
end;
$$;

-- Extracto de movimientos: las cuentas auxiliares del rango con su saldo anterior y sus apuntes (como mucho 20.000),
-- cada uno con su contrapartida: la otra cuenta del asiento si solo hay una al otro lado; si hay varias, null.
create or replace function public.conta_extracto(
  p_ejercicio integer, p_cuenta_desde text, p_cuenta_hasta text,
  p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_cuentas jsonb;
  v_apuntes jsonb;
  v_total integer;
begin
  perform public.conta_exigir_lectura();
  if coalesce(p_cuenta_desde, '') = '' and coalesce(p_cuenta_hasta, '') = '' then
    raise exception 'conta_sin_cuenta: elige una cuenta o un rango de cuentas';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('cuenta', c.cuenta, 'descripcion', k.descripcion, 'nif', k.nif, 'anterior', c.anterior) order by c.cuenta), '[]'::jsonb)
    into v_cuentas
    from (select a.cuenta, coalesce(sum(a.debe - a.haber) filter (where p_desde is not null and a.fecha < p_desde), 0) as anterior
            from public.conta_apuntes a
           where a.ejercicio = p_ejercicio and public.conta_en_rango(a.cuenta, p_cuenta_desde, p_cuenta_hasta)
             and (p_hasta is null or a.fecha <= p_hasta)
           group by a.cuenta) c
    left join public.conta_cuentas k on k.codigo = c.cuenta;
  select count(*) into v_total from public.conta_apuntes a
   where a.ejercicio = p_ejercicio and public.conta_en_rango(a.cuenta, p_cuenta_desde, p_cuenta_hasta)
     and (p_desde is null or a.fecha >= p_desde) and (p_hasta is null or a.fecha <= p_hasta);
  select coalesce(jsonb_agg(x order by x.cuenta, x.fecha, x.numero, x.orden), '[]'::jsonb) into v_apuntes from (
    select a.id, a.asiento_id, s.numero, a.fecha, a.orden, a.cuenta, a.concepto, a.documento, a.debe, a.haber, a.punteado,
           (select case when count(distinct o.cuenta) = 1 then min(o.cuenta) end
              from public.conta_apuntes o
             where o.asiento_id = a.asiento_id and o.id <> a.id and o.cuenta <> a.cuenta
               and ((a.debe <> 0 and o.haber <> 0) or (a.haber <> 0 and o.debe <> 0))) as contrapartida
      from public.conta_apuntes a join public.conta_asientos s on s.id = a.asiento_id
     where a.ejercicio = p_ejercicio and public.conta_en_rango(a.cuenta, p_cuenta_desde, p_cuenta_hasta)
       and (p_desde is null or a.fecha >= p_desde) and (p_hasta is null or a.fecha <= p_hasta)
     order by a.cuenta, a.fecha, s.numero, a.orden
     limit 20000) x;
  return jsonb_build_object('cuentas', v_cuentas, 'apuntes', v_apuntes, 'total', v_total);
end;
$$;

-- Asientos cuyo debe no es igual al haber (solo pueden venir de ContaSOL: los del panel siempre cuadran).
create or replace function public.conta_asientos_descuadrados(p_ejercicio integer)
returns table (id uuid, diario smallint, numero integer, fecha date, concepto text, origen text, debe numeric, haber numeric, apuntes integer)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.conta_exigir_lectura();
  return query
    select s.id, s.diario, s.numero, s.fecha, s.concepto, s.origen, coalesce(sum(a.debe), 0), coalesce(sum(a.haber), 0), count(a.id)::integer
      from public.conta_asientos s
      left join public.conta_apuntes a on a.asiento_id = s.id
     where s.ejercicio = p_ejercicio
     group by s.id
    having coalesce(sum(a.debe), 0) <> coalesce(sum(a.haber), 0) or count(a.id) = 0
     order by s.fecha, s.numero;
end;
$$;

-- ─── Permisos: las llama el panel (con sesión); la web (anon), no ───────────
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.conta_saldos_cuentas(integer, date, date, text, text, integer[], text[])',
    'public.conta_saldos_mensuales(integer, text, text, integer, text[])',
    'public.conta_diario(integer, date, date, integer, integer, integer, integer)',
    'public.conta_extracto(integer, text, text, date, date)',
    'public.conta_asientos_descuadrados(integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- Las usan las de arriba por dentro.
  execute 'revoke all on function public.conta_tipos_asientos(integer) from public, anon, authenticated';
  execute 'grant execute on function public.conta_tipos_asientos(integer) to service_role';
end;
$$;

notify pgrst, 'reload schema';
