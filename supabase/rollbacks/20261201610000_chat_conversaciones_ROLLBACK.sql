-- Vuelta atrás de 20261201610000_chat_conversaciones.sql (borra el historial del chat).
drop table if exists public.chat_conversaciones;
drop function if exists public.chat_conversaciones_tocar();
-- La tabla queda en la lista de exclusión de la auditoría: no molesta si no existe.
