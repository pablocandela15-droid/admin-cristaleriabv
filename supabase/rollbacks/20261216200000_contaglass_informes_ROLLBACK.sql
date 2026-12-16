-- Vuelta atrás de 20261216200000_contaglass_informes.sql: se quitan las funciones de los informes de ContaGlass.
-- Solo eran de lectura: no se pierde ningún dato.
drop function if exists public.conta_asientos_descuadrados(integer);
drop function if exists public.conta_extracto(integer, text, text, date, date);
drop function if exists public.conta_diario(integer, date, date, integer, integer, integer, integer);
drop function if exists public.conta_saldos_mensuales(integer, text, text, integer, text[]);
drop function if exists public.conta_saldos_cuentas(integer, date, date, text, text, integer[], text[]);
drop function if exists public.conta_tipos_asientos(integer);
drop function if exists public.conta_en_rango(text, text, text);
notify pgrst, 'reload schema';
