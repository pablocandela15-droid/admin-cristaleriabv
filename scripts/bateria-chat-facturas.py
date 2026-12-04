#!/usr/bin/env python3
# Batería de precisión del chat de facturas (docs/CHAT-FACTURAS.md, apartado 7). Escribe en la salida el SQL de una
# parte de la batería; se pega en el editor SQL de Supabase (solo lee: nunca escribe nada). Cada pregunta se comprueba
# contra un SQL independiente sobre los datos, no contra la propia función.
#
#   python3 scripts/bateria-chat-facturas.py A        proveedores aproximados
#   python3 scripts/bateria-chat-facturas.py B1|B2|B3 productos (en tres tandas: el editor corta a los 60 s)
#   python3 scripts/bateria-chat-facturas.py CDE      totales, facturas concretas y últimas compras
#   python3 scripts/bateria-chat-facturas.py NUEVAS   las 37 preguntas que no se usaron para ajustar
#
# Con un segundo argumento se cambia el esquema de las funciones (por defecto public; pg_temp para probar versiones
# nuevas sin tocar nada, creándolas antes en la misma consulta).
import sys, json
parte = sys.argv[1] if len(sys.argv) > 1 else "A"
S = sys.argv[2] if len(sys.argv) > 2 else "public"
def q(s): return "'" + s.replace("'", "''") + "'"
casos = []
# A. Proveedores aproximados: pregunta -> regex (sobre texto_busqueda_compras(nombre)) de los proveedores correctos
A = [
 ("hierros jativa", "hierros jativa"), ("HIERROS JATIBA", "hierros jativa"), ("jativa", "hierros jativa"),
 ("hierros granja", "hierros granja"), ("granja", "hierros granja"), ("hierros", "^hierros"),
 ("aramar", "aramar"), ("aramr", "aramar"), ("arammar", "aramar"), ("Aramar SL", "aramar"),
 ("f sola", "f\\.? ?sola"), ("fsola", "f\\.? ?sola"), ("F.Sola", "f\\.? ?sola"), ("cristaleria sola", "f\\.? ?sola"),
 ("herrajes elche", "herrajes elche"), ("herrajes elx", "herrajes elche"), ("herajes elche", "herrajes elche"),
 ("viatek", "viatek"), ("biatek", "viatek"), ("sedatec", "sedatec"), ("sedatek", "sedatec"),
 ("avatel", "avatel"), ("asesoria", "asesores"), ("imperi", "imperi12"), ("aspy", "aspy"),
 ("maside", "maside"), ("sumiglas", "sumiglas"), ("sumiglass", "sumiglas"), ("quimired", "quimired"),
 ("air liquide", "air liquide"), ("gonzauto", "gonzauto"), ("aceros y perfiles", "aceros y perfiles"),
 ("aceros elche", "aceros y perfiles"), ("persianas levante", "persianas levante"), ("berner", "berner"),
 ("b2mobility", "b2mobility"), ("amador", "amador"), ("gonzalvez construccion", "construccion gonzalvez"),
 ("axarnet", "axarnet"), ("hercan", "hercan"),
 ("la gestoria", "imperi12"), ("la gasolinera", "b2mobility"), ("el hosting", "axarnet"), ("prevencion", "aspy"), ("neumaticos", "neumaticos"), ("oxigeno", "air liquide"),
]
for i, (p, rx) in enumerate(A):
    casos.append(("A", f"Proveedor «{p}»", f"""(with r as (select distinct texto_busqueda_compras(pr.nombre) n from {S}.chat_proveedores_coinciden({q(p)}) c join proveedores pr on pr.id=c.proveedor_id),
      t as (select distinct texto_busqueda_compras(nombre) n from proveedores where texto_busqueda_compras(nombre) ~ {q(rx)})
      select (select count(*) from t) > 0 and not exists (select n from r except select n from t) and not exists (select n from t except select n from r))"""))
