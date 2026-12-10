-- ============================================================================
--  Vuelta atrás de 20261210100000_ventas.sql (Ventas, fase 1)
-- ----------------------------------------------------------------------------
--  Quita artículos, presupuestos, albaranes, facturas a clientes, cobros,
--  formas de pago y ajustes de Ventas, y los datos fiscales añadidos a los
--  clientes. ¡Borra los documentos guardados y los clientes que llegaron de
--  Factusol! (Factusol sigue teniendo los suyos; lo hecho en el panel,
--  expórtalo antes.) Los clientes de Proyectos se quedan como estaban.
-- ============================================================================

-- La auditoría de clientes vuelve a ser la de siempre (la de Ventas depende de una función que se va).
do $$
begin
  if to_regclass('public.clientes') is not null and to_regprocedure('public.fn_registrar_auditoria()') is not null then
    drop trigger if exists trg_auditoria on public.clientes;
    create trigger trg_auditoria after insert or update or delete on public.clientes
      for each row execute function public.fn_registrar_auditoria();
  end if;
end;
$$;

drop function if exists public.ventas_resumen();
drop function if exists public.ventas_importar_config_factusol(jsonb);
drop function if exists public.ventas_importar_factusol(jsonb);
drop function if exists public.ventas_rectificar(uuid, text);
drop function if exists public.ventas_convertir(uuid[], text);
drop function if exists public.ventas_emitir_factura(uuid, date);
drop function if exists public.ventas_guardar_documento(uuid, jsonb);

drop table if exists public.ventas_cobros;
drop table if exists public.ventas_relaciones;
drop table if exists public.ventas_lineas;
drop table if exists public.ventas_documentos;
drop table if exists public.ventas_numeracion;
drop table if exists public.ventas_articulos;
drop table if exists public.ventas_familias;

do $$
begin
  if to_regclass('public.clientes') is not null then
    drop policy if exists clientes_lectura_ventas on public.clientes;
    drop policy if exists clientes_alta_ventas on public.clientes;
    drop policy if exists clientes_cambio_ventas on public.clientes;
    -- Los que llegaron de Factusol y no se usan en Proyectos ni en Visitas se van; los demás se quedan.
    begin
      delete from public.clientes c
       where c.importado_de = 'factusol' and not c.en_proyectos
         and not exists (select 1 from public.proyectos p where p.cliente_id = c.id);
    exception when foreign_key_violation then
      null; -- alguno está enlazado desde otra parte: se queda
    end;
    drop index if exists public.clientes_codigo_uidx;
    drop index if exists public.clientes_nif_idx;
    alter table public.clientes
      drop column if exists codigo, drop column if exists nombre_comercial, drop column if exists cp,
      drop column if exists provincia, drop column if exists pais, drop column if exists movil,
      drop column if exists contacto, drop column if exists forma_pago_id, drop column if exists regimen_iva,
      drop column if exists recargo_equivalencia, drop column if exists retencion_pct,
      drop column if exists descuento_pct, drop column if exists iban, drop column if exists en_proyectos,
      drop column if exists importado_de;
  end if;
end;
$$;

drop table if exists public.ventas_formas_pago;
drop table if exists public.ventas_config;

drop function if exists public.ventas_relacion_despues_baja();
drop function if exists public.ventas_cobro_despues();
drop function if exists public.ventas_apuntar_cobrado(uuid);
drop function if exists public.ventas_cobro_antes();
drop function if exists public.ventas_lineas_despues();
drop function if exists public.ventas_linea_antes();
drop function if exists public.ventas_documento_borrar();
drop function if exists public.ventas_documento_antes();
drop function if exists public.ventas_siguiente_numero(text, integer, text);
drop function if exists public.ventas_calcular(uuid, text, boolean, numeric, numeric, numeric);
drop function if exists public.ventas_recargo_de(numeric);
drop function if exists public.ventas_marcar_actualizado();
drop function if exists public.ventas_config_al_editar();
drop function if exists public.ventas_exigir_edicion();
drop function if exists public.ventas_interno();
drop function if exists public.ventas_importando();
