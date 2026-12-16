-- Vuelta atrás de 20261216200000_conta_traer_facturas.sql: fuera la lista de «Traer facturas», las propuestas de la IA
-- y el enlace de los asientos con las facturas de proveedor. Los asientos ya hechos se quedan (pasan a «manual») y las
-- cuentas creadas, también (pasan a «panel»). Se puede aplicar dos veces.
drop function if exists public.conta_contabilizar_facturas(jsonb);
drop function if exists public.conta_facturas_pendientes(date, date, text, boolean);
drop function if exists public.conta_escribir_asiento_factura(jsonb, bigint);
drop function if exists public.conta_asiento_de_venta_con_cuenta(uuid, text);
drop function if exists public.conta_asiento_de_factura_recibida(bigint, text, text);
drop function if exists public.conta_cuenta_de_proveedor(bigint, text);
drop function if exists public.conta_gasto_del_historial(text);
drop function if exists public.conta_cuenta_por_nif(text, text[]);
drop function if exists public.conta_numero_venta(public.ventas_documentos);
drop table if exists public.conta_propuestas_cuentas;

do $$
begin
  perform set_config('conta.importando', '1', true);
  update public.conta_asientos set origen = 'manual' where origen = 'facturas';
  update public.conta_iva set origen = 'manual' where origen = 'facturas';
  update public.conta_cuentas set origen = 'panel' where origen = 'facturas';
end;
$$;
alter table public.conta_asientos drop constraint if exists conta_asientos_origen_check;
alter table public.conta_asientos add constraint conta_asientos_origen_check check (origen in ('manual', 'factuglass', 'contasol'));
alter table public.conta_iva drop constraint if exists conta_iva_origen_check;
alter table public.conta_iva add constraint conta_iva_origen_check check (origen in ('manual', 'factuglass', 'contasol'));
alter table public.conta_cuentas drop constraint if exists conta_cuentas_origen_check;
alter table public.conta_cuentas add constraint conta_cuentas_origen_check check (origen in ('panel', 'plan', 'factuglass', 'contasol'));
alter table public.conta_asientos drop constraint if exists conta_asientos_un_origen;
drop index if exists public.conta_asientos_factura_uidx;
alter table public.conta_asientos drop column if exists factura_id;
alter table public.conta_asientos add constraint conta_asientos_un_origen check (ventas_documento_id is null or ventas_cobro_id is null);

alter table public.proveedores drop column if exists cuenta_gasto, drop column if exists cuenta_contable;
alter table public.conta_config
  drop column if exists raiz_proveedores, drop column if exists raiz_acreedores, drop column if exists cuenta_compras,
  drop column if exists cuenta_iva_soportado, drop column if exists cuenta_retenciones_practicadas, drop column if exists texto_factura_recibida;

do $$
begin
  if to_regclass('public.ia_modelo_funcion') is not null then delete from public.ia_modelo_funcion where funcion = 'conta-cuentas-ia'; end if;
  if to_regclass('public.ia_funciones') is not null then update public.ia_funciones set activo = false where funcion = 'conta-cuentas-ia'; end if;
end;
$$;