# B. Productos: pregunta -> regex correcta (sobre nombre_busqueda). Acierto: precisión y exhaustividad >= 90 %.
B = [
 ("tornillos", "\\mtornill"), ("tornilos", "\\mtornill"), ("tornillos de broca", "tornill.*broca|broca.*tornill"),
 ("gasoil", "\\m(diesel|gasoil|gasoleo|goa)\\M"), ("diésel", "\\m(diesel|gasoil|gasoleo|goa)\\M"), ("gasoleo", "\\m(diesel|gasoil|gasoleo|goa)\\M"),
 ("gasolina", "plomo|gasolina"), ("laminado 4+4", "lamin.*4\\+4|4\\+4.*lamin"), ("LAMINAR 3+3", "lamin.*3\\+3|3\\+3.*lamin"),
 ("sikicona negra", "silicona.*negr"), ("silicoma transparente", "silicona.*transp"), ("silicona", "silicona"),
 ("cinta doble cara", "cinta.*doble cara"), ("cintas doble cara", "cinta.*doble cara"), ("goma negra 16", "goma negra n.?16"),
 ("junta epdm", "junta.*epdm|epdm.*junta"), ("guantes", "guante"), ("guantes de proteccion", "guante.*proteccion"),
 ("canto pulido", "canto pulido"), ("templado 8", "templa[dr].*(^|[^0-9.,])8 ?mm|(^|[^0-9.,])8 ?mm.*templa[dr]"),
 ("espejo", "espejo|mirror"), ("espejos", "espejo|mirror"), ("portes", "\\mportes?\\M|transporte"), ("transporte", "\\mportes?\\M|transporte"),
 ("tubo cuadrado 80x3", "tubo cuadrado 80 ?x ?3"), ("angulo 20x20", "angulo 20 ?x ?20"), ("pletina 30x3", "pletina 30 ?x ?3"),
 ("broca hierro", "broca.*hierro|hierro.*broca"), ("brocas de hierro", "broca.*hierro|hierro.*broca"), ("flexometro", "flexometro"),
 ("flexometo", "flexometro"), ("cuchilla", "cuchilla"), ("liquido mampara", "liquido.*mampara"), ("mampara liquido", "liquido.*mampara"),
 ("fsconfort 4/16/5", "(fsconfort|d\\.a\\.) 4/16/5"), ("camara 6/14", "6/14"), ("mamparas", "mampara"), ("cerradero", "cerradero"),
 ("felpudo", "felpudo"), ("taco quimico", "taco quimico"), ("poliuretano", "poliuretano"), ("guia mosquitera", "guia.*mosquit"),
 ("marco blanco", "marco.*blanco"), ("float 5 mm", "float 5($|[^0-9.,]|[.,]($|[^0-9]))"), ("vidrio float 5", "float 5($|[^0-9.,]|[.,]($|[^0-9]))"), ("arista abatida", "arista abatida"),
 ("canulas", "canula"), ("soudaflex", "soudaflex"), ("guardian sun", "guardian sun"), ("bajo emisivo", "bajo emisivo"),
 ("junquillo", "junquillo"), ("rectangular 40x20", "rectangular 40 ?x ?20"), ("t cuadrado 40", "t\\. ?cuadrado 40"),
 ("asesoria fiscal", "asesoria fiscal"), ("medicina del trabajo", "medicina del trabajo"), ("fibra 1000", "fibra 1000"),
 ("recargo energetico", "recargo energetico"), ("descuento", "^descuento"), ("acanalado", "acanalado"),
 ("servicio plataforma", "servicios? (de )?plataforma"), ("pintado", "pintad"), ("chapa", "\\mchapa"),
]
for p, rx in B:
    casos.append(("B", f"Producto «{p}»", f"""(with m as (select linea_id from {S}.chat_lineas_coincidentes({q(p)}, null)),
      t as (select id from productos_factura where nombre_busqueda ~ {q(rx)}),
      tp as (select count(*)::numeric n from m join t on t.id=m.linea_id)
      select (select count(*) from t) > 0 and (select count(*) from m) > 0
         and (select n from tp) / (select count(*) from m) >= 0.9 and (select n from tp) / (select count(*) from t) >= 0.9)"""))
