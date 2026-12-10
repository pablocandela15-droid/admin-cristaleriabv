-- ============================================================================
--  Vuelta atrás de 20261210200000_contaglass.sql (ContaGlass, fase 1)
-- ----------------------------------------------------------------------------
--  Quita el plan de cuentas, el diario, los libros de IVA, los ejercicios y
--  los ajustes de ContaGlass, y las cuentas contables añadidas a clientes,
--  familias, artículos y formas de pago de FactuGlass. ¡Borra los asientos
--  guardados! (ContaSOL sigue teniendo los suyos; lo hecho en el panel,
--  expórtalo antes.) Las facturas y los cobros de FactuGlass no se tocan.
-- ============================================================================

drop function if exists public.conta_importar_contasol(jsonb);
drop function if exists public.conta_resumen();
drop function if exists public.conta_mayor(text, integer, date, date);
drop function if exists public.conta_sumas_y_saldos(integer, date, date, integer);
drop function if exists public.conta_traspasados(uuid[]);
drop function if exists public.conta_traspasar_factura(uuid);
drop function if exists public.conta_traspasar_ventas(date, date, boolean, boolean, boolean);
drop function if exists public.conta_asiento_de_cobro(uuid);
drop function if exists public.conta_asiento_de_factura(uuid);
drop function if exists public.conta_ap(jsonb, text, text, numeric, text, text);
drop function if exists public.conta_cuenta_de_cliente(uuid, text, text);
drop function if exists public.conta_guardar_ejercicio(integer, date, date, boolean);
drop function if exists public.conta_puntear(uuid[], boolean);
drop function if exists public.conta_borrar_asiento(uuid);
drop function if exists public.conta_guardar_asiento(uuid, jsonb);
drop function if exists public.conta_escribir_asiento(uuid, jsonb, text, uuid, uuid);
drop function if exists public.conta_escribir_iva(uuid, uuid, smallint, date, jsonb, text);

drop table if exists public.conta_iva;
drop table if exists public.conta_apuntes;
drop table if exists public.conta_asientos;
drop table if exists public.conta_numeracion;
drop table if exists public.conta_cuentas;
drop table if exists public.conta_ejercicios;
drop table if exists public.conta_config;

do $$
begin
  if to_regclass('public.clientes') is not null then
    alter table public.clientes drop column if exists cuenta_contable;
  end if;
  if to_regclass('public.ventas_familias') is not null then
    alter table public.ventas_familias drop column if exists cuenta_ventas;
  end if;
  if to_regclass('public.ventas_articulos') is not null then
    alter table public.ventas_articulos drop column if exists cuenta_ventas;
  end if;
  if to_regclass('public.ventas_formas_pago') is not null then
    alter table public.ventas_formas_pago drop column if exists cuenta_cobro;
  end if;
end;
$$;

drop function if exists public.conta_siguiente(smallint, text);
drop function if exists public.conta_ejercicio_de(date);
drop function if exists public.conta_asegurar_cuenta(text, text, text);
drop function if exists public.conta_cuenta_completa(text);
drop function if exists public.conta_config_despues();
drop function if exists public.conta_config_al_editar();
drop function if exists public.conta_cuenta_antes();
drop function if exists public.conta_exigir_lectura();
drop function if exists public.conta_exigir_edicion();
drop function if exists public.conta_importando();
