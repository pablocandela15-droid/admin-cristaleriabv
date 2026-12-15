-- ============================================================================
-- Ventas: las facturas se pueden editar como los albaranes, también las ya emitidas — 15/12/2026
-- ----------------------------------------------------------------------------
-- Antes: una factura emitida (en el panel o llegada de Factusol) estaba cerrada (solo notas y proyecto): no se
--   podían corregir sus líneas; las del panel solo con una rectificativa.
-- Ahora (lo pidió el dueño):
--   · Una factura emitida se edita como un albarán (cliente, líneas, observaciones…): conserva su serie, número,
--     fecha y estado, y al guardarla la base recalcula sus totales con las líneas nuevas.
--   · Si una factura del panel ya estaba pasada a ContaGlass, su asiento se rehace con los importes nuevos al
--     guardarla (si su ejercicio contable está cerrado, no se deja guardar). Lo cobrado se vuelve a comparar con el
--     total nuevo (pendiente, parcial o cobrada).
--   · Las de Factusol quedan apuntadas como retocadas (ventas_documentos.editado_en_panel) y volver a importar no
--     las pisa, salvo lo cobrado (de un albarán o una factura retocados), que se pone al día con los cobros de Factusol.
--   · Una factura emitida sigue sin poderse borrar (ni las de Factusol), y los presupuestos de Factusol siguen cerrados.
-- Vuelta atrás: supabase/rollbacks/20261215100000_ventas_facturas_editables_ROLLBACK.sql
-- ============================================================================
comment on column public.ventas_documentos.editado_en_panel is
  'Cuándo se retocó en el panel un albarán o una factura importados de Factusol; desde entonces la importación no lo pisa.';

create or replace function public.ventas_documento_antes()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_cfg public.ventas_config;
  v_interno boolean := public.ventas_interno();
  v_cerrado boolean;
  v_libres text[];
  t record;
begin
  if public.ventas_importando() then
    -- Un albarán o una factura de Factusol ya retocados en el panel no los pisa una nueva importación; solo se pone
    -- al día lo cobrado, que sale de los cobros que sí se vuelven a traer.
    if tg_op = 'UPDATE' and old.editado_en_panel is not null then
      old.cobrado := new.cobrado;
      old.estado_cobro := new.estado_cobro;
      return old;
    end if;
    -- Lo importado entra tal cual; el contador se pone al día para que el panel no repita un número.
    if new.numero is not null then
      insert into public.ventas_numeracion as c (tipo, ejercicio, serie, ultimo) values (new.tipo, new.ejercicio, new.serie, new.numero)
      on conflict (tipo, ejercicio, serie) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
    end if;
    new.actualizado_en := now();
    return new;
  end if;

  if tg_op = 'INSERT' then
    select * into v_cfg from public.ventas_config where id = 1;
    new.origen := 'panel';
    new.fecha := coalesce(new.fecha, current_date);
    new.ejercicio := extract(year from new.fecha)::integer;
    if new.serie is null or btrim(new.serie) = '' then
      new.serie := case
        when new.tipo = 'presupuesto' then v_cfg.serie_presupuesto
        when new.tipo = 'albaran' then v_cfg.serie_albaran
        when new.rectifica_id is not null then v_cfg.serie_rectificativa
        else v_cfg.serie_factura end;
    end if;
    new.serie := upper(new.serie);
    new.cobrado := 0;
    new.estado_cobro := 'pendiente';
    new.emitida_en := null;
    if new.tipo = 'factura' then
      new.estado := 'borrador';
      new.numero := null;
    else
      new.estado := case when new.tipo = 'presupuesto' then coalesce(new.estado, 'pendiente') else 'pendiente' end;
      new.numero := public.ventas_siguiente_numero(new.tipo, new.ejercicio, new.serie);
    end if;
    if new.tipo = 'presupuesto' and new.validez_dias is null then new.validez_dias := v_cfg.validez_presupuesto_dias; end if;
    new.neto := 0; new.base_imponible := 0; new.cuota_iva := 0; new.cuota_recargo := 0; new.retencion_importe := 0;
    new.total := 0; new.desglose := '[]'::jsonb;
    return new;
  end if;

  -- UPDATE
  new.tipo := old.tipo;
  new.origen := old.origen;
  new.creado_en := old.creado_en;
  new.creado_por := old.creado_por;
  new.rectifica_id := old.rectifica_id;
  new.actualizado_en := now();
  -- Cerrado: solo los presupuestos de Factusol (los albaranes y las facturas, también las emitidas, se editan).
  v_cerrado := old.origen = 'factusol' and old.tipo = 'presupuesto';

  if not v_interno then
    new.cobrado := old.cobrado;
    new.estado_cobro := old.estado_cobro;
    new.emitida_en := old.emitida_en;
    if v_cerrado then
      -- Cerrado: solo las notas privadas y el proyecto; en presupuestos de Factusol, también el estado.
      v_libres := array['notas_privadas', 'proyecto_id', 'actualizado_en'];
      if old.tipo = 'presupuesto' then v_libres := v_libres || array['estado']; end if;
      if (to_jsonb(new) - v_libres) is distinct from (to_jsonb(old) - v_libres) then
        raise exception 'ventas_documento_cerrado: este documento ya no se puede cambiar' using errcode = 'P0001';
      end if;
      return new;
    end if;
    if old.tipo = 'factura' and old.estado = 'borrador' and old.origen = 'panel' then
      -- Borrador: sigue sin número hasta emitirse (ventas_emitir_factura).
      new.estado := 'borrador';
      new.numero := null;
      new.serie := upper(coalesce(nullif(btrim(new.serie), ''), old.serie));
      new.ejercicio := extract(year from new.fecha)::integer;
    else
      new.numero := old.numero;
      new.serie := old.serie;
      new.ejercicio := old.ejercicio;
      -- «Facturado» lo pone la base al pasar el albarán a factura; una factura emitida sigue emitida, con su fecha
      -- (la de emisión, que va en orden con su número).
      if old.tipo in ('albaran', 'factura') then new.estado := old.estado; end if;
      if old.tipo = 'factura' then new.fecha := old.fecha; end if;
    end if;
  end if;

  -- Totales: solo en lo que se edita en el panel (lo cerrado y lo de Factusol sin retocar conservan los suyos).
  if old.origen = 'panel' or new.editado_en_panel is not null then
    select * into t from public.ventas_calcular(new.id, new.regimen_iva, new.recargo_equivalencia, new.descuento_pct,
                                                new.pronto_pago_pct, new.retencion_pct);
    new.neto := t.neto; new.base_imponible := t.base_imponible; new.cuota_iva := t.cuota_iva;
    new.cuota_recargo := t.cuota_recargo; new.retencion_importe := t.retencion_importe; new.total := t.total;
    new.desglose := t.desglose;
  end if;
  return new;
