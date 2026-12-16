-- ============================================================================
--  ContaGlass · «Traer facturas»: lista de facturas por contabilizar y cuentas
--  propuestas (por lo aprendido, por el historial o por la IA de Claude)
-- ----------------------------------------------------------------------------
--  Petición del dueño (16/12/2026): «en traer facturas en ContaGlass que salga
--  una lista de las facturas que se pueden hacer para generar el asiento
--  correspondiente y sobre esta que por inteligencia artificial (API Claude)
--  determine los códigos de cuentas que le tocan, tal y como hacen los
--  programas de contabilidad ahora».
--
--  Hasta ahora «Traer de FactuGlass» pasaba de golpe las facturas emitidas de
--  unas fechas con las cuentas de Ajustes. Ahora:
--
--   · conta_facturas_pendientes(desde, hasta, tipo, importadas): la lista de
--     facturas sin asiento, emitidas (FactuGlass) o recibidas (las facturas de
--     proveedor del módulo Facturas), cada una con las cuentas que le tocan y
--     de dónde sale la propuesta:
--       - «aprendida»: la que se usó la última vez con ese proveedor (se guarda
--         al contabilizar, como hacen los programas de contabilidad);
--       - «historial»: la cuenta de gasto más usada con ese proveedor en los
--         asientos que ya hay (los importados de ContaSOL incluidos);
--       - «ia»: la que propuso Claude (Edge Function conta-cuentas-ia, que la
--         guarda en conta_propuestas_cuentas);
--       - «ajustes»: la de Ajustes (compras 600 / ventas 700) si no hay otra.
--     Las recibidas que ya están en el libro de IVA soportado (importadas de
--     ContaSOL con el mismo número y NIF) salen marcadas «ya contabilizada».
--   · conta_contabilizar_facturas(lista): genera el asiento (y el registro de
--     IVA) de cada factura elegida con las cuentas que se le pasan (las de la
--     lista o las cambiadas a mano), y recuerda en el proveedor su cuenta y
--     su cuenta de gasto para la próxima vez.
--   · Factura recibida → gasto (6xx o inmovilizado 2xx) e IVA soportado (472)
--     al debe; proveedor/acreedor (400/410 + número) y retención (4751) al
--     haber; registro en el libro de IVA soportado. Un abono, al revés.
--   · conta_config gana las cuentas de las compras (raíces de proveedores y
--     acreedores, compras, IVA soportado, retenciones practicadas y el texto
--     del concepto) y proveedores su cuenta contable y su cuenta de gasto.
--   · conta_asientos.factura_id enlaza el asiento con la factura de proveedor
--     (no se contabiliza dos veces) y su origen es «facturas».
--
--  No cambia nada de lo que ya había: conta_traspasar_ventas (cobros y el
--  botón «Pasar a ContaGlass» de cada factura) sigue igual.
--
--  Permisos: «Editar» en ContaGlass (sección contabilidad) para listar y
--  contabilizar. Las funciones son SECURITY DEFINER: quien lleva la
--  contabilidad ve de las facturas de proveedor solo lo que va al asiento
--  (proveedor, NIF, número, fecha e importes), igual que el libro de IVA.
--
--  Se puede aplicar dos veces. Vuelta atrás:
--  supabase/rollbacks/20261216201000_conta_traer_facturas_ROLLBACK.sql
-- ============================================================================

do $$
begin
  if to_regclass('public.conta_asientos') is null or to_regclass('public.facturas') is null or to_regclass('public.proveedores') is null then
    raise exception 'conta_traer_facturas: faltan ContaGlass (20261210200000) o Facturas (20261121100000). No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Ajustes de las compras ──────────────────────────────────────────────
alter table public.conta_config
  add column if not exists raiz_proveedores text not null default '400' check (raiz_proveedores ~ '^[0-9]{3,4}$'),
  add column if not exists raiz_acreedores text not null default '410' check (raiz_acreedores ~ '^[0-9]{3,4}$'),
  add column if not exists cuenta_compras text not null default '600' check (cuenta_compras ~ '^[0-9]{3,12}$'),
  add column if not exists cuenta_iva_soportado text not null default '472' check (cuenta_iva_soportado ~ '^[0-9]{3,12}$'),
  add column if not exists cuenta_retenciones_practicadas text not null default '4751' check (cuenta_retenciones_practicadas ~ '^[0-9]{3,12}$'),
  add column if not exists texto_factura_recibida text not null default 'S/ Fra.' check (char_length(texto_factura_recibida) <= 40);
