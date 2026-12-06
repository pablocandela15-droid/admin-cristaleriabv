-- Vuelta atrás de 20261206180000_fotos_catalogo_sin_marca.sql: vuelve a los nombres con la marca.
-- (La web redirige las rutas antiguas a las nuevas: si se vuelve atrás aquí, las fotos se siguen viendo.)

update public.chat_fotos_conocimiento
   set id = 'profiltek-' || id,
       imagen = '/conocimiento/profiltek/profiltek-' || id || '.webp'
 where catalogo_id = 'profiltek--catalogo-seleccion-2026-27'
   and id not like 'profiltek-%'
   and imagen like '/conocimiento/' || categoria || '/%';

update public.web_simulador_vistas
   set foto_origen = 'profiltek-' || foto_origen
 where modelo_id like 'profiltek--catalogo-seleccion-2026-27:%'
   and foto_origen not like 'profiltek-%';
