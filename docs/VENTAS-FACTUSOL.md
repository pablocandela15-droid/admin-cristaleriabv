# Factusol de la cristalería y módulo «FactuGlass» (antes «Ventas») del panel: contexto completo

Documento de contexto para cualquier conversación de este proyecto. Reúne todo lo averiguado sobre el Factusol de Cristalería BV y lo decidido y construido para sustituirlo dentro del panel de administración.

> **Contraseña extra (10/12/2026):** en el menú, este módulo va dentro del desplegable «Ventas», que pide una contraseña extra, se cierra solo por inactividad y registra los accesos. Ver [CANDADO-VENTAS.md](CANDADO-VENTAS.md).

- **Escrito:** jueves 10/12/2026, 8:30 (hora de Madrid). Si lees esto más tarde, comprueba el apartado 7 (estado del trabajo) contra el repositorio, porque es lo que antes caduca.
- **Origen:** lectura en solo lectura del servidor PCSRV1 (`C:\FACTUSOL`) el 10/12/2026 y trabajo en el repositorio `admin-cristaleriabv`.
- **Qué NO contiene:** ningún dato de clientes, facturas ni importes. Solo estructura (tablas, columnas, tipos, claves) y decisiones de diseño.

## 1. Qué pidió Pablo y qué se decidió

1. Pidió hacer ingeniería inversa de Factusol y tener «una aplicación igual pero para uso y ajuste mío».
2. Conectó el servidor PCSRV1 (Windows, carpeta `C:\FACTUSOL`) para que se pudiera leer la estructura del programa.
3. Entre las opciones eligió **«Dentro del panel, por fases»**: el equivalente a Factusol se construye como un módulo del panel de administración (`admin-cristaleriabv`), no como programa aparte.
4. Primera fase: clientes, artículos con su tarifa, presupuestos, albaranes, facturas y cobros, más la importación de sus datos de Factusol.
5. El módulo se llama **Ventas** (ruta `/ventas`, sección de permisos `ventas`, tablas `ventas_*`).

«REA» era el repositorio `morluto/rea` que Pablo pidió descargar. Se descargó (queda troceado en la carpeta del proyecto `rea/`) pero al final no hizo falta para este trabajo.

## 2. Límites que puso Pablo (siguen en vigor)

- **PCSRV1 es de solo lectura.** No se modifica, instala ni ejecuta nada dentro de `C:\FACTUSOL`.
- **Solo estructura, no conclusiones sobre sus datos.** Se analizan tablas y columnas; no se leen ni se comentan las filas de clientes o facturas.
- Los ficheros copiados para leerlos no se guardan en la carpeta del proyecto ni en GitHub, y nada sale a terceros.
- Los datos de prueba del código son siempre inventados (el `.mdb` de pruebas se genera con datos falsos).
- Orden del proyecto: **no enviar nada a staging; todo se publica directamente en producción (`main`)**, siguiendo el proceso de releases del repositorio (PR `release/X.Y.Z → main`, nunca push directo a `main`).

## 3. El programa

- **FactuSOL 2015** de Software DELSOL (`FactuSOL.exe`, versión de archivo 2015.00.0001, 48,6 MB). Programa nativo de 32 bits hecho en Visual Basic 6 con DAO 3.6/Jet. No tiene nada de .NET.
- Otros ejecutables: Revisiones, Copia de seguridad, Descargas_FactuSol_Web, Gestor de actualizaciones, chkDLLOCX, Limpia, `Datos\Reparador.exe`, `Utiles\LimpiaInst.exe`.
- Unos 2.600 archivos y 1,1 GB. Lo que más pesa son copias `.bak` (703 MB) y PDF de documentos enviados (`Informes\Envios`, 172 MB).
- Carpetas: `Ayuda`, `Componentes`, `Datos`, `Fondos`, `HTML`, `img`, `Informes\Envios`, `Modelos`, `pwc` (plantillas de tienda web), `Remesas`, `temp`, `Utiles`, `Descargas`.

## 4. Dónde están los datos

