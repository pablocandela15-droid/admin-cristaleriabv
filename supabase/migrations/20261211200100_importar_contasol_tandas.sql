-- ============================================================================
-- Importar de ContaSOL: más margen de tiempo y búsqueda rápida del asiento — 11/12/2026
-- ----------------------------------------------------------------------------
-- Segunda parte de 20261211200000_importar_factusol_tandas.sql (allí está el porqué).
-- Antes: conta_importar_contasol tenía los 8 segundos de cualquier petición del panel y, para saber si un asiento ya
--   había llegado en una importación anterior, lo buscaba por fecha, número y diario sin un índice que le sirviera (el
--   que hay empieza por el ejercicio): cada asiento recorría todos los del diario, cada vez más lento según se llenaba.
-- Ahora: 45 segundos (PostgREST aplica a la transacción el statement_timeout puesto en la función) y un índice propio
--   para esa búsqueda. El panel, además, manda tandas que se ajustan solas (src/lib/importarPorTandas.ts) en vez de
--   bloques fijos de 1200 apuntes.
-- Vuelta atrás: supabase/rollbacks/20261211200100_importar_contasol_tandas_ROLLBACK.sql
-- ============================================================================
alter function public.conta_importar_contasol(jsonb) set statement_timeout = '45s';
create index if not exists conta_asientos_contasol_idx on public.conta_asientos (fecha, numero, diario) where origen = 'contasol';

-- Que la API se entere ya del nuevo margen de la función.
notify pgrst, 'reload schema';
