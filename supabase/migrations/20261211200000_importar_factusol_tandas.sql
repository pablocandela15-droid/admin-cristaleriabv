-- ============================================================================
-- Importar de Factusol: más margen de tiempo — 11/12/2026
-- ----------------------------------------------------------------------------
-- Antes: importando Factusol en producción, dos bloques se cortaron con «canceling statement due to statement
--   timeout» (uno de documentos y el del rastro entre documentos). El panel mandaba bloques de tamaño fijo (60
--   documentos, 1000 relaciones) y la base corta a los 8 segundos toda petición del panel; con el servidor cargado por
--   la propia importación (hasta una tarea programada que tarda 30 ms pasó de 1 segundo), un bloque que suele tardar
--   1 segundo pasó de 8.
-- Ahora:
--   · El panel manda tandas que se ajustan solas a lo que tarde el servidor y repite sola la que se corte
--     (src/lib/importarPorTandas.ts): lo normal es que ninguna pase de unos pocos segundos.
--   · ventas_importar_factusol tiene 45 segundos en vez de 8, como colchón. PostgREST aplica a la transacción el
--     statement_timeout puesto en la función («hoisted function settings»), así que vale para la llamada del panel.
--     La función no cambia.
-- La parte de ContaSOL va en la migración siguiente (20261211200100_importar_contasol_tandas.sql).
-- Vuelta atrás: supabase/rollbacks/20261211200000_importar_factusol_tandas_ROLLBACK.sql
-- ============================================================================
alter function public.ventas_importar_factusol(jsonb) set statement_timeout = '45s';

-- Que la API se entere ya del nuevo margen de la función.
notify pgrst, 'reload schema';