# C. Totales (resumen) contra SQL independiente
def tot_prov(p, rx, desde=None, hasta=None, campo="total"):
    cond = f"texto_busqueda_compras(coalesce(pr.nombre,f.proveedor)) ~ {q(rx)}"
    if desde: cond += f" and f.fecha >= {q(desde)}"
    if hasta: cond += f" and f.fecha <= {q(hasta)}"
    args = [f"p_proveedor=>{q(p)}"] + ([f"p_desde=>{q(desde)}"] if desde else []) + ([f"p_hasta=>{q(hasta)}"] if hasta else [])
    return f"""(select abs(coalesce((select {campo} from {S}.chat_resumen_facturas({', '.join(args)}) where grupo='TOTAL'),-1) - (select sum(f.{ 'subtotal' if campo=='base' else campo}) from facturas f left join proveedores pr on pr.id=f.proveedor_id where {cond})) < 0.02)"""
C = [
 ("Gasto en Hierros Játiva en 2026", tot_prov("hierros jativa", "hierros jativa", "2026-01-01")),
 ("Gasto en Aramar en 2025", tot_prov("aramr", "aramar", "2025-01-01", "2025-12-31")),
 ("Gasto en la asesoría (todo)", tot_prov("asesoria", "asesores")),
 ("Gasto en F. Sola en 2026 (los dos registros)", tot_prov("f sola", "f\\.? ?sola", "2026-01-01")),
 ("Base de Herrajes Elche en 2024", tot_prov("herrajes elx", "herrajes elche", "2024-01-01", "2024-12-31", "base")),
 ("IVA de Viatek", tot_prov("biatek", "viatek", None, None, "iva")),
 ("Gasto en Sedatec 2025", tot_prov("sedatek", "sedatec", "2025-01-01", "2025-12-31")),
 ("Gasto en Hierros (los dos) en 2026", tot_prov("hierros", "^hierros", "2026-01-01")),
]
for p, chk in C: casos.append(("C", p, chk))
C2 = [
 ("Total de todas las facturas de 2026", f"(select abs((select total from {S}.chat_resumen_facturas(p_desde=>'2026-01-01') where grupo='TOTAL') - (select sum(total) from facturas where fecha>='2026-01-01')) < 0.02)"),
 ("IVA del 3er trimestre de 2026", f"(select abs((select iva from {S}.chat_resumen_facturas(p_desde=>'2026-07-01',p_hasta=>'2026-09-30') where grupo='TOTAL') - (select sum(iva) from facturas where fecha between '2026-07-01' and '2026-09-30')) < 0.02)"),
 ("Nº de facturas de noviembre de 2026", f"(select (select facturas from {S}.chat_resumen_facturas(p_desde=>'2026-11-01',p_hasta=>'2026-11-30') where grupo='TOTAL') = (select count(*) from facturas where fecha between '2026-11-01' and '2026-11-30'))"),
 ("Proveedor con más gasto en 2025", f"(select (select grupo from {S}.chat_resumen_facturas(p_agrupar=>'proveedor',p_desde=>'2025-01-01',p_hasta=>'2025-12-31') where grupo<>'TOTAL' limit 1) = (select coalesce(pr.nombre_comercial,pr.nombre,f.proveedor) from facturas f left join proveedores pr on pr.id=f.proveedor_id where f.fecha between '2025-01-01' and '2025-12-31' group by 1 order by sum(f.total) desc nulls last limit 1))"),
 ("Gasto de octubre de 2026 en el desglose mensual", f"(select abs((select total from {S}.chat_resumen_facturas(p_agrupar=>'mes',p_desde=>'2026-01-01') where grupo='2026-10') - (select sum(total) from facturas where fecha between '2026-10-01' and '2026-10-31')) < 0.02)"),
 ("Litros de gasoil en 2025", f"(select abs((select cantidad from {S}.chat_resumen_facturas(p_producto=>'gasoil',p_desde=>'2025-01-01',p_hasta=>'2025-12-31') where grupo='TOTAL') - (select sum(l.cantidad) from productos_factura l join facturas f on f.id=l.factura_id where l.nombre_busqueda ~ '\\m(diesel|gasoil|gasoleo|goa)\\M' and f.fecha between '2025-01-01' and '2025-12-31')) < 0.5)"),
 ("Gasto en gasolina 2025 (base de líneas)", f"(select abs((select base from {S}.chat_resumen_facturas(p_producto=>'gasolina',p_desde=>'2025-01-01',p_hasta=>'2025-12-31') where grupo='TOTAL') - (select sum(l.total) from productos_factura l join facturas f on f.id=l.factura_id where l.nombre_busqueda ~ 'plomo|gasolina' and f.fecha between '2025-01-01' and '2025-12-31')) < 0.02)"),
 ("Último precio del laminar 4+4", f"(select (select ultimo_precio from {S}.chat_resumen_facturas(p_producto=>'laminado 4+4') where grupo='TOTAL') = (select l.precio_unitario from productos_factura l join facturas f on f.id=l.factura_id where l.nombre_busqueda ~ 'lamin.*4\\+4|4\\+4.*lamin' and l.precio_unitario is not null order by f.fecha desc, f.id desc, l.id desc limit 1))"),
 ("Precio máximo de la silicona negra", f"(select (select precio_max from {S}.chat_resumen_facturas(p_producto=>'silicona negra') where grupo='TOTAL') = (select max(precio_unitario) from productos_factura where nombre_busqueda ~ 'silicona.*negr'))"),
 ("Nº de facturas con portes de Aramar", f"(select (select facturas from {S}.chat_resumen_facturas(p_producto=>'portes',p_proveedor=>'aramar') where grupo='TOTAL') = (select count(distinct f.id) from productos_factura l join facturas f on f.id=l.factura_id join proveedores pr on pr.id=f.proveedor_id where l.nombre_busqueda ~ '\\mportes?\\M|transporte' and texto_busqueda_compras(pr.nombre) ~ 'aramar'))"),
]
for p, chk in C2: casos.append(("C", p, chk))
# D. Facturas concretas
D = [
 ("Factura 2025/I-001237 de hierros (por «1237»)", f"(select exists (select 1 from {S}.chat_buscar_documentos(p_proveedor=>'hierros', p_numero=>'1237') where numero='2025/I-001237'))"),
 ("Factura FV25005669 (por «fv 25005669»)", f"(select (select numero from {S}.chat_buscar_documentos(p_numero=>'fv 25005669') limit 1)='FV25005669')"),
 ("Factura F25/4248 de Herrajes (por «f25-4248»)", f"(select (select numero from {S}.chat_buscar_documentos(p_numero=>'f25-4248') limit 1)='F25/4248')"),
 ("Factura CURF26/231806 (por «231806»)", f"(select (select numero from {S}.chat_buscar_documentos(p_numero=>'231806') limit 1)='CURF26/231806')"),
 ("Factura 25/000354 de Viatek (por «354» y biatek)", f"(select (select numero from {S}.chat_buscar_documentos(p_numero=>'354', p_proveedor=>'biatek') limit 1)='25/000354')"),
 ("Factura más cara de 2026", f"(select (select factura_id from {S}.chat_buscar_documentos(p_desde=>'2026-01-01', p_orden=>'importe_alto') limit 1) = (select id from facturas where fecha>='2026-01-01' order by total desc nulls last limit 1))"),
 ("Factura más cara de F Sola", f"(select (select factura_id from {S}.chat_buscar_documentos(p_proveedor=>'f sola', p_orden=>'importe_alto') limit 1) = (select f.id from facturas f join proveedores pr on pr.id=f.proveedor_id where texto_busqueda_compras(pr.nombre) ~ 'f\\.? ?sola' order by f.total desc nulls last limit 1))"),
 ("Nº de facturas de más de 10.000 €", f"(select (select count(*) from {S}.chat_buscar_documentos(p_importe_min=>10000, p_n=>100)) = (select count(*) from facturas where total>=10000))"),
 ("Nº de facturas sin verificar de noviembre 2026", f"(select (select count(*) from {S}.chat_buscar_documentos(p_estado=>'sin_verificar', p_desde=>'2026-11-01', p_hasta=>'2026-11-30', p_n=>100)) = (select count(*) from facturas where verificada is not true and fecha between '2026-11-01' and '2026-11-30'))"),
 ("Última factura de Avatel", f"(select (select factura_id from {S}.chat_buscar_documentos(p_proveedor=>'avatel', p_n=>1)) = (select f.id from facturas f join proveedores pr on pr.id=f.proveedor_id where pr.nombre ilike 'avatel%' order by f.fecha desc, f.id desc limit 1))"),
 ("Facturas de teléfono (proveedores de telefonía)", f"(select not exists (select 1 from {S}.chat_buscar_documentos(p_producto=>'telefono', p_n=>100) where proveedor !~* 'avatel|redes de fibra|axarnet|vodafone|movistar|orange|digi'))"),
 ("Facturas con gasoil (las 100 más recientes, conjunto exacto)", f"(select (select array_agg(factura_id order by factura_id) from {S}.chat_buscar_documentos(p_producto=>'gasoil', p_n=>100)) = (select array_agg(distinct l.factura_id order by l.factura_id) from (select l.factura_id from productos_factura l join facturas f on f.id=l.factura_id where l.nombre_busqueda ~ '\\m(diesel|gasoil|gasoleo|goa)\\M' order by f.fecha desc, f.id desc limit 100000) l where l.factura_id in (select f2.id from facturas f2 join productos_factura l2 on l2.factura_id=f2.id where l2.nombre_busqueda ~ '\\m(diesel|gasoil|gasoleo|goa)\\M' group by f2.id order by max(f2.fecha) desc, f2.id desc limit 100)))"),
]
D.append(("Tornillos de Hierros Játiva: no hay (respuesta vacía)", f"(select not exists (select 1 from {S}.chat_buscar_lineas(p_texto=>'tornillos', p_proveedor=>'hierros jatiba')))"))
D.append(("Templado de 8 en 2019 (antes de que haya datos): vacío", f"(select not exists (select 1 from {S}.chat_buscar_lineas(p_texto=>'templado 8', p_hasta=>'2019-01-01')))"))
for p, chk in D: casos.append(("D", p, chk))
# E. Última compra / precio en una línea (orden reciente)
def ultima(p, prov, rx, rxprov):
    args = f"p_texto=>{q(p)}, p_orden=>'reciente', p_n=>1" + (f", p_proveedor=>{q(prov)}" if prov else "")
    cond = f"l.nombre_busqueda ~ {q(rx)}" + (f" and texto_busqueda_compras(coalesce(pr.nombre,f.proveedor)) ~ {q(rxprov)}" if prov else "")
    return f"""(select (select fecha from {S}.chat_buscar_lineas({args})) = (select max(f.fecha) from productos_factura l join facturas f on f.id=l.factura_id left join proveedores pr on pr.id=f.proveedor_id where {cond}))"""
