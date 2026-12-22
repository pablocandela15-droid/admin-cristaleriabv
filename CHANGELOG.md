# Changelog

Publicaciones en producción de admin-cristaleriabv. Cada entrada la escribe `scripts/release.mjs` al preparar la release y recoge solo los cambios incluidos en ella. La numeración empieza en 1.0.0.

## [1.55.0] - 2026-12-22

Objetivo: Tickets, logs y consumo de servicios se gestionan desde OficiosOsIA

### Añadido
- Tickets: los tickets los atiende OficiosOsIA desde su panel ([a4df539](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/a4df539f460c9c9c3f11fff6e96128077502d4a2))
- Logs: el panel de OficiosOsIA puede procesar, probar Linear y pedir el resumen con IA ([ee69390](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/ee69390d773dd3496bc99137c23f529a4a34688c))
- Servicios: el panel de OficiosOsIA puede actualizar el consumo de los servicios ([22a7951](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/22a79517f9f76c22e958fb86cc2cee8422959719))

## [1.54.0] - 2026-12-16

Objetivo: ContaGlass: informes contables como ContaSOL, «Traer facturas» con cuentas por IA y solo la empresa 50-CBV; tablas con títulos fijos y logo opcional en el PDF de presupuestos

### Añadido
- Ventas: interruptor de logotipo y datos de la empresa en el PDF del presupuesto ([5fe0028](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/5fe00286539349e98bcefa078c3f883a84ba3c66))
- Contabilidad: importar de ContaSOL solo trae la empresa 50-CBV, todos sus ejercicios ([0ba9ee5](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/0ba9ee5cffe92c522ed821988394e9f04799ed94))
- Contaglass: informes como los de ContaSOL y Mayor mejorado ([bf5d26f](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/bf5d26f3d6b1c165f46e013a80007c2c3ce5b882))
- Contaglass: «Traer facturas» con lista de pendientes y cuentas propuestas por IA ([b575642](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/b5756423449555b9e3fcba939af40391d4407f23))

### Cambiado
- Tablas: la fila de títulos se queda fija al hacer scroll ([1f88fa7](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/1f88fa7182dd9f1a70acd4fdd59bbedd37e21242))

## [1.53.0] - 2026-12-16

Objetivo: FactuGlass: el código automático de los clientes nuevos es de la serie 9XXXX

### Añadido
- Ventas: el código automático de un cliente nuevo es de la serie 9XXXX ([59947fa](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/59947fa69ba39a402075efbe69d4cf331f18e0be))

## [1.52.0] - 2026-12-15

Objetivo: FactuGlass: facturas editables, alta de clientes con códigos automáticos, código de cliente en PDF y listas, e informes de extracto de cobros

### Añadido
- Ventas: las facturas se editan como los albaranes, también las emitidas ([6bcdf8c](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/6bcdf8c45d9a9e18106b560bcd50371beed435b3))
- Ventas: crear cliente desde el albarán o la factura y códigos de cliente y artículo automáticos ([1849438](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/18494389b25d2ca28907e237003834aa5b3a3cf2))
- Ventas: código de cliente en el PDF y en las listas de documentos ([6522ea9](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/6522ea9040d0dc534159239689b70fcad6e1239d))
- Ventas: FactuGlass › Informes con el extracto de cobros por cliente o por facturas ([0dd2dcd](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/0dd2dcd444e97feb6ecd13d3e05824a1115834e8))

## [1.51.1] - 2026-12-15

Objetivo: Arreglos en las tablas de Ventas: desplegable de Fecha cortado y elegir filas arrastrando

### Cambiado
- Ventas: el filtro de fecha de los títulos ya no sale cortado ([fdf6489](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/fdf6489cce6a7e25f8c87e384cee9578913efd59))
- Ventas: elegir filas arrastrando funciona también desde las casillas ([2237d0d](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/2237d0d9cb85438a35eddc2e0e0f046378e8648e))

## [1.51.0] - 2026-12-14

Objetivo: Super Admin sin login propio, Ventas tras el logo, filtros y totales en Ventas, hoja de FactuGlass sin datos de empresa con albaranes editables, y métricas sin errores