comment on column public.conta_config.raiz_proveedores is 'Raíz de las cuentas de proveedores (400): la cuenta de un proveedor nuevo es raíz + número.';
comment on column public.conta_config.raiz_acreedores is 'Raíz de las cuentas de acreedores por prestación de servicios (410).';
comment on column public.conta_config.cuenta_compras is 'Cuenta de gasto por defecto de una factura recibida (600, compras de mercaderías) si no hay otra propuesta.';
comment on column public.conta_config.cuenta_iva_soportado is 'Cuenta del IVA soportado de las facturas recibidas (472).';
comment on column public.conta_config.cuenta_retenciones_practicadas is 'Cuenta de las retenciones de IRPF practicadas en facturas recibidas (4751).';
grant update (raiz_proveedores, raiz_acreedores, cuenta_compras, cuenta_iva_soportado, cuenta_retenciones_practicadas, texto_factura_recibida)
  on public.conta_config to authenticated;

-- ─── 2. Lo que se aprende de cada proveedor ─────────────────────────────────
alter table public.proveedores
  add column if not exists cuenta_contable text check (cuenta_contable is null or cuenta_contable ~ '^[0-9]{3,12}$'),
  add column if not exists cuenta_gasto text check (cuenta_gasto is null or cuenta_gasto ~ '^[0-9]{3,12}$');
comment on column public.proveedores.cuenta_contable is
  'Cuenta del proveedor (400…) o acreedor (410…) en ContaGlass. Se rellena sola al contabilizar su primera factura.';
comment on column public.proveedores.cuenta_gasto is
  'Cuenta de gasto (6xx) o de inmovilizado (2xx) que se usó la última vez con sus facturas: la próxima se propone la misma.';

-- ─── 3. El asiento sabe de qué factura de proveedor sale ────────────────────
alter table public.conta_asientos add column if not exists factura_id bigint references public.facturas(id) on delete set null;
comment on column public.conta_asientos.factura_id is
  'Factura de proveedor (módulo Facturas) contabilizada con este asiento; mientras exista, no se vuelve a contabilizar.';
create unique index if not exists conta_asientos_factura_uidx on public.conta_asientos (factura_id) where factura_id is not null;
alter table public.conta_asientos drop constraint if exists conta_asientos_un_origen;
alter table public.conta_asientos add constraint conta_asientos_un_origen check (num_nonnulls(ventas_documento_id, ventas_cobro_id, factura_id) <= 1);

-- Origen «facturas» (asientos, registros de IVA y cuentas creadas al contabilizar facturas de proveedor).
alter table public.conta_asientos drop constraint if exists conta_asientos_origen_check;
alter table public.conta_asientos add constraint conta_asientos_origen_check check (origen in ('manual', 'factuglass', 'contasol', 'facturas'));
alter table public.conta_iva drop constraint if exists conta_iva_origen_check;
alter table public.conta_iva add constraint conta_iva_origen_check check (origen in ('manual', 'factuglass', 'contasol', 'facturas'));
alter table public.conta_cuentas drop constraint if exists conta_cuentas_origen_check;
alter table public.conta_cuentas add constraint conta_cuentas_origen_check check (origen in ('panel', 'plan', 'factuglass', 'contasol', 'facturas'));

-- ─── 4. Propuestas de la IA ─────────────────────────────────────────────────
-- Las escribe la Edge Function conta-cuentas-ia (service role) y las lee conta_facturas_pendientes.
create table if not exists public.conta_propuestas_cuentas (
  tipo          text not null check (tipo in ('emitida', 'recibida')),
  documento     text not null check (char_length(documento) between 1 and 60),
  -- Recibida: cuenta de gasto (6xx/2xx). Emitida: cuenta de ventas (7xx).
  cuenta        text not null check (cuenta ~ '^[0-9]{3,12}$'),
  -- Recibida: raíz del tercero (400 proveedor / 410 acreedor) si el proveedor aún no tiene cuenta.
  raiz_tercero  text check (raiz_tercero is null or raiz_tercero ~ '^[0-9]{3,4}$'),
  motivo        text not null default '' check (char_length(motivo) <= 300),
  modelo        text check (modelo is null or char_length(modelo) <= 80),
  creado_en     timestamptz not null default now(),
  primary key (tipo, documento)
);
comment on table public.conta_propuestas_cuentas is
  'Cuentas que la IA (Claude, Edge Function conta-cuentas-ia) propone para contabilizar una factura en «Traer facturas» de '
  'ContaGlass: documento = id de la factura (uuid de FactuGlass o número de Facturas). Se borra al contabilizarla.';