Bases de datos **Access (Jet 4, `.MDB`) sin contraseña**. El nombre es código de empresa (3 cifras) + año. La empresa real es la **001**; la 999 era de prueba.

| Fichero | Qué es |
|---|---|
| `Datos\0012026.MDB` … `Datos\0012017.MDB` | Un fichero por ejercicio, de 2017 a 2026 (entre 6,5 y 11,4 MB cada uno). El actual es `0012026.MDB`. |
| `Datos\General.mdb` | Base general, común a empresas y años: empresas, usuarios, códigos postales, bancos. 28 tablas. |
| `Datos\Ficheros.mdb`, `Datos\Modelos.mdb` | Las mismas 137 tablas de un ejercicio (plantilla vacía y modelos de impresión). |
| `Terminal.mdb` (raíz) | 43 tablas temporales o por puesto. |
| `Datos\FactusolWeb.mdb`, `Datos\FactuSolPedidosWeb.mdb` | Intercambio con la tienda web (17 y 2 tablas). |
| `Datos\0012020[Conflicto].MDB`, `Terminal[Conflicto].mdb` | Copias en conflicto de sincronización. |
| `Datos\9992019.MDB`, `Datos\XD12014.mdb` | Empresa de prueba y una base antigua. |
| `Datos\csi\c1..c7…bak` | Copias rotativas de 7 días. |

**El esquema es idéntico en todos los ejercicios**: 137 tablas con las mismas columnas en el mismo orden (comprobado entre 2017, 2025 y 2026). Hay un solo modelo de datos.

Para copiar «todas las facturas de siempre» basta con copiar los diez ficheros `Datos\001AAAA.MDB` (y `General.mdb` si se quieren los datos generales).

## 5. Cómo está hecho el modelo de datos

- Tablas `F_XXX`. Cada columna se llama con 3 letras + el sufijo de su tabla: en `F_CLI`, `CODCLI`, `NOFCLI`, `NIFCLI`…
- **Documentos con cabecera y líneas.** La clave de la cabecera es (`TIPxxx` = serie, `CODxxx` = número) y las líneas añaden `POSxxx`.

| Documento | Cabecera | Líneas |
|---|---|---|
| Presupuestos | `F_PRE` | `F_LPS` |
| Pedidos de cliente | `F_PCL` | `F_LPC` |
| Albaranes | `F_ALB` | `F_LAL` |
| Facturas emitidas | `F_FAC` | `F_LFA` |
| Facturas recibidas | `F_FRE` | `F_LFR` |
| Entradas de género | `F_ENT` | `F_LEN` |
| Pedidos a proveedor | `F_PPR` | `F_LPP` |

- **Maestros:** `F_CLI` clientes, `F_PRO` proveedores, `F_ART` artículos, `F_FAM` familias, `F_TAR`/`F_LTA` tarifas y sus precios, `F_STO` stock, `F_FPA` formas de pago, `F_AGE` agentes, `F_ALM` almacenes, `F_EMP` empresa.
- **Cobros:** `F_LCO` cobros de facturas emitidas, `F_LAC` cobros de albaranes, `F_COB` cobros, `F_LPF` pagos de facturas recibidas, `F_REC` recibos.
- **Trazabilidad:** `F_REF` enlaza cada documento con el que salió de él (presupuesto, pedido, albarán, factura).
- **Configuración dentro de la base:** `F_AUT` (parámetros del ejercicio: tipos de IVA y de recargo, numeración), `F_CFG` (clave/valor), `F_DOC` (diseños de impresión).
- **No hay claves ajenas definidas**: la integridad la lleva el programa. Algunas tablas no tienen clave primaria (`F_CFG`, `F_CIN`, `F_REF`, `F_AUT`).
- **Pie de documento con tres tipos de IVA.** Cada cabecera guarda, para los tipos 1, 2 y 3: neto, descuento, pronto pago, portes, financiación, base, % e importe de IVA, % e importe de recargo; aparte la retención y el total. Hay un cuarto bloque para lo exento.