end;
$$;

create or replace function public.ventas_linea_antes()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  d record;
  v_id uuid := case when tg_op = 'DELETE' then old.documento_id else new.documento_id end;
begin
  if public.ventas_importando() then
    -- Las líneas de un albarán o una factura de Factusol retocados en el panel se quedan como las dejó el panel.
    if exists (select 1 from public.ventas_documentos x where x.id = v_id and x.editado_en_panel is not null) then return null; end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select tipo, estado, origen into d from public.ventas_documentos where id = v_id;
  -- Sin documento: se está borrando en cascada con él (ya lo comprobó ventas_documento_borrar).
  if found and d.origen = 'factusol' and d.tipo = 'presupuesto' then
    raise exception 'ventas_documento_cerrado: este documento ya no se puede cambiar' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' then new.documento_id := old.documento_id; end if;
  new.importe := round(new.cantidad * new.precio * (1 - new.dto1 / 100) * (1 - new.dto2 / 100) * (1 - new.dto3 / 100), 2);
  return new;
end;
$$;

create or replace function public.ventas_guardar_documento(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := p_id;
  d public.ventas_documentos;
  l jsonb;
  v_pos integer := 0;
  v_asiento uuid;
begin
  perform public.ventas_exigir_edicion();
  if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(coalesce(p -> 'lineas', '[]'::jsonb)) <> 'array' then
    raise exception 'ventas_documento_no_valido' using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p -> 'lineas', '[]'::jsonb)) > 500 then
    raise exception 'ventas_documento_no_valido: demasiadas líneas (máximo 500)' using errcode = 'P0001';
  end if;
  if v_id is null then
    insert into public.ventas_documentos (tipo, serie, ejercicio, fecha, estado, cliente_nombre)
    values (p ->> 'tipo', coalesce(p ->> 'serie', ''), 2000, coalesce((p ->> 'fecha')::date, current_date),
            coalesce(p ->> 'estado', 'pendiente'), coalesce(nullif(btrim(p ->> 'cliente_nombre'), ''), '(sin nombre)'))
    returning id into v_id;
  else
    select * into d from public.ventas_documentos where id = v_id for update;
    if not found then raise exception 'ventas_no_encontrada: no existe ese documento' using errcode = 'P0001'; end if;
    if d.origen = 'factusol' and d.tipo = 'presupuesto' then
      raise exception 'ventas_documento_cerrado: este documento ya no se puede cambiar' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('ventas.sin_recalculo', '1', true);
  delete from public.ventas_lineas where documento_id = v_id;
  for l in select * from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    insert into public.ventas_lineas (documento_id, posicion, articulo_id, codigo, descripcion, cantidad, alto, ancho, precio,
                                      dto1, dto2, dto3, iva_pct, coste)
    values (v_id, v_pos, nullif(l ->> 'articulo_id', '')::uuid, nullif(left(btrim(l ->> 'codigo'), 30), ''),
            coalesce(l ->> 'descripcion', ''), coalesce((l ->> 'cantidad')::numeric, 1), (l ->> 'alto')::numeric,
            (l ->> 'ancho')::numeric, coalesce((l ->> 'precio')::numeric, 0), coalesce((l ->> 'dto1')::numeric, 0),
            coalesce((l ->> 'dto2')::numeric, 0), coalesce((l ->> 'dto3')::numeric, 0),
            coalesce((l ->> 'iva_pct')::numeric, 21), coalesce((l ->> 'coste')::numeric, 0));
  end loop;
  perform set_config('ventas.sin_recalculo', '', true);

  -- La cabecera al final: su disparador suma las líneas nuevas.
  update public.ventas_documentos set
      serie = coalesce(nullif(btrim(p ->> 'serie'), ''), serie),
      fecha = coalesce((p ->> 'fecha')::date, fecha),
      estado = coalesce(p ->> 'estado', estado),
      cliente_id = nullif(p ->> 'cliente_id', '')::uuid,
      cliente_nombre = coalesce(nullif(btrim(p ->> 'cliente_nombre'), ''), '(sin nombre)'),
      cliente_nif = nullif(btrim(p ->> 'cliente_nif'), ''),
      cliente_direccion = nullif(btrim(p ->> 'cliente_direccion'), ''),
      cliente_cp = nullif(btrim(p ->> 'cliente_cp'), ''),
      cliente_poblacion = nullif(btrim(p ->> 'cliente_poblacion'), ''),
      cliente_provincia = nullif(btrim(p ->> 'cliente_provincia'), ''),
      cliente_pais = nullif(btrim(p ->> 'cliente_pais'), ''),
      cliente_telefono = nullif(btrim(p ->> 'cliente_telefono'), ''),
      cliente_email = nullif(btrim(p ->> 'cliente_email'), ''),
      regimen_iva = coalesce(p ->> 'regimen_iva', 'general'),
      recargo_equivalencia = coalesce((p ->> 'recargo_equivalencia')::boolean, false),
      descuento_pct = coalesce((p ->> 'descuento_pct')::numeric, 0),
      pronto_pago_pct = coalesce((p ->> 'pronto_pago_pct')::numeric, 0),
      retencion_pct = coalesce((p ->> 'retencion_pct')::numeric, 0),
      forma_pago_id = nullif(p ->> 'forma_pago_id', '')::uuid,
      vencimientos = case when jsonb_typeof(p -> 'vencimientos') = 'array' then p -> 'vencimientos' else '[]'::jsonb end,
      referencia = nullif(btrim(p ->> 'referencia'), ''),
      observaciones = nullif(btrim(p ->> 'observaciones'), ''),
      notas_privadas = nullif(btrim(p ->> 'notas_privadas'), ''),
      validez_dias = coalesce((p ->> 'validez_dias')::integer, validez_dias),
      motivo_rectificacion = nullif(btrim(p ->> 'motivo_rectificacion'), ''),
      proyecto_id = nullif(p ->> 'proyecto_id', '')::uuid,
      editado_en_panel = case when origen = 'factusol' then now() else editado_en_panel end
   where id = v_id;

  -- Una factura del panel ya emitida: lo cobrado se compara con el total nuevo y, si está en ContaGlass, su asiento
  -- se rehace con los importes nuevos (con ContaGlass sin instalar, no hay nada que rehacer).
  if d.id is not null and d.tipo = 'factura' and d.estado = 'emitida' and d.origen = 'panel' then
    perform public.ventas_apuntar_cobrado(v_id);
    if to_regclass('public.conta_asientos') is not null then
      execute 'select id from public.conta_asientos where ventas_documento_id = $1' into v_asiento using v_id;
      if v_asiento is not null then
        execute 'select public.conta_escribir_asiento($1, public.conta_asiento_de_factura($2), ''factuglass'', $2, null)' using v_asiento, v_id;
      end if;
    end if;
  end if;
  return v_id;
end;
$$;

notify pgrst, 'reload schema';