alter table public.conta_propuestas_cuentas enable row level security;
revoke all on table public.conta_propuestas_cuentas from public, anon, authenticated;
grant all on table public.conta_propuestas_cuentas to service_role;

-- ─── 5. Funciones internas ──────────────────────────────────────────────────
-- Número de la factura de FactuGlass como sale en el asiento (igual que conta_asiento_de_factura).
create or replace function public.conta_numero_venta(d public.ventas_documentos)
returns text language sql stable set search_path = ''
as $$
  select d.serie || '-' || case when d.origen = 'factusol' then lpad(d.numero::text, 6, '0') else d.ejercicio::text || '-' || lpad(d.numero::text, 4, '0') end
$$;

-- La cuenta auxiliar de un tercero que ya existe con ese NIF bajo esas raíces (la más usada si hay varias).
create or replace function public.conta_cuenta_por_nif(p_nif text, p_raices text[])
returns text language sql stable security definer set search_path = public
as $$
  select k.codigo from public.conta_cuentas k
   where k.auxiliar and public.normalizar_cif(p_nif) is not null and public.normalizar_cif(k.nif) = public.normalizar_cif(p_nif)
     and left(k.codigo, 3) = any (select left(r, 3) from unnest(p_raices) r)
   order by (select count(*) from public.conta_apuntes a where a.cuenta = k.codigo) desc, k.codigo
   limit 1
$$;

-- La cuenta de gasto más usada en los asientos donde el tercero va al haber (lo hecho antes, de ContaSOL o del panel).
create or replace function public.conta_gasto_del_historial(p_tercero text)
returns text language sql stable security definer set search_path = public
as $$
  select g.cuenta from public.conta_apuntes t
    join public.conta_apuntes g on g.asiento_id = t.asiento_id and g.debe <> 0 and (g.cuenta like '6%' or g.cuenta like '2%')
   where p_tercero is not null and t.cuenta = p_tercero and t.haber <> 0
   group by g.cuenta order by count(*) desc, max(g.fecha) desc, g.cuenta limit 1
$$;

-- Cuenta del proveedor de una factura recibida. p_cuenta puede ser una cuenta completa (se usa tal cual y se crea si
-- falta) o una raíz (400/410): la del proveedor si ya tiene, la que existe con su NIF bajo esa raíz o la siguiente libre.
create or replace function public.conta_cuenta_de_proveedor(p_factura bigint, p_cuenta text)
returns text language plpgsql security definer set search_path = public
as $$
declare
  cfg public.conta_config;
  f record;
  pr record;
  v text;
  v_raiz text;
  v_largo integer;
  v_n bigint;
  v_nombre text;
begin
  select * into cfg from public.conta_config where id = 1;
  select id, proveedor, cif, proveedor_id into f from public.facturas where id = p_factura;
  select id, nombre, nombre_comercial, cif, direccion, telefono, email, cuenta_contable into pr from public.proveedores where id = f.proveedor_id;
  v_nombre := left(coalesce(nullif(btrim(pr.nombre), ''), nullif(btrim(f.proveedor), ''), 'Proveedor'), 200);
  v := nullif(btrim(coalesce(p_cuenta, '')), '');
  if v is not null and v !~ '^[0-9]{3,12}$' then
    raise exception 'conta_cuenta_no_valida: «%» no es una cuenta', v using errcode = 'P0001';
  end if;
  if v is not null and left(v, 1) <> '4' then
    raise exception 'conta_cuenta_tercero: la cuenta del proveedor tiene que ser del grupo 4 (400, 410…), no %', v using errcode = 'P0001';
  end if;
  if v is not null and char_length(v) >= cfg.digitos then
    v := public.conta_asegurar_cuenta(v, v_nombre, 'facturas');
  else
    v_raiz := coalesce(v, nullif(pr.cuenta_contable, ''), cfg.raiz_proveedores);
    if char_length(v_raiz) >= cfg.digitos then
      v := public.conta_asegurar_cuenta(v_raiz, v_nombre, 'facturas');
    else
      v := public.conta_cuenta_por_nif(coalesce(pr.cif, f.cif), array[v_raiz]);
      if v is null then
        v_largo := cfg.digitos - char_length(v_raiz);
        select coalesce(max(substr(k.codigo, char_length(v_raiz) + 1)::bigint), 0) + 1 into v_n
          from public.conta_cuentas k where k.auxiliar and k.codigo like v_raiz || '%' and substr(k.codigo, char_length(v_raiz) + 1) ~ '^[0-9]+$';
        v := public.conta_asegurar_cuenta(v_raiz || lpad(v_n::text, v_largo, '0'), v_nombre, 'facturas');
      end if;
    end if;
  end if;
  update public.conta_cuentas k set
    nif = coalesce(k.nif, left(nullif(btrim(coalesce(pr.cif, f.cif)), ''), 20)), direccion = coalesce(k.direccion, left(pr.direccion, 300)),
    telefono = coalesce(k.telefono, left(pr.telefono, 60)), email = coalesce(k.email, left(pr.email, 200))
  where k.codigo = v and k.nif is null;
  return v;