### Códigos que hay que conocer

| Campo | Valores |
|---|---|
| `IVAxxx` de una línea | 0 = IVA 1, 1 = IVA 2, 2 = IVA 3, 3 = exento (los porcentajes reales están en `F_AUT`: `IVA1AUT`…`IVA3AUT`, `REQ1AUT`…`REQ3AUT`) |
| `TIVxxx` de la cabecera | 0 con IVA, 1 sin IVA, 2 intracomunitario, 3 importación |
| `ESTFAC` | 0 pendiente, 1 cobro parcial, 2 cobrada, 3 devuelta, 4 anulada |
| `ESTPRE` | 0 pendiente, 1 aceptado, 2 rechazado, 3 enviado |
| `ESTALB` | 0 pendiente, 1 facturado |
| `COBALB` | 0 pendiente, 1 cobrado, 2 cobro parcial |
| `TIPLCO` | 1 = devolución de un cobro |

El esquema completo, tabla por tabla, está en la carpeta del proyecto (`contexto/factusol-y-ventas.md`), no en este repositorio.

## 6. Cómo se traduce Factusol al panel (módulo Ventas)

| Factusol | Panel |
|---|---|
| `F_EMP`, `F_AUT` | `ventas_config` (una fila: datos de empresa, IVA 21/10/4, recargos 5,2/1,4/0,5, series, validez de presupuestos, pies, IBAN) |
| `F_FPA` | `ventas_formas_pago` (con los días de cada vencimiento) |
| `F_FAM` | `ventas_familias` |
| `F_ART` + `F_LTA` + `F_STO` | `ventas_articulos` (precio de la tarifa, coste, tipo de IVA, stock) |
| `F_CLI` | tabla `clientes` del panel, ampliada (código, nombre comercial, CP, provincia, móvil, forma de pago, régimen de IVA, recargo, retención, descuento, IBAN) |
| `F_PRE`/`F_LPS`, `F_ALB`/`F_LAL`, `F_FAC`/`F_LFA` | `ventas_documentos` + `ventas_lineas` |
| `F_LCO`, `F_LAC` | `ventas_cobros` |
| `F_REF` | `ventas_relaciones` |

Decisiones tomadas:

- **La importación se hace en el navegador de Pablo.** Él elige sus ficheros `.MDB`, la página los lee allí mismo (librería `mdb-reader`) y manda los datos por trozos a su base de datos. Sus datos no pasan por el asistente.
- La importación se puede repetir sin duplicar nada y no pisa lo creado en el panel.
- **Lo que llega de Factusol no se puede modificar**: se consulta, se cobra y se imprime.
- Los clientes de Factusol (son miles) no aparecen en Proyectos salvo que se marque (columna `en_proyectos`), para no llenar esa lista.
- **Numeración:** presupuestos y albaranes reciben número al guardarse. Las facturas nacen como borrador sin número y lo reciben al emitirse, correlativo y con fechas en orden. Una factura emitida no se cambia ni se borra: se corrige con una rectificativa (serie `R`).
- Los totales se calculan igual en la base de datos y en la pantalla, con aritmética exacta, agrupando por tipo de IVA.
- Durante la importación no se escribe en el registro de auditoría del panel, para no generar decenas de miles de apuntes.
- Los documentos del panel se numeran `A-2026-0001`; los de Factusol conservan su serie y número (`1-000123`).

## 7. Estado del trabajo (primera fase, 10/12/2026)

La primera fase está hecha: módulo **Ventas** en `/ventas`, sección de permisos `ventas`.

