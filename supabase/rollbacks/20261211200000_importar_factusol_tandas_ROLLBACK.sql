-- Vuelta atrás de 20261211200000_importar_factusol_tandas.sql: ventas_importar_factusol vuelve al margen de tiempo
-- general (8 segundos). No se pierde ningún dato.
alter function public.ventas_importar_factusol(jsonb) reset statement_timeout;
notify pgrst, 'reload schema';