E = [
 ("Última vez que compramos laminar 4+4 a F Sola", ultima("laminar 4+4", "f sola", "lamin.*4\\+4|4\\+4.*lamin", "f\\.? ?sola")),
 ("Última compra de silicona negra", ultima("silicona negra", None, "silicona.*negr", None)),
 ("Última compra de tornillos a Herrajes Elche (con errata)", ultima("tornillos", "herajes elche", "\\mtornill", "herrajes elche")),
 ("Último gasoil", ultima("gasoil", None, "\\m(diesel|gasoil|gasoleo|goa)\\M", None)),
 ("Último tubo cuadrado 80x3", ultima("tubo cuadrado 80x3", None, "tubo cuadrado 80 ?x ?3", None)),
 ("Última cinta doble cara de Aramar", ultima("cinta doble cara", "aramr", "cinta.*doble cara", "aramar")),
 ("Último flexómetro", ultima("flexometo", None, "flexometro", None)),
 ("Último templado de 8", ultima("templado 8", None, "templad.*(^|[^0-9.,])8 ?mm|(^|[^0-9.,])8 ?mm.*templad", None)),
]
for p, chk in E: casos.append(("E", p, chk))

NUEVAS = json.loads('{"A": [["jj bastidas", "bastidas"], ["gruas cases", "gruas cases"], ["sisco", "sisco"], ["javier sierra", "quimired"], ["construcciones gonzalvez", "construccion gonzalvez"], ["herrajes", "herrajes"]], "B": [["pestillos", "\\\\mpestillo"], ["cobalto", "cobalto"], ["falleba", "falleba"], ["faleba", "falleba"], ["policarbonato", "policarbonato"], ["persianas", "\\\\mpersiana"], ["reflectasol", "reflectasol"], ["llaves", "\\\\mllaves?\\\\M"], ["bisel", "\\\\mbisel"], ["espejo bisel", "espejo.*bisel|bisel.*espejo"], ["porcelanico", "porcelanico"], ["porcelanicos", "porcelanico"], ["antivaho", "antivaho"], ["espejo antivaho", "espejo.*antivaho|antivaho.*espejo"], ["pantalones", "\\\\mpantalon"], ["sudaderas", "sudadera"], ["parsol", "parsol"], ["planitherm", "planitherm"], ["limpiador", "limpiador"], ["aceite", "\\\\maceite"], ["travesaño", "travesano"], ["satindeco", "satindeco"], ["satin deco", "satindeco"], ["orbafoam", "orbafoam"], ["aluclean", "aluclean"], ["cartuchos", "\\\\mcartucho"], ["casaca", "casaca"], ["portarrepisas", "portarrepisa"], ["adaptador", "\\\\madaptador"], ["imantada", "imantad"], ["cerraduras", "\\\\mcerradura"], ["bisagras", "\\\\mbisagra|\\\\mpernio"]]}')
NUEVAS["B"] = [x for x in NUEVAS["B"] if x[0] != "espejo bisel"]  # ninguna línea tiene las dos palabras: no sirve

