-- ============================================================================
--  Vuelta atrás de 20261204230000_web_chat_conocimiento.sql
-- ----------------------------------------------------------------------------
--  Quita la base de conocimiento del chat de la web (tabla, trigger, búsqueda y
--  funciones auxiliares). La función web-chat sigue funcionando: si la búsqueda
--  falla, responde solo con Web › Contenido, como antes.
-- ============================================================================

drop trigger if exists web_chat_conocimiento_contenido on public.web_contenido;
drop function if exists public.web_chat_conocimiento_tras_contenido();
drop function if exists public.web_chat_conocimiento_rehacer();
drop function if exists public.web_chat_buscar(text, integer);
drop table if exists public.web_chat_conocimiento;
drop function if exists public.web_chat_palabras(text);
drop function if exists public.web_chat_sinonimos_servicio(text);
drop function if exists public.web_chat_cabecera(text, text[]);
drop function if exists public.web_chat_normalizar(text);