- **Base de datos:** `supabase/migrations/20261210100000_ventas.sql` y su vuelta atrás en `supabase/rollbacks/`. Prueba `scripts/test-ventas.mjs` (118 comprobaciones), dentro de `npm run test:nucleo:db`.
- **Cálculos e importador:** `src/lib/ventas/` (`tipos.ts`, `calculos.ts`, `factusol.ts`, `leerMdb.ts`, `sinCifrado.ts`), con sus pruebas en `__tests__/` y un `.mdb` de pruebas con datos inventados (lo genera `scripts/ventas/GenerarMdbPrueba.java`).
- **Acceso a datos:** `src/hooks/useVentas.ts`.
- **Pantallas:** `src/pages/Ventas.tsx` y `src/components/ventas/`: listas de presupuestos, albaranes y facturas, editor de documentos con cobros, clientes, artículos con familias, ajustes (empresa, IVA, series, formas de pago) e importación de Factusol.
- **PDF** de presupuesto, albarán y factura: `src/lib/ventas/pdfDocumento.ts`.

Cómo se importa: en Ventas › Ajustes › Importar de Factusol se elige **la carpeta de Factusol entera o una copia suya** (o los `.MDB` sueltos). De todo lo que trae la carpeta, `ficherosDeEjercicio` se queda con los `Datos\EEEAAAA.MDB` de una empresa (la que tiene más ejercicios; si hay varias se puede cambiar) y no lee nada más. El año de cada fichero lo da su nombre. Los ficheros se leen en el navegador y al panel viajan los datos convertidos: fichas, documentos de cada año y, al final, el rastro entre documentos. El envío es por tandas que se ajustan solas (`src/lib/importarPorTandas.ts`): cada una se mide y la siguiente crece o encoge para rondar los 2,5 segundos; la que se corta por tiempo o por la conexión se parte por la mitad y se repite sola, y un fallo de permisos o de datos para la importación. La base corta a los 8 segundos cualquier petición del panel; la función de importar tiene 45 como colchón (`statement_timeout` puesto en la función, que PostgREST aplica a la llamada). Mientras dura, la importación cuenta como actividad para el cierre automático de «Ventas».

**Series de Factusol (11/12/2026).** En Factusol cada documento lleva su serie delante del número; en los datos de la cristalería hay documentos de las series 1 y 9 (y uno suelto de la 8). Pablo pidió dejar en el panel solo la serie 9, sin copia de seguridad (tiene las carpetas para volver a importar) y **sin tocar ContaGlass** (primero pidió quitar también lo de la contabilidad y después dijo que se quedara como está). Para eso está FactuGlass › Ajustes › «Series de Factusol» (`src/components/ventas/SeriesFactusol.tsx`, migración `20261211300000_ventas_series_factusol.sql`):

- Enseña cuántos presupuestos, albaranes y facturas importados hay de cada serie (`ventas_series_factusol()`).
- Un **super admin** marca series y pulsa «Quitar…». Antes de borrar, `ventas_series_previsto` da las cifras exactas y la ventana de confirmación las enseña (`src/lib/ventas/quitarSeries.ts`). Al confirmar, `ventas_quitar_series_factusol` borra por tandas los documentos importados de esas series con sus líneas, cobros y rastro, y el panel la llama hasta que no queda nada (si una tanda se corta, se repite más pequeña).
- No toca clientes, artículos, formas de pago, lo hecho en el panel ni ContaGlass. No quita los documentos de los que cuelga algo que se queda: uno del que salió un documento del panel, uno rectificado desde el panel, uno enlazado a un proyecto o uno traspasado a ContaGlass. Dice cuántos son.
- Las series quitadas quedan en `ventas_series_excluidas` y **la importación deja de traerlas** (`colasFactusol(ejercicios, excluidas)` no envía sus documentos ni el rastro que pasa por ellas). «Volver a admitir la serie» la saca de esa lista; no trae nada por sí solo, hay que importar otra vez.
- En la auditoría queda una fila por tanda (quién, qué series y cuántos documentos), no una por documento: sería guardar copia de lo que se quiere quitar.
- No tiene vuelta atrás dentro del panel: para recuperar una serie hay que readmitirla y volver a importar de Factusol.

Comprobado a mano el 10/12/2026 en Chromium, con datos inventados: lectura del `.MDB` con el build de producción, importación de una carpeta, alta de una factura, emisión, cobro y rectificativa contra la base de pruebas, PDF de los tres tipos de documento, y ninguna pantalla con scroll horizontal entre 320 y 1440 px.