end;
$$;

-- El asiento (y el registro de IVA soportado) de una factura de proveedor del módulo Facturas.
create or replace function public.conta_asiento_de_factura_recibida(p_factura bigint, p_tercero text, p_gasto text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  cfg public.conta_config;
  f public.facturas%rowtype;
  v_total numeric;
  v_iva numeric;
  v_ret numeric;
  v_base numeric;
  v_num text;
  v_concepto text;
  v_tercero text;
  v_gasto text;
  v_ap jsonb := '[]'::jsonb;
  v_lineas jsonb := '[]'::jsonb;
  r record;
  v_grupos integer;
  v_suma numeric;
  v_resto_b numeric;
  v_resto_c numeric;
  v_i integer := 0;
  b numeric;
  c numeric;
  v_pct numeric;
begin
  select * into cfg from public.conta_config where id = 1;
  select * into f from public.facturas where id = p_factura;
  if not found then
    raise exception 'conta_factura_no_existe: esa factura ya no existe' using errcode = 'P0001';
  end if;
  if f.total is null or f.total = 0 then
    raise exception 'conta_factura_sin_total: la factura no tiene total; revísala en Facturas' using errcode = 'P0001';
  end if;
  v_total := round(f.total, 2);
  v_iva := round(coalesce(f.iva, 0), 2);
  v_ret := round(abs(coalesce(f.retencion_irpf, 0)) * sign(v_total), 2);
  v_base := v_total - v_iva + v_ret;
  if f.subtotal is not null and abs(round(f.subtotal, 2) - v_base) > 0.05 then
    raise exception 'conta_factura_no_cuadra: la base (%) más el IVA (%) menos la retención no da el total (%); revísala en Facturas', f.subtotal, v_iva, v_total
      using errcode = 'P0001';
  end if;
  v_gasto := nullif(btrim(coalesce(p_gasto, '')), '');
  if v_gasto is null then v_gasto := cfg.cuenta_compras; end if;
  if v_gasto !~ '^[0-9]{3,12}$' or left(v_gasto, 1) not in ('6', '2') then
    raise exception 'conta_cuenta_gasto: la cuenta de gasto tiene que ser del grupo 6 (gastos) o 2 (inmovilizado), no %', v_gasto using errcode = 'P0001';
  end if;
  v_gasto := public.conta_asegurar_cuenta(v_gasto, null, 'facturas');
  v_tercero := public.conta_cuenta_de_proveedor(p_factura, p_tercero);
  v_num := left(btrim(f.numero_documento), 40);
  v_concepto := left(btrim(cfg.texto_factura_recibida || ' ' || v_num || case when cfg.concepto_con_nombre then ' ' || coalesce(f.proveedor, '') else '' end), 200);

  v_ap := public.conta_ap(v_ap, v_gasto, 'D', v_base, v_concepto, v_num);
  v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(cfg.cuenta_iva_soportado, null, 'facturas'), 'D', v_iva, v_concepto, v_num);
  v_ap := public.conta_ap(v_ap, v_tercero, 'H', v_total, v_concepto, v_num);
  v_ap := public.conta_ap(v_ap, public.conta_asegurar_cuenta(cfg.cuenta_retenciones_practicadas, null, 'facturas'), 'H', v_ret, v_concepto, v_num);

  -- Bases del libro de IVA: por tipo de IVA de las líneas (repartiendo la base y la cuota en proporción); sin tipos en las
  -- líneas, una sola base con el tipo que sale de la cuota.
  select count(distinct l.iva_pct), coalesce(sum(l.total), 0) into v_grupos, v_suma
    from public.productos_factura l where l.factura_id = f.id and l.iva_pct is not null and coalesce(l.total, 0) <> 0;
  if v_grupos > 1 and v_suma <> 0 then
    v_resto_b := v_base;
    v_resto_c := v_iva;
    for r in
      select l.iva_pct as pct, sum(l.total) as importe from public.productos_factura l
       where l.factura_id = f.id and l.iva_pct is not null and coalesce(l.total, 0) <> 0
       group by l.iva_pct order by l.iva_pct
    loop
      v_i := v_i + 1;
      if v_i = v_grupos then
        b := v_resto_b; c := v_resto_c;
      else
        b := round(v_base * r.importe / v_suma, 2);
        c := round(b * r.pct / 100, 2);
      end if;
      v_resto_b := v_resto_b - b;
      v_resto_c := v_resto_c - c;
      v_lineas := v_lineas || jsonb_build_object('base', b, 'iva_pct', r.pct, 'cuota', c, 'recargo_pct', 0, 'recargo', 0);
    end loop;
  else
    select l.iva_pct into v_pct from public.productos_factura l where l.factura_id = f.id and l.iva_pct is not null limit 1;
    if v_pct is null or (v_base <> 0 and abs(round(v_base * v_pct / 100, 2) - v_iva) > 0.05) then
      v_pct := case when v_base = 0 then 0 else round(v_iva * 100 / v_base, 2) end;
      -- Si cae cerca de un tipo de IVA español, ese tipo.
      select t into v_pct from unnest(array[21, 10, 5, 4, 2, 0]::numeric[]) t where abs(t - v_pct) <= 0.3 order by abs(t - v_pct) limit 1;
      if v_pct is null then v_pct := case when v_base = 0 then 0 else round(v_iva * 100 / v_base, 2) end; end if;
    end if;
    v_lineas := jsonb_build_array(jsonb_build_object('base', v_base, 'iva_pct', v_pct, 'cuota', v_iva, 'recargo_pct', 0, 'recargo', 0));
  end if;

  return jsonb_build_object(
    'fecha', f.fecha, 'concepto', v_concepto, 'apuntes', v_ap,
    'iva', jsonb_build_object('libro', 'soportado', 'cuenta', v_tercero, 'nombre', left(coalesce(f.proveedor, ''), 200), 'nif', f.cif, 'factura', v_num,
                              'tipo_operacion', 'interior', 'lineas', v_lineas,
                              'retencion_pct', coalesce(f.retencion_irpf_pct, case when v_base <> 0 and v_ret <> 0 then round(v_ret * 100 / v_base, 2) else 0 end),
                              'retencion', v_ret, 'bien_inversion', left(v_gasto, 1) = '2'));
