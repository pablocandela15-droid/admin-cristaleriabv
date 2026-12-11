-- Vuelta atrás de 20261211200100_importar_contasol_tandas.sql: conta_importar_contasol vuelve al margen de tiempo
-- general (8 segundos) y se quita el índice de los asientos importados de ContaSOL. No se pierde ningún dato.
alter function public.conta_importar_contasol(jsonb) reset statement_timeout;
drop index if exists public.conta_asientos_contasol_idx;
notify pgrst, 'reload schema';
