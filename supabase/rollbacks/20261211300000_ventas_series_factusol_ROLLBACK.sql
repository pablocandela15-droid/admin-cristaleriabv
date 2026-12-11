-- Vuelta atrás de 20261211300000_ventas_series_factusol.sql: se quitan las funciones de series de Factusol y la lista
-- de series excluidas (la importación vuelve a traerlas todas). Los documentos ya borrados no vuelven: para
-- recuperarlos hay que importar otra vez de Factusol.
drop function if exists public.ventas_readmitir_series_factusol(text[]);
drop function if exists public.ventas_quitar_series_factusol(text[], integer);
drop function if exists public.ventas_series_previsto(text[]);
drop function if exists public.ventas_series_factusol();
drop function if exists public.ventas_series_bloqueados(text[]);
drop table if exists public.ventas_series_excluidas;
notify pgrst, 'reload schema';
