-- Vuelta atrás de 20261201140000_proyectos_chat.sql
drop function if exists public.chat_buscar_proyectos(text, integer);
drop function if exists public.chat_buscar_facturas(text, text, date, date, integer);
drop function if exists public.chat_buscar_catalogos(text, integer);
drop function if exists public.chat_consulta_texto(text);
drop table if exists public.catalogos_paginas;