Dos cosas que conviene saber al tocar esto:

- `mdb-reader` trae `browserify-aes` y `create-hash` para bases cifradas, y en el navegador rompen al cargarse («process is not defined»). `vite.config.ts` las cambia por `src/lib/ventas/sinCifrado.ts`. Los `.MDB` de Factusol no van cifrados.
- Las listas y las líneas del editor cambian de tabla a ficha por debajo de `sm`, `md` o `lg`; la celda principal lleva `w-full max-w-0` para que la tabla nunca sea más ancha que la página.

**Informes (15/12/2026).** FactuGlass › Informes saca el extracto de cobros de las facturas emitidas, como el «Listado de pagos clasificado por proveedor» de Factusol pero de los clientes (Pablo mandó una foto de ese listado). Dos formas: **por cliente** («Cliente: 2 - NOMBRE», sus facturas y «Totales del cliente») o **por facturas** (una sola lista con el cliente en cada fila), y al final los totales generales. Columnas: factura, fecha, cliente, total, fecha del último cobro, cobrado y pendiente. Filtros: entre dos fechas (por defecto el año en curso), un cliente o todos, y solo las que tienen algo pendiente (por defecto) o todas. No entran borradores ni anuladas; las rectificativas sí, en negativo. Se ve en pantalla (pulsar una factura la abre) y sale en PDF A4 con la empresa, la fecha y hora en que se saca y «Pág. N de M». Sin migración: lee `ventas_documentos` con el código del cliente y las fechas de sus cobros (`leerExtracto` en `useVentas.ts`). Lógica en `src/lib/ventas/informes.ts`, PDF en `src/lib/ventas/pdfInforme.ts`, pantalla en `src/components/ventas/InformesVentas.tsx`.

Fuera de esta fase (ver la sección 6): compras y proveedores de Factusol, pedidos, recibos y remesas, stock por almacén, TPV, y el envío a Verifactu.

## 8. Preguntas abiertas para Pablo

- Si calculan la cantidad a partir de alto × ancho (el editor guarda las medidas y ofrece ponerlas como cantidad).
- Qué series quiere usar en el panel, para que no choquen con las de Factusol.
- **Verifactu:** en el BOE la obligación sigue en 1/1/2027 para sociedades y 1/7/2027 para autónomos. El 5/10/2026 se anunció un aplazamiento a 2028 que a finales de octubre de 2026 no estaba publicado. Conviene confirmarlo con la gestoría antes de emitir facturas oficiales desde el panel.
- Cuando termine la lectura, puede apagar el Control remoto en PCSRV1.

## 9. Otros sitios donde hay información

- En la carpeta de archivos del proyecto de Claude, `contexto/Factusol_estructura.md` (unos 144 KB): la copia detallada del esquema de las cinco bases de datos (`0012026.MDB`, `General.mdb`, `Terminal.mdb`, `FactusolWeb.mdb` y `FactuSolPedidosWeb.mdb`), con las descripciones que Factusol guarda de cada columna, los valores de cada lista y los índices. No contiene ningún dato real.
- En PCSRV1, fuera de `C:\FACTUSOL`: `C:\Users\SRV1\Documents\Factusol_estructura.md` (unos 270 KB), el original sin abreviar del que sale la copia anterior. Solo está en ese ordenador.
- En la carpeta del proyecto, `factusol/01…07-*.md`: las notas originales, y `contexto/factusol-y-ventas.md`: este mismo documento con el esquema completo de las 137 tablas.
- Reglas de trabajo del repositorio: `CLAUDE.md` y `docs/PROCESO-DE-CAMBIOS.md` en `admin-cristaleriabv`.

## 10. FactuGlass y ContaGlass (pedido de Pablo, 10/12/2026)

> **Hecho el 10/12/2026.** ContaGlass ya existe: estructura de ContaSOL, modelo de datos, enlace e importación están en [CONTAGLASS-CONTASOL.md](CONTAGLASS-CONTASOL.md). Lo que sigue es el planteamiento previo, que se conserva como contexto.

