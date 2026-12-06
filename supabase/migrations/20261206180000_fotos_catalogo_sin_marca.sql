-- ============================================================================
--  Fotos del catálogo de mamparas sin la marca del fabricante en el nombre
-- ----------------------------------------------------------------------------
--  Antes: id «profiltek-sa310-negro» e imagen «/conocimiento/profiltek/profiltek-sa310-negro.webp».
--  Se veía en la barra de direcciones (presupuesto desde el chat, /simulador?foto=…).
--  Ahora: id «sa310-negro» e imagen «/conocimiento/mamparas/sa310-negro.webp» (la web ya sirve las fotos ahí y
--  redirige las rutas antiguas). También las variantes de color del simulador que salen de esas fotos.
--  Solo cambian los nombres: el catálogo, el proveedor (que no se enseña) y los atributos siguen igual.
--  Vuelta atrás: supabase/rollbacks/20261206180000_fotos_catalogo_sin_marca_ROLLBACK.sql
-- ============================================================================

update public.chat_fotos_conocimiento
   set id = regexp_replace(id, '^profiltek-', ''),
       imagen = '/conocimiento/' || categoria || '/' || regexp_replace(id, '^profiltek-', '') || '.webp'
 where catalogo_id = 'profiltek--catalogo-seleccion-2026-27'
   and id like 'profiltek-%'
   and imagen like '/conocimiento/profiltek/%';

update public.web_simulador_vistas
   set foto_origen = regexp_replace(foto_origen, '^profiltek-', '')
 where foto_origen like 'profiltek-%';