### Añadido
- Candado: Ventas se abre pulsando el logotipo del menú ([efbfa42](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/efbfa4265f2b61bf881f153c6464d67f04b5fd24))
- Ventas: filtros en los títulos, elegir filas arrastrando y barra de totales ([fb5fe43](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/fb5fe438e98fa6d12869a48c91c1113892d74f9a))
- Rama claude/project-thread-nrjwvp ([832fcd3](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/832fcd3a87b7690b468e11d819f2462bf33dacf6))

### Cambiado
- Super-admin: quitar el login propio de Super Admin; se entra por el login del panel ([eabbccd](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/eabbccd042ccd2ede385ff6c6b5ff85e0ad442e0))
- Metricas: registrar-metrica y leer-metricas no fallan sin la base de métricas ([018df2b](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/018df2bb97d00867d37af3528059db99dcf9b15a))

## [1.50.1] - 2026-12-12

Objetivo: La pantalla de Ventas cerrado no nombra FactuGlass ni ContaGlass

### Cambiado
- Candado: la pantalla de Ventas cerrado no nombra FactuGlass ni ContaGlass ([e0232ff](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/e0232ff6d69e0e11af0d1df39487cf8afdc0a132))

## [1.50.0] - 2026-12-11

Objetivo: Quitar del panel series importadas de Factusol (dejar solo las que se quieran), con confirmación y sin tocar ContaGlass

### Añadido
- Ventas: quitar del panel series importadas de Factusol ([9cded7b](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/9cded7bf418ce647b3b3f8eba5a5daeced55f0ec))

## [1.49.2] - 2026-12-11

Objetivo: Que importar de Factusol y de ContaSOL no se corte por tiempo: tandas que se ajustan solas y se repiten, y más margen en la base

### Cambiado
- Ventas: importar de Factusol y de ContaSOL se cortaba por tiempo; ahora va por tandas que se ajustan solas ([3ad3dae](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/3ad3daeecbf0802a077b881184625fa682d369a1))

## [1.49.1] - 2026-12-11

Objetivo: Arreglar el error al poner la contraseña extra de «Ventas» y aceptar cualquier contraseña

### Cambiado
- Ventas: poner la contraseña de «Ventas» fallaba; ahora vale cualquier contraseña ([d61eb36](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/d61eb36da5242e57ce3a53069160b6f5fbf72f16))

## [1.49.0] - 2026-12-10

Objetivo: La IA de texto y lectura del panel y de la web puede usar la API de Claude, y su gasto sale en Costes. Sin la clave de Claude todo sigue en OpenAI como hasta ahora.

### Añadido
- Ia: conector con la API de Claude y reparto de modelos por función ([16bff06](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/16bff064eda6321c43eeeb773cf1a6821930148f))
- Ia: las funciones de texto y lectura usan Claude cuando hay clave ([2c10978](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/2c10978c521706f120be662936d56e8834bda7ff))
- Ia: tarifas y modelos de Claude en el gestor de gasto ([4085c41](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/4085c414850b114151333c5b74f6741af7d80e52))
- Ia: Claude en las pantallas de Modelos, Costes y Asistente de la web ([8364411](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/836441145756b87af73c5e7f8da47ac7613de526))

### Otros
- Ia: guía de la IA con la API de Claude y sus secretos ([4212dc3](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/4212dc3ab849b279483f5b6353050ef8a14305f5))

## [1.48.0] - 2026-12-10

Objetivo: Módulo «Ventas» en el menú con contraseña extra para FactuGlass y ContaGlass, cierre automático por inactividad y registro de accesos

### Añadido
- Ventas: desplegable «Ventas» con contraseña extra, cierre automático y registro de accesos ([0c530c3](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/0c530c3f346521fdddf14a8622a6b8bbd5ec4047))

## [1.47.0] - 2026-12-10

Objetivo: ContaGlass: la contabilidad del panel (sustituto de ContaSOL), enlazada con FactuGlass

### Añadido
- Contabilidad: base de datos de ContaGlass y enlace con FactuGlass ([1301b6a](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/1301b6a709e21d43eeb3d0daf6291e6018e21bb9))
- Contabilidad: pantallas de ContaGlass y alta en el menú ([880cfdf](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/880cfdfd9b49664dc6f03758cb875944686986e0))
- Ventas: cuentas contables y enlace con ContaGlass en FactuGlass ([3b6ea91](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/3b6ea91e7671c12e8052b51e7ab93ceaadbd3bf3))