end;
$$;

-- El asiento de una factura emitida con otra cuenta de ventas (la elegida en la lista): las ventas (apuntes del grupo 7)
-- pasan juntas a esa cuenta. Sin cuenta, el de siempre (conta_asiento_de_factura, con las cuentas de Ajustes).
create or replace function public.conta_asiento_de_venta_con_cuenta(p_doc uuid, p_cuenta_ventas text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_asiento jsonb := public.conta_asiento_de_factura(p_doc);
  v_cuenta text := nullif(btrim(coalesce(p_cuenta_ventas, '')), '');
  v_nuevos jsonb := '[]'::jsonb;
  v_ventas numeric;
  v_puesta boolean := false;
  ap jsonb;
begin
  if v_cuenta is null then return v_asiento; end if;
  if v_cuenta !~ '^[0-9]{3,12}$' or left(v_cuenta, 1) <> '7' then
    raise exception 'conta_cuenta_ventas: la cuenta de ventas tiene que ser del grupo 7, no %', v_cuenta using errcode = 'P0001';
  end if;
  v_cuenta := public.conta_asegurar_cuenta(v_cuenta, null, 'factuglass');
  select coalesce(sum(coalesce((x->>'haber')::numeric, 0) - coalesce((x->>'debe')::numeric, 0)), 0) into v_ventas
    from jsonb_array_elements(v_asiento->'apuntes') x where left(x->>'cuenta', 1) = '7';
  if v_ventas = 0 then return v_asiento; end if;
  -- Donde estaba la primera cuenta de ventas, la nueva con todo el importe; las demás de ventas se quitan.
  for ap in select * from jsonb_array_elements(v_asiento->'apuntes') loop
    if left(ap->>'cuenta', 1) <> '7' then
      v_nuevos := v_nuevos || ap;
    elsif not v_puesta then
      v_nuevos := v_nuevos || (ap || jsonb_build_object('cuenta', v_cuenta, 'debe', greatest(-v_ventas, 0), 'haber', greatest(v_ventas, 0)));
      v_puesta := true;
    end if;
  end loop;
  return jsonb_set(v_asiento, '{apuntes}', v_nuevos);
end;
$$;

-- ─── 6. La lista de «Traer facturas» ────────────────────────────────────────
-- p_tipo: 'recibidas' (facturas de proveedor) o 'emitidas' (FactuGlass). Hasta 500 facturas, de la más antigua a la más
-- reciente. Cada una con las cuentas que le tocan y de dónde sale la propuesta (aprendida, historial, ia o ajustes).
create or replace function public.conta_facturas_pendientes(p_desde date, p_hasta date, p_tipo text default 'recibidas', p_importadas boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  cfg public.conta_config;
  v jsonb;
begin
  perform public.conta_exigir_edicion();
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'conta_traspaso_fechas: indica desde qué fecha y hasta cuál' using errcode = 'P0001';
  end if;
  select * into cfg from public.conta_config where id = 1;

  if p_tipo = 'recibidas' then
    select coalesce(jsonb_agg(to_jsonb(z) - 'orden' order by z.orden), '[]'::jsonb) into v from (
      select x.*, row_number() over (order by x.fecha, x.numero, x.id) as orden,
             (select k.descripcion from public.conta_cuentas k where k.codigo = x.cuenta_gasto_completa) as cuenta_gasto_nombre,
             (select k.descripcion from public.conta_cuentas k where k.codigo = x.cuenta_tercero) as cuenta_tercero_nombre
        from (
        select f.id::text as id, f.fecha, f.numero_documento as numero, coalesce(f.proveedor, '') as tercero, f.cif as nif,
               coalesce(f.subtotal, f.total - coalesce(f.iva, 0) + abs(coalesce(f.retencion_irpf, 0)) * sign(f.total)) as base,
               coalesce(f.iva, 0) as iva, abs(coalesce(f.retencion_irpf, 0)) * sign(f.total) as retencion, f.total,
               coalesce(f.verificada, false) as verificada,
               exists (select 1 from public.conta_iva i where i.libro = 'soportado' and i.factura is not null
                          and upper(regexp_replace(i.factura, '[^0-9A-Za-z]', '', 'g')) = upper(regexp_replace(f.numero_documento, '[^0-9A-Za-z]', '', 'g'))
                          and (public.normalizar_cif(i.nif) = public.normalizar_cif(f.cif) or (i.nif is null and lower(btrim(i.nombre)) = lower(btrim(f.proveedor))))
                     ) as ya_contabilizada,
               t.cuenta as cuenta_tercero, t.cuenta is null as tercero_nuevo,
               coalesce(case when t.cuenta is null then pc.raiz_tercero end, cfg.raiz_proveedores) as raiz_tercero,
               coalesce(nullif(pr.cuenta_gasto, ''), h.cuenta, pc.cuenta, cfg.cuenta_compras) as cuenta_gasto,
               public.conta_cuenta_completa(coalesce(nullif(pr.cuenta_gasto, ''), h.cuenta, pc.cuenta, cfg.cuenta_compras)) as cuenta_gasto_completa,
               case when nullif(pr.cuenta_gasto, '') is not null then 'aprendida' when h.cuenta is not null then 'historial'
                    when pc.cuenta is not null then 'ia' else 'ajustes' end as origen_propuesta,
               case when nullif(pr.cuenta_gasto, '') is not null then 'La que se usó la última vez con este proveedor.'
                    when h.cuenta is not null then 'La más usada con este proveedor en la contabilidad.'
                    when pc.cuenta is not null then pc.motivo else 'La de compras de Ajustes.' end as motivo,
               (select string_agg(l.nombre, ' · ' order by l.orden nulls last, l.id) from (
                  select l.nombre, l.orden, l.id from public.productos_factura l where l.factura_id = f.id order by l.orden nulls last, l.id limit 4) l) as resumen
          from public.facturas f
          left join public.proveedores pr on pr.id = f.proveedor_id
          left join lateral (select coalesce(
                    (select k.codigo from public.conta_cuentas k where k.auxiliar and k.codigo = public.conta_cuenta_completa(pr.cuenta_contable)
                        and char_length(pr.cuenta_contable) >= cfg.digitos),
                    public.conta_cuenta_por_nif(coalesce(pr.cif, f.cif), array[cfg.raiz_proveedores, cfg.raiz_acreedores, '40', '41'])) as cuenta) t on true
          left join lateral (select public.conta_gasto_del_historial(t.cuenta) as cuenta) h on true
          left join public.conta_propuestas_cuentas pc on pc.tipo = 'recibida' and pc.documento = f.id::text
         where f.fecha between p_desde and p_hasta and f.total is not null and f.total <> 0
           and not exists (select 1 from public.conta_asientos a where a.factura_id = f.id)
         order by f.fecha, f.numero_documento, f.id
         limit 500) x) z;
  elsif p_tipo = 'emitidas' then
    select coalesce(jsonb_agg(to_jsonb(z) - 'orden' order by z.orden), '[]'::jsonb) into v from (
      select x.*, row_number() over (order by x.fecha, x.numero) as orden,
             (select k.descripcion from public.conta_cuentas k where k.codigo = public.conta_cuenta_completa(x.cuenta_ventas)) as cuenta_ventas_nombre,
             (select k.descripcion from public.conta_cuentas k where k.codigo = x.cuenta_tercero) as cuenta_tercero_nombre
        from (
        select d.id::text as id, d.fecha, public.conta_numero_venta(d) as numero, d.cliente_nombre as tercero, d.cliente_nif as nif,
               d.base_imponible as base, d.cuota_iva + d.cuota_recargo as iva, d.retencion_importe as retencion, d.total, true as verificada,
               false as ya_contabilizada, d.origen = 'factusol' as importada,
               (select k.codigo from public.conta_cuentas k where k.auxiliar and k.codigo = public.conta_cuenta_completa(cl.cuenta_contable)) as cuenta_tercero,
               cl.cuenta_contable is null as tercero_nuevo, cfg.raiz_clientes as raiz_tercero,
               coalesce(pc.cuenta, h.cuenta) as cuenta_ventas,
               case when pc.cuenta is not null then 'ia' when h.cuenta is not null then 'historial' else 'ajustes' end as origen_propuesta,
               case when pc.cuenta is not null then pc.motivo when h.cuenta is not null then 'La más usada con este cliente en la contabilidad.'
                    else case cfg.enlace_desglose when 'ninguno' then 'La de ventas de Ajustes.' else 'Las de Ajustes (desglose por ' || cfg.enlace_desglose || ').' end end as motivo,
               (select string_agg(left(l.descripcion, 80), ' · ' order by l.posicion) from (
                  select l.descripcion, l.posicion from public.ventas_lineas l where l.documento_id = d.id and btrim(l.descripcion) <> '' order by l.posicion limit 4) l) as resumen
          from public.ventas_documentos d
          left join public.clientes cl on cl.id = d.cliente_id
          left join lateral (
            select g.cuenta from public.conta_apuntes t
              join public.conta_apuntes g on g.asiento_id = t.asiento_id and g.haber <> 0 and g.cuenta like '7%'
             where cl.cuenta_contable is not null and t.cuenta = public.conta_cuenta_completa(cl.cuenta_contable) and t.debe <> 0
             group by g.cuenta order by count(*) desc, g.cuenta limit 1) h on true
          left join public.conta_propuestas_cuentas pc on pc.tipo = 'emitida' and pc.documento = d.id::text
         where d.tipo = 'factura' and d.estado = 'emitida' and d.fecha between p_desde and p_hasta
           and (coalesce(p_importadas, false) or d.origen = 'panel')
           and not exists (select 1 from public.conta_asientos a where a.ventas_documento_id = d.id)
         order by d.fecha, d.serie, d.numero
         limit 500) x) z;
  else
    raise exception 'conta_tipo_factura: el tipo es «recibidas» o «emitidas»' using errcode = '22023';
  end if;
  return v;
end;
$$;

-- ─── 7. Contabilizar las elegidas ───────────────────────────────────────────
-- p_lista: [{tipo: 'recibida', id: '123', cuenta_tercero: '400' | '40000012', cuenta_gasto: '628'},
--           {tipo: 'emitida', id: '<uuid>', cuenta_ventas: '705' | null}]
-- Cada factura va por su lado: la que falla sale en «omitidos» con el motivo y las demás se contabilizan.
create or replace function public.conta_contabilizar_facturas(p_lista jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  e jsonb;
  v_hechas integer := 0;
  v_omitidos jsonb := '[]'::jsonb;
  v_asiento jsonb;
  v_id_txt text;
  v_doc text;
  v_fid bigint;
  v_vid uuid;
  v_ter text;
begin
  perform public.conta_exigir_edicion();
  if jsonb_typeof(p_lista) <> 'array' then
    raise exception 'conta_lista: falta la lista de facturas' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lista) > 500 then
    raise exception 'conta_lista_larga: como mucho 500 facturas de una vez' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(p_lista) loop
    v_id_txt := btrim(coalesce(e->>'id', ''));
    v_doc := v_id_txt;
    begin
      if e->>'tipo' = 'recibida' then
        v_fid := v_id_txt::bigint;
        select numero_documento into v_doc from public.facturas where id = v_fid;
        v_doc := coalesce(v_doc, v_id_txt);
        if exists (select 1 from public.conta_asientos a where a.factura_id = v_fid) then
          raise exception 'conta_ya_contabilizada: ya estaba contabilizada' using errcode = 'P0001';
        end if;
        v_asiento := public.conta_asiento_de_factura_recibida(v_fid, e->>'cuenta_tercero', e->>'cuenta_gasto');
        perform public.conta_escribir_asiento_factura(v_asiento, v_fid);
        -- Lo que se aprende del proveedor: su cuenta y la de gasto, para proponerlas la próxima vez.
        v_ter := v_asiento->'iva'->>'cuenta';
        update public.proveedores p set cuenta_contable = v_ter,
               cuenta_gasto = (select x->>'cuenta' from jsonb_array_elements(v_asiento->'apuntes') x where left(x->>'cuenta', 1) in ('6', '2') limit 1)
         where p.id = (select proveedor_id from public.facturas where id = v_fid);
        delete from public.conta_propuestas_cuentas where tipo = 'recibida' and documento = v_fid::text;
      elsif e->>'tipo' = 'emitida' then
        v_vid := v_id_txt::uuid;
        select public.conta_numero_venta(d) into v_doc from public.ventas_documentos d where d.id = v_vid;
        v_doc := coalesce(v_doc, v_id_txt);
        if exists (select 1 from public.conta_asientos a where a.ventas_documento_id = v_vid) then
          raise exception 'conta_ya_contabilizada: ya estaba contabilizada' using errcode = 'P0001';
        end if;
        v_asiento := public.conta_asiento_de_venta_con_cuenta(v_vid, e->>'cuenta_ventas');
        if jsonb_array_length(v_asiento->'apuntes') < 2 then
          raise exception 'conta_factura_sin_importe: la factura no tiene importe' using errcode = 'P0001';
        end if;
        perform public.conta_escribir_asiento(null, v_asiento, 'factuglass', v_vid, null);
        delete from public.conta_propuestas_cuentas where tipo = 'emitida' and documento = v_vid::text;
      else
        raise exception 'conta_tipo_factura: el tipo es «recibida» o «emitida»' using errcode = '22023';
      end if;
      v_hechas := v_hechas + 1;
    exception when others then
      v_omitidos := v_omitidos || jsonb_build_object('tipo', coalesce(e->>'tipo', ''), 'documento', v_doc, 'motivo', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('facturas', v_hechas, 'omitidos', v_omitidos);
end;
$$;

-- Escribe el asiento de una factura de proveedor y lo enlaza con ella (origen «facturas»).
create or replace function public.conta_escribir_asiento_factura(p_asiento jsonb, p_factura bigint)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  v_id := public.conta_escribir_asiento(null, p_asiento, 'facturas', null, null);
  update public.conta_asientos set factura_id = p_factura where id = v_id;
  return v_id;
end;
$$;

-- ─── 8. Permisos de las funciones ───────────────────────────────────────────
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.conta_numero_venta(public.ventas_documentos)', 'public.conta_cuenta_por_nif(text, text[])', 'public.conta_gasto_del_historial(text)',
    'public.conta_cuenta_de_proveedor(bigint, text)', 'public.conta_asiento_de_factura_recibida(bigint, text, text)',
    'public.conta_asiento_de_venta_con_cuenta(uuid, text)', 'public.conta_escribir_asiento_factura(jsonb, bigint)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public.conta_facturas_pendientes(date, date, text, boolean)', 'public.conta_contabilizar_facturas(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;

-- ─── 9. La función de IA en Costes y en Super Admin › Servicios › Modelos ────
do $$
begin
  if to_regclass('public.ia_funciones') is not null then
    insert into public.ia_funciones (funcion, descripcion, instrumentada, unidad, orden, activo) values
      ('conta-cuentas-ia', 'ContaGlass › Traer facturas: propone con IA las cuentas contables (gasto, ventas, proveedor o acreedor) de las facturas por contabilizar. Una llamada por tanda de hasta 40 facturas, al pulsar «Proponer cuentas con IA».',
       true, 'tanda', 90, true)
    on conflict (funcion) do update set descripcion = excluded.descripcion, instrumentada = excluded.instrumentada, unidad = excluded.unidad;
  end if;
  if to_regclass('public.ia_modelo_funcion') is not null then
    insert into public.ia_modelo_funcion (funcion, modelo_codigo, centralizado)
    values ('conta-cuentas-ia', 'claude-sonnet-5-5 con la clave de Claude; sin ella, gpt-5.4-mini, en código (secreto CONTA_CUENTAS_IA_MODELO)', true)
    on conflict (funcion) do nothing;
  end if;
end;
$$;