Pablo pidió el 10/12/2026 que en la web el módulo se llame **FactuGlass** (lo que hasta la v1.45.0 se llamaba «Ventas») y que el sustituto de ContaSOL se llame **ContaGlass**, «conectados tal y como se conectan esos dos programas en la realidad». Conectará un ordenador con ContaSOL para analizarlo igual que se hizo con Factusol (mismos límites: solo lectura y solo estructura, sección 2).

- **Nombre.** «FactuGlass» es solo el nombre visible (menú, título, permisos). Por dentro todo sigue igual: ruta `/ventas`, sección de permisos `ventas`, tablas y funciones `ventas_*`, carpeta `src/lib/ventas`. No renombrar lo interno sin motivo.
- **Cómo se enlazan los dos programas de verdad** (ayuda pública de Software DELSOL, artículos C2407 y C949, y la tabla `F_ENL` del propio Factusol):
  - El enlace se configura una vez (empresa y ejercicio enlazados, dígitos de las cuentas) y el traspaso lo lanza el usuario desde ContaSOL: *Diario › FACTUSOL › Facturas entre fechas / entre números*. No es automático al emitir.
  - **Facturas emitidas:** un asiento por factura (cliente 430… al debe por el total; ventas 700… al haber por la base; IVA repercutido 477… y recargo; retención 473…) y un registro en el libro de IVA repercutido. Las ventas pueden ir a una sola cuenta, **desglosadas por familia** o **por artículo** (cada familia y cada artículo llevan su cuenta). Opcional: crear efectos a cobrar en Tesorería.
  - **Facturas recibidas:** lo mismo con proveedores 400…/acreedores 410…, compras 600… e IVA soportado 472….
  - **Cobros y pagos:** asiento contra la cuenta de caja o banco que tiene asignada cada forma de cobro o de pago (hasta 10).
  - **Concepto del asiento:** un texto base, el concepto de la ficha del cliente o el principio de su nombre.
  - Cada documento traspasado queda marcado (`TRAFAC`, `TRACOB`, `TRALCO`, `TRAALB`, `TRAFAB`, `TRALPF`…: «Traspasado a contabilidad») para no pasarlo dos veces.
- **Lo que Factusol guarda para el enlace** (ya está en la estructura guardada): `F_ENL` (toda la configuración: cuentas raíz de clientes/proveedores/acreedores, IVA, recargo, retenciones, ventas, descuentos, portes, cuentas de cobro y pago 1..10, tipo de desglose, textos de los asientos, carpeta, empresa y ejercicio de ContaSOL); en el cliente `CUECLI`, `PGCCLI` y `CCOCLI`; en el proveedor `CUEPRO`, `CCOPRO` y `CCEPRO`; en la familia `CUEFAM`/`CUCFAM`; en el artículo `NCCART`/`CUCART`; en el banco `CCOBAN`.
- **Qué falta por saber, y por eso hay que ver ContaSOL:** cómo guarda el plan de cuentas, el diario (asientos y apuntes), los libros de IVA, la tesorería (efectos), los ejercicios y la apertura/cierre, y qué deja escrito el traspaso en su lado. Al conectar: localizar la carpeta de datos (suele ser `…\CONTASOL\Datos`, con un fichero por empresa y ejercicio como en Factusol), sacar la estructura completa y guardarla como se hizo con `Factusol_estructura.md`.
- **Idea de diseño para ContaGlass** (a confirmar cuando se vea ContaSOL): módulo aparte en el panel (sección de permisos propia), con plan de cuentas, diario, mayor, balance de sumas y saldos y libros de IVA; ajustes del enlace equivalentes a `F_ENL`; y un «Traspasar a ContaGlass» que genere los asientos desde las facturas y los cobros de FactuGlass, los marque como traspasados y permita deshacerlo. En FactuGlass habrá que añadir la cuenta contable al cliente, a la familia, al artículo y a la forma de pago (el importador ya puede traerlas de Factusol).