### Cambiado
- Contabilidad: retoques de ContaGlass tras probarlo en un navegador ([e1e00a8](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/e1e00a85e3ebcc8c13d8160d394d53e25fd6ffb7))

### Otros
- Contabilidad: cálculos de ContaGlass e importador de ContaSOL ([de9683e](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/de9683e35d70acca34f9bd1707f7be2088c5e92c))
- Contabilidad: contexto de ContaGlass y ejercicios de ContaSOL con distintos dígitos ([51d7389](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/51d738972a5e62f7fb766edf614475ccb6270594))

## [1.46.0] - 2026-12-10

Objetivo: El módulo Ventas pasa a llamarse FactuGlass

### Añadido
- Ventas: el módulo pasa a llamarse FactuGlass ([9cee775](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/9cee775a109fa7c8b5abac18b85ccc7b3f97006c))

## [1.45.0] - 2026-12-10

Objetivo: Ventas: presupuestos, albaranes, facturas y cobros en el panel, con importación de la carpeta de Factusol

### Añadido
- Ventas: base de datos, cálculos, importador de Factusol y primeras pantallas (en curso) ([be49620](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/be49620d7fc6e6c661bc04ed757a3e4228f009aa))
- Ventas: página Ventas, ajustes, importador de Factusol y alta en el menú ([4365b38](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/4365b3808a23f624790ee47e467d696d050ba475))
- Ventas: importar la carpeta entera de Factusol, pantallas para móvil y arreglos tras probarlo en el navegador ([41f5cd4](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/41f5cd47aa2e4ff953541794a12f2ce2e5496559))

## [1.44.1] - 2026-12-09

Objetivo: Aplicar en producción la migración de Facturas solo para el super admin

### Cambiado
- Supabase: la migración de Facturas solo para el super admin, después de la última aplicada ([acbe730](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/acbe730588d3234135a9030f9f119422f22255ef))

## [1.44.0] - 2026-12-09

Objetivo: Facturas, su correo y el chat de facturas pasan al Super Admin

### Añadido
- Super-admin: Facturas pasa al Super Admin y el chat solo busca en facturas para el super admin ([7f6d754](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/7f6d754c69f2088387b3e2e76b254b00038e38c3))

## [1.43.4] - 2026-12-09

Objetivo: Dominó pasa a llamarse Sistema DM

### Cambiado
- Web: «Dominó» pasa a llamarse «Sistema DM» ([15ce94f](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/15ce94f9387996e77731dbed3e8189775a49b319))

## [1.43.3] - 2026-12-06

Objetivo: Fotos del catálogo de mamparas sin la marca en el nombre

### Cambiado
- Fotos: las fotos del catálogo de mamparas sin la marca en el nombre ([e05e274](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/e05e274011cda3798c6087dfc86eaf3fdcf88a35))
- Fotos: la migración de las fotos sin marca con versión propia ([a716ebb](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/a716ebb534b33ee8c464dfa3bd83473e09b89b92))

## [1.43.2] - 2026-12-06

Objetivo: Arreglar la migración de los decimales del precio unitario, que falló en producción por el trigger de avisos

### Cambiado
- Facturas: la migración del precio con decimales quita y repone el trigger de avisos ([70ad1f8](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/70ad1f820360f1d10944d88d7c2d3df6e195317b))

## [1.43.1] - 2026-12-06

Objetivo: Precio unitario con todos sus decimales y sin falsos «Línea mal»

### Cambiado
- Facturas: el precio unitario se guarda y se enseña con todos sus decimales ([1d7d8d9](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/1d7d8d9fe814adbccf9a2a544d6732278d02f8fb))

## [1.43.0] - 2026-12-06

Objetivo: Secciones del panel sin título, con más espacio

### Añadido
- Panel: quitar los títulos de las secciones para ganar alto ([8a11265](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/8a112656049f8cb4e8bf0d622b134eaa765745d9))

## [1.42.2] - 2026-12-06

Objetivo: Diciembre sin los dos documentos vacíos

### Cambiado
- Facturas: borrar los dos documentos sin importe de diciembre ([affaf9a](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/affaf9ac1b8465a6df055b054bce4265ce015607))

## [1.42.1] - 2026-12-06

Objetivo: Diciembre deja de mostrar listados de facturas de otros años