def proveedores(lst):
    vals = ",".join(f"({q(p)},{q(rx)})" for p, rx in lst)
    return f"""with a(p,rx) as (values {vals})
select 'A' cat, count(*) n, count(*) filter (where ok) ok, string_agg(case when not ok then p end, ' | ') fallos from (
select a.p, (select count(*) from proveedores where texto_busqueda_compras(nombre) ~ a.rx) > 0
  and not exists (select texto_busqueda_compras(pr.nombre) from {S}.chat_proveedores_coinciden(a.p) c join proveedores pr on pr.id=c.proveedor_id
                  except select texto_busqueda_compras(nombre) from proveedores where texto_busqueda_compras(nombre) ~ a.rx)
  and not exists (select texto_busqueda_compras(nombre) from proveedores where texto_busqueda_compras(nombre) ~ a.rx
                  except select texto_busqueda_compras(pr.nombre) from {S}.chat_proveedores_coinciden(a.p) c join proveedores pr on pr.id=c.proveedor_id) ok from a) z"""

def productos(lst):
    vals = ",".join(f"({q(p)},{q(rx)})" for p, rx in lst)
    ok = "t>0 and m>0 and tp::numeric/m>=0.9 and tp::numeric/t>=0.9"
    return f"""with b(p,rx) as (values {vals}),
x as (select b.p, (select count(*) from productos_factura where nombre_busqueda ~ b.rx) t, m.* from b cross join lateral (
  select count(*) m, count(*) filter (where l.nombre_busqueda ~ b.rx) tp from {S}.chat_lineas_coincidentes(b.p,null) mm join productos_factura l on l.id=mm.linea_id) m)
select 'B' cat, count(*) n, count(*) filter (where {ok}) ok, string_agg(case when not ({ok}) then p||' m'||m||'/t'||t||'/tp'||tp end, ' | ') fallos from x"""

if parte == "A":
    print(proveedores(A) + ";")
elif parte in ("B1", "B2", "B3"):
    k = int(parte[1]); h = (len(B) + 2) // 3
    print(productos(B[(k - 1) * h:k * h]) + ";")
elif parte == "CDE":
    cs = [c for c in casos if c[0] in "CDE"]
    vals = "\n".join(f"({i+1},'{c}',{chk}){',' if i < len(cs) - 1 else ''} -- {p}" for i, (c, p, chk) in enumerate(cs))
    print(f"with r(n,cat,ok) as (values\n{vals})\nselect cat, count(*) n, count(*) filter (where ok) ok, string_agg(case when not coalesce(ok,false) then n::text end, ',') fallos from r group by cat order by cat;")
elif parte == "NUEVAS":
    print(f"({proveedores(NUEVAS['A'])}) union all ({productos(NUEVAS['B'])});")
else:
    sys.exit("Parte desconocida: A, B1, B2, B3, CDE o NUEVAS")
