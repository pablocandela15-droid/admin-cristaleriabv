-- Vuelta atrás de 20261215160000_ventas_codigos_automaticos.sql: se quita la función del siguiente código. Los
-- códigos ya puestos a clientes y artículos se quedan.
drop function if exists public.ventas_siguiente_codigo(text);
comment on column public.clientes.codigo is 'Código de cliente de Factusol (CODCLI). Null en los que se crean en el panel.';
