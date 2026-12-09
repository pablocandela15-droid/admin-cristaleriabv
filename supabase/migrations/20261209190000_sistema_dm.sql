-- «Dominó» pasa a llamarse «Sistema DM» (petición de Pablo, 09/12/2026).
-- El identificador interno sigue siendo 'domino' (y la URL /servicios/domino): solo cambia el nombre visible.
-- Vuelta atrás: supabase/rollbacks/20261209190000_sistema_dm_ROLLBACK.sql

-- 1. Nombre de la categoría en presupuestos y calculadora (si el catálogo no lo cambia).
create or replace function public.web_nombre_categoria(p_categoria text)
returns text language sql stable security definer set search_path = public
as $$
  select coalesce(
    nullif(btrim((select t.catalogo #>> array['categorias', p_categoria, 'nombre'] from public.web_tarifas t where t.id = 1)), ''),
    case p_categoria
      when 'mamparas' then 'Mampara a medida'
      when 'domino' then 'Sistema DM'
      when 'espejos' then 'Espejo a medida'
      when 'cerramientos' then 'Cerramiento'
      when 'aluminio' then 'Carpintería de aluminio'
      when 'barandillas' then 'Barandilla'
      when 'armarios' then 'Puertas de armario'
      when 'otros' then 'Cristal a medida'
    end,
    p_categoria)
$$;

-- 2. El chat de la web reconoce «Sistema DM» (y sigue entendiendo «dominó»).
create or replace function public.web_chat_sinonimos_servicio(p_slug text)
returns text[]
language sql immutable parallel safe
set search_path = ''
as $$
  select case p_slug
    when 'mamparas' then array['mampara', 'mamparas', 'maparas', 'ducha', 'baño', 'bano', 'bañera', 'banera', 'plato', 'plato de ducha',
                               'ducha de obra', 'walk-in', 'corredera', 'abatible', 'antical', 'perfil', 'perfileria']
    when 'aluminio' then array['ventana', 'ventanas', 'puerta', 'puertas', 'balconera', 'pvc', 'aluminio', 'carpinteria',
                               'oscilobatiente', 'corredera', 'doble acristalamiento', 'climalit', 'aislar', 'ruido', 'frio', 'calor']
    when 'cerramientos' then array['cerramiento', 'cerrar', 'terraza', 'balcon', 'porche', 'atico', 'acristalar', 'cortina de cristal']
    when 'barandillas' then array['barandilla', 'barandillas', 'baranda', 'escalera', 'balcon', 'piscina', 'terraza', 'pasamanos', 'vidrio laminado']
    when 'espejos' then array['espejo', 'espejos', 'redondo', 'biselado', 'canto pulido', 'gimnasio', 'recibidor', 'cuerpo entero']
    when 'armarios' then array['armario', 'armarios', 'terraza', 'lavadero', 'vestidor', 'puertas correderas', 'lacado']
    when 'domino' then array['sistema dm', 'dm', 'dominó', 'domino', 'divisor', 'separar', 'separador', 'cocina', 'salon', 'despacho', 'oficina',
                             'puerta de cristal', 'pivotante', 'corredera', 'cassette', 'tabique']
    when 'otros' then array['cristal', 'mesa', 'sobremesa', 'estanteria', 'vitrina', 'cuadro', 'roto', 'rota', 'rotura', 'cambiar',
                            'sustituir', 'reponer', 'a medida', 'cortar']
    else array[]::text[]
  end
$$;

-- 3. Texto fijo del chat sobre la calculadora.
update public.web_chat_conocimiento
   set texto = replace(texto, 'cristal dominó (divisores y puertas)', 'Sistema DM (divisores y puertas)')
 where id = 'web-calculadora';

-- 4. Nombre del servicio en el contenido de la web (el chat se rehace solo con el trigger de web_contenido).
update public.web_contenido
   set valor = jsonb_set(valor, '{domino,name}', '"Sistema DM"')
 where clave = 'servicios'
   and valor #>> '{domino,name}' = 'Dominó';

-- 5. Álbumes de fotos con el nombre antiguo.
update public.web_albumes set titulo = 'Sistema DM' where servicio = 'domino' and titulo = 'Dominó';
