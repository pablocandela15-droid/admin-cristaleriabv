-- Vuelta atrás de 20261202210000_catalogos_conocimiento.sql (las páginas importadas se quedan).
drop function if exists public.chat_catalogos_quitar(text);
drop function if exists public.chat_catalogos_importar(jsonb);
drop function if exists public.chat_catalogos_resumen();