### Cambiado
- Facturas: quitar de diciembre los listados que no eran facturas de ese mes ([a1348db](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/a1348dbce6a036bfc204b6ce2f4c80b1977a37d4))

## [1.42.0] - 2026-12-06

Objetivo: Chat de facturas: diseño nuevo, tablas de verdad, archivos adjuntos y dictado por voz

### Añadido
- Chat: rediseño del chat de facturas, con archivos adjuntos y dictado por voz ([50ecd91](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/50ecd9108fe2fa863047872562b90bb127ed4037))

## [1.41.6] - 2026-12-06

Objetivo: El chat de la web recuerda lo pedido en toda la conversación

### Cambiado
- Web-chat: el chat recuerda lo pedido en toda la conversación ([eb7b3a6](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/eb7b3a6d4389eabc69f75ef4b1821fe5094fa914))

## [1.41.5] - 2026-12-06

Objetivo: Los listados de varias facturas ya no se cargan como una factura

### Cambiado
- Facturas: un listado de varias facturas ya no entra como factura ([58353a7](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/58353a781fb3c8451a813e91a68ebff83968df29))

## [1.41.4] - 2026-12-05

Objetivo: Reservas web: centro de la población con CartoCiudad

### Cambiado
- Visitas: centro de la población con CartoCiudad ([#104](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/104))

## [1.41.3] - 2026-12-05

Objetivo: Reservas web: el centro de la población se encuentra

### Cambiado
- Visitas: el centro de la población se encuentra con el nombre en castellano ([#102](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/102))

## [1.41.2] - 2026-12-05

Objetivo: Reservas web: direcciones que se encuentran y «usar mi ubicación»

### Cambiado
- Visitas: direcciones sin Nominatim y «usar mi ubicación» ([#97](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/97))

## [1.41.1] - 2026-12-05

Objetivo: Simulador: código de las fotos por color (faltaba en la 1.41.0)

### Cambiado
- Simulador: incluir la función de las vistas por color ([4a2a73b](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/4a2a73b5ef89065ec2bb3f1c662dbcdf5052d55c))

## [1.41.0] - 2026-12-05

Objetivo: Simulador: la foto de la mampara cambia al color elegido (fotos generadas para los colores que faltan)

### Añadido
- Simulador: fotos de catálogo en los colores que faltan ([f2b9de0](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/f2b9de021c614eb030cf6f539954cd47083d7602))

## [1.40.4] - 2026-12-05

Objetivo: Mapa de visitas sin clave (OpenFreeMap)

### Cambiado
- Visitas: mapa de OpenFreeMap, sin clave ([#95](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/95))

## [1.40.3] - 2026-12-05

Objetivo: Fotos HEIC del iPhone en el «Probar» del simulador

### Cambiado
- Simulador: fotos HEIC del iPhone en «Probar» con cualquier navegador ([1d544a4](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/1d544a425657a89553cf73eae31493ce00f57e7e))

## [1.40.2] - 2026-12-05

Objetivo: Mapa de visitas más moderno y vista Mapa más limpia

### Cambiado
- Visitas: mapa más moderno y vista Mapa más limpia ([#92](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/92))

## [1.40.1] - 2026-12-05

Objetivo: El chat de la web contesta en el idioma del cliente (inglés incluido)

### Cambiado
- Web-chat: contesta en el idioma del cliente y documenta las pruebas de acierto ([ff9357d](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/ff9357dca88770e351ef8b3fb3023b0391a21ef9))

## [1.40.0] - 2026-12-05

Objetivo: Pestañas de Web en una barra con scroll lateral en el móvil

### Añadido
- Web: las pestañas de Web en una barra con scroll lateral en el móvil ([ef62830](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/ef62830afe58a864822fe6b47a6739cdb70187ca))

## [1.39.0] - 2026-12-04

Objetivo: Chat de facturas con base de conocimiento: precisión medida contra los datos (148/148 y 94,6 % en preguntas nuevas)

### Añadido
- Chat-facturas: base de conocimiento y precisión medida contra los datos ([5cc031a](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/5cc031a4ad2749c9e31fdcbea91634380571bbc8))

## [1.38.0] - 2026-12-04

Objetivo: Repaso de diseño del panel: misma cabecera en todas las secciones y pestañas, tarjetas, filtros y botones que encajan en móvil, tablet y ordenador

### Añadido
- Diseño: la misma cabecera de página en todas las secciones ([0cdde4d](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/0cdde4d02a6b0e404fe9a7883e205a109b9373c8))

### Cambiado
- Diseño: pestañas, tarjetas y botones que encajan en móvil, tablet y ordenador ([500de90](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/500de9021feacacc87e06032785a5aa020fc2dae))
- Servicios: nombres de los anillos a 11 px en el móvil para que no se partan tanto ([cbcd8ee](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/cbcd8ee6e69771d4e5ea731a552714e4f03fb631))

## [1.37.0] - 2026-12-04

Objetivo: Simulador «Así quedará tu baño»: el cliente ve la mampara montada en la foto de su baño

### Añadido
- Web: simulador «Así quedará tu baño» ([0c034f4](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/0c034f4228e82ff2a7abf3a415db6fe3c89e69da))

## [1.36.0] - 2026-12-04

Objetivo: Chat de la web: base de conocimiento indexada, más acierto y respuestas más rápidas

### Añadido
- Web-chat: base de conocimiento indexada y respuestas más rápidas en el chat de la web ([3ce033b](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/3ce033bd6cec0125e68605c27a1ef407ff6f307e))

## [1.35.0] - 2026-12-04

Objetivo: Visitas técnicas: tope de km entre visitas, mapa con la ruta y diseño de la agenda

### Añadido
- Visitas: tope de km, mapa con la ruta y diseño de la agenda ([#80](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/80))

## [1.34.0] - 2026-12-04

Objetivo: Chat de la web: pedir presupuesto desde una foto con el producto cargado

### Añadido
- Web-chat: cada foto del chat lleva su producto para ir al presupuesto ([0ea96e5](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/0ea96e5fc3070b87d837ffc112297d8fb5adcb98))

## [1.33.0] - 2026-12-04

Objetivo: Chat de facturas que entiende preguntas imprecisas y calcula totales

### Añadido
- Chat-facturas: el chat entiende preguntas imprecisas y calcula totales ([05bbcfc](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/05bbcfcc12cf4a7f28a042b822cdc3fd439d3a46))

## [1.32.0] - 2026-12-04

Objetivo: Dashboard compacto: sin accesos rápidos y sin huecos

### Añadido
- Dashboard: diseño compacto sin accesos rápidos ([800cc62](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/800cc627d5ee254de73e326520e21d180516ea01))

## [1.31.0] - 2026-12-04

Objetivo: Apagar desde el panel el botón del chat y la sección de presupuestos de la web

### Añadido
- Web: apagar el botón del chat y la sección de presupuestos de la web ([cc7c2e2](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/cc7c2e2ba2a445d4569f506ea079690fce1c1082))

## [1.30.0] - 2026-12-02

Objetivo: Fotos de mamparas en el chat de la web: base de conocimiento de fotos (PoC catálogo Profiltek) y ajuste «Fotos en el chat» (catálogos o books)

### Añadido
- Web-chat: fotos de mamparas en el chat desde catálogos o books ([a2a70c8](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/a2a70c8a76544dfe802b46941e43827c1ae88cfe))

## [1.29.5] - 2026-12-02

Objetivo: Bajar el ritmo del OCR para no saturar la base de datos

### Cambiado
- Correo-facturas: ritmo más suave para no saturar la base de datos ([6c171a8](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/6c171a8c34787aeceb2492e9d28f7e7758af8e94))

## [1.29.4] - 2026-12-02

Objetivo: Que la copia a Drive no deje sin tiempo a la importación de facturas

### Cambiado
- Correo-facturas: la copia a Drive no se come la vuelta de la importación ([27d9c30](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/27d9c30a9362b745c316dad2f8463b66b32958ad))

## [1.29.3] - 2026-12-02

Objetivo: Copiar a Drive en paralelo para que la importación de facturas no se quede sin tiempo

### Cambiado
- Correo-facturas: copiar a Drive de 5 en 5 y sin repetir búsquedas de carpetas ([73a73bb](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/73a73bb8b9ce064915761a1f3f7f16a394398a9b))

## [1.29.2] - 2026-12-02

Objetivo: Leer más rápido las facturas antiguas de Drive (5 a la vez)

### Cambiado
- Correo-facturas: leer de 5 en 5 los PDF de una importación de Drive ([2667421](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/2667421a0c48b538af3026be2e446ba7c260a47f))

## [1.29.1] - 2026-12-02

Objetivo: Importar desde Drive más rápido (60 facturas por vuelta)

### Cambiado
- Facturas: importar desde Drive hasta 60 facturas por vuelta ([6bcf75b](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/6bcf75b06849f73464f28042af501173e44cb06b))

### Otros
- Facturas: la prueba de lotes de 25 no depende del tamaño de la tanda ([17920fe](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/17920fe62d2dc2e72a482d722958b61528a139da))

## [1.29.0] - 2026-12-02

Objetivo: Facturas fuera del menú lateral, como pestaña de Proyectos

### Añadido
- Proyectos: Facturas fuera del menú lateral, como pestaña de Proyectos ([30e7c60](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/30e7c6095bb0aa98575be7d79dc312a15fcd328f))

## [1.28.1] - 2026-12-02

Objetivo: Publicar en la web lo pendiente (1.26.1 a 1.28.0) y correo ficticio en una prueba

### Otros
- Usuarios: correo ficticio en la prueba de roles ([212787f](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/212787fb96766166ff135cf463c2bd4c24b0ed98))

## [1.28.0] - 2026-12-02

Objetivo: Proyectos: Conocimiento en el chat, importar catálogos desde el panel y Facturas como pestaña

### Añadido
- Proyectos: Conocimiento en el chat, importar catálogos desde el panel y Facturas como pestaña ([418c2b4](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/418c2b4825749bd15b0de22b9df0e891801f26e2))

### Cambiado
- Proyectos: migración de Conocimiento con versión posterior a las de hoy ([a0398cb](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/a0398cb351f4687d473b24a6b45cd8a6e69ff50f))

## [1.26.2] - 2026-12-02

Objetivo: Apartar en Drive lo que no es factura, remitentes excluidos, leer el correo cada hora y guardar en Drive las facturas del correo

### Añadido
- Facturas: apartar en Drive lo que no es factura, sin borrar y sin IA ([c5c3ac4](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/c5c3ac4f5af6bbcb806d157ad4953feaa1c521f8))
- Facturas: remitentes que el lector del correo no lee (Google, ChatGPT…) ([e8fa077](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/e8fa0775c6194f6e66be1abddbf7c6f5d3dd8877))
- Facturas: leer el correo cada hora ([f15ff0a](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/f15ff0acb98b0319344f17e3c39cb8e15c69f3c2))

### Cambiado
- Facturas: crear la carpeta FACTURAS en Mi unidad cuando no hay una configurada ([459acfb](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/459acfb6b527391d46906752eee321786fe48e5c))

### Otros
- Facturas: el correo se lee cada hora ([8160f1d](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/8160f1d1711d18b0d91831444f18d0f4f719e148))

## [1.26.1] - 2026-12-02

Objetivo: Usuarios: los superadmins solo los ven otros superadmins

### Cambiado
- Usuarios: los super admins solo los ven otros super admins ([b0a9b62](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/b0a9b62c00f8dc18e770294e4946ffddb3259ff4))

## [1.26.0] - 2026-12-02

Objetivo: Facturas: solo PDF, sin promociones, descartar lo que no es factura e inventario de Drive sin IA

### Añadido
- Facturas: solo PDF, sin promociones, descartar lo que no es factura e inventario de Drive sin IA ([93159cb](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/93159cb906ed062757f86b6b984fb3ae9cb9eba7))

### Cambiado
- Facturas: importar desde Drive mira las carpetas de 25 en 25 y admite muchas más ([635b57d](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/635b57dd181695cb601ef311c50783406fe3a35c))

## [1.25.0] - 2026-12-01

Objetivo: Chat de Proyectos: referencias de producto, búsqueda por código e historial de conversaciones

### Añadido
- Proyectos: referencias de producto e historial de conversaciones en el chat ([10f851f](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/10f851f6580476463c60054528dcca66bd5b4b40))

## [1.24.0] - 2026-12-01

Objetivo: Importar las facturas de una carpeta de Google Drive al OCR y ordenarlas en FACTURAS/Proveedor/Mes

### Añadido
- Facturas: importar las facturas de una carpeta de Drive ([bc71891](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/bc718915f43e60954cb02cb040d1537f7b2b6514))

## [1.23.1] - 2026-12-01

Objetivo: Arreglar el guardado de Ajustes de Visitas técnicas y quitar Conexiones

### Cambiado
- Visitas: guardar ajustes y quitar Conexiones ([#50](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/50))

## [1.23.0] - 2026-12-01

Objetivo: Chat de Proyectos: enlaces bajo cada punto y fotos de las páginas del catálogo

### Añadido
- Proyectos: enlaces bajo cada punto y fotos de catálogo en el chat ([5b48471](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/5b48471e920bbac18d5907ede23f41885d19f5c5))

### Cambiado
- Proyectos: migración de fotos del chat con versión posterior a la de correo de facturas ([7620a96](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/7620a96a2b53351703f6331b9667798ba718341e))

## [1.21.3] - 2026-12-01

Objetivo: Que la revisión automática del correo funcione

### Cambiado
- Facturas: la revisión automática del correo ya no la rechaza el control de identidad ([9776f80](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/9776f807fc73ecf8546952586a5aec7c8675b5cb))

## [1.21.2] - 2026-12-01

Objetivo: Confirmaciones de borrar en ventana propia del panel en lugar del aviso del navegador

### Cambiado
- Ui: confirmaciones de borrar en ventana del panel ([#40](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/40))

## [1.21.0] - 2026-12-01

Objetivo: Facturas que llegan por correo, leídas con el OCR y guardadas en Drive

### Añadido
- Facturas: leer las facturas que llegan por correo y guardarlas en Drive ([c49b285](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/c49b2858118fb4c47cc7064c3b8e6d3f525605d9))

## [1.20.0] - 2026-12-01

Objetivo: Respuestas del chat de Proyectos con formato

### Añadido
- Proyectos: respuestas del chat con formato ([54e87b5](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/54e87b534af66c674166bfa7adcdad5ca4a61393))

## [1.19.0] - 2026-12-01

Objetivo: Arreglar el chat de Proyectos y marcar lo que falta en cada paso

### Añadido
- Proyectos: marcar lo que falta y llevar a ello en cada paso ([#41](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/41))

### Cambiado
- Proyectos: el chat ya no rompe la pantalla al contestar ([#42](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/42))

## [1.18.0] - 2026-12-01

Objetivo: Presupuestos de la web dentro de Web, con «Pasar a proyecto»

### Añadido
- Web: Presupuestos como pestaña de Web, con «Pasar a proyecto» ([#32](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/32))

## [1.17.0] - 2026-12-01

Objetivo: Catálogos de proveedores para el chat de Proyectos

### Añadido
- Proyectos: textos de los catálogos para el chat ([#37](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/37))

## [1.16.0] - 2026-12-01

Objetivo: Chat de facturas y proyectos con los catálogos de proveedores

### Añadido
- Proyectos: chat de facturas y proyectos con los catálogos ([#35](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/35))

## [1.15.0] - 2026-12-01

Objetivo: Dashboard con resumen del día: visitas, solicitudes web, proyectos y gasto en facturas

### Añadido
- Dashboard: resumen «Hoy en la cristalería» con visitas, solicitudes, proyectos y gasto ([33c1b4e](https://github.com/pablocandela15-droid/admin-cristaleriabv/commit/33c1b4eed3eaa98ee6df11c55977aa4edcf3ea9d))

## [1.14.0] - 2026-12-01

Objetivo: Vista de calendario (semana y mes) en Visitas técnicas

### Añadido
- Visitas: vista de calendario (semana y mes) en la Agenda ([#27](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/27))

## [1.13.0] - 2026-12-01

Objetivo: Proyectos: pasos con «Siguiente», pestañas arregladas y presupuestos de proveedores

### Añadido
- Proyectos: pasos con «Siguiente», pestañas y presupuestos de proveedores ([#28](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/28))

## [1.12.0] - 2026-12-01

Objetivo: Proyectos (fase 1): tablero, ficha, clientes, costes y beneficio

### Añadido
- Proyectos: módulo Proyectos, fase 1 (base) ([#25](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/25))

## [1.11.0] - 2026-12-01

Objetivo: Reservas de visitas técnicas desde la web con Google Calendar y ruta optimizada con confirmación del cliente

### Añadido
- Visitas: reservas de visitas técnicas con Google Calendar y ruta optimizada ([#23](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/23))

## [1.10.0] - 2026-11-30

Objetivo: El asistente de la web ofrece el WhatsApp de la oficina cuando no puede responder o llega a un límite

### Añadido
- Web › Asistente: mensaje con el WhatsApp de la oficina si no puede responder ([#20](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/20))

## [1.9.0] - 2026-11-30

Objetivo: Tráfico web y RRSS, solo para el super admin

### Añadido
- Tráfico web y RRSS pasan al Super Admin (solo super admin) ([#17](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/17))

## [1.8.0] - 2026-11-30

Objetivo: Presupuestos: solo los de la web, con los datos del cliente

### Añadido
- Presupuestos: solo los de la web, con los datos del cliente ([#15](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/15))

## [1.7.0] - 2026-11-30

Objetivo: Asistente de la web con IA (modelo mini) configurable desde Web › Asistente

### Añadido
- Web › Asistente: chat de la web con IA configurable ([#16](https://github.com/pablocandela15-droid/admin-cristaleriabv/pull/16))

## [1.6.0] - 2026-11-25

Objetivo: Marketing › RRSS: Instagram y Facebook con programador, IA y métricas

### Añadido
- Marketing › RRSS: Instagram y Facebook con programador, IA y métricas ([#13](https://github.com/oficiososia/admin-cristaleriabv/pull/13))

## [1.5.0] - 2026-11-25

Objetivo: Marketing › Newsletter con doble opt-in, Resend y baja RGPD

### Añadido
- Marketing › Newsletter con doble opt-in, Resend y baja RGPD ([#11](https://github.com/oficiososia/admin-cristaleriabv/pull/11))

## [1.4.0] - 2026-11-24

Objetivo: Web › Fotos por tipo de trabajo

### Añadido
- Web › Fotos por tipo de trabajo ([#9](https://github.com/oficiososia/admin-cristaleriabv/pull/9))

## [1.3.0] - 2026-11-24

Objetivo: Tráfico web, Super Admin › Logs y precio de la calculadora de la web con IVA incluido

### Añadido
- Tráfico web, Super Admin › Logs y precio de la web con IVA incluido ([#7](https://github.com/oficiososia/admin-cristaleriabv/pull/7))

## [1.2.1] - 2026-11-24

Objetivo: Arreglar el despliegue automático de Supabase (CLI 3.x) para subir las migraciones y funciones de la v1.2.0

### Cambiado
- Ci: despliegue de Supabase con la CLI 3.x ([#5](https://github.com/oficiososia/admin-cristaleriabv/pull/5))

## [1.2.0] - 2026-11-23

Objetivo: Facturas con OCR, web editable desde el panel (fotos, tarifas y contenido) y gestor de presupuestos

### Añadido
- Facturas: módulo Facturas con OCR + despliegue automático de Supabase ([#2](https://github.com/oficiososia/admin-cristaleriabv/pull/2))
- Web: web editable desde el panel (Fotos, Tarifas, Contenido) y gestor de Presupuestos ([#3](https://github.com/oficiososia/admin-cristaleriabv/pull/3))

## [1.0.0] - 2026-11-18

Objetivo: Primera versión del panel de administración de Cristalería Baix Vinalopó

### Añadido
- Panel de administración y Super Admin heredados del núcleo de admin-casatomas (el panel de referencia de OficiosOsIA), sin nada de restaurante
- Login, usuarios y permisos por sección, con roles preconfigurados, contraseñas y bloqueo de accesos
- Peticiones y tickets del equipo, con análisis por IA y envío a Linear
- Avisos en la campana y por Telegram
- Ayuda con guías paso a paso y recorridos guiados
- Auditoría de todo lo que se hace en el panel, con vuelta atrás de cambios
- Informes mensuales de costes y de auditoría (PDF y CSV)
- Servicios y costes: servicios contratados, su consumo, el gasto de IA y los modelos de IA
- Control del Panel: encender y apagar módulos para el equipo
- Base de datos consolidada en una sola migración (`20261118120000_nucleo_panel.sql`, con su vuelta atrás)
- Marca de Cristalería Baix Vinalopó: logotipo, colores y tipografías Lexend e Inter
