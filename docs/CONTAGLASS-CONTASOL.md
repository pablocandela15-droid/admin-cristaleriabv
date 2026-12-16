# ContaSOL de la cristalería y módulo «ContaGlass» del panel

Documento de contexto del módulo de contabilidad del panel. Reúne lo averiguado sobre el ContaSOL de Cristalería BV y lo decidido y construido para sustituirlo, enlazado con FactuGlass (el antiguo «Ventas», ver [VENTAS-FACTUSOL.md](VENTAS-FACTUSOL.md)).

> **Contraseña extra (10/12/2026):** este módulo va detrás de «Ventas» (se entra pulsando el logotipo del menú desde el 14/12/2026), que pide una contraseña extra, se cierra solo por inactividad y registra los accesos. Ver [CANDADO-VENTAS.md](CANDADO-VENTAS.md).

- **Escrito:** jueves 10/12/2026 (hora de Madrid). El apartado 6 (estado) es lo que antes caduca.
- **Origen:** lectura en solo lectura del servidor PCSRV1 (`C:\CONTASOL2015`) el 10/12/2026 y trabajo en este repositorio.
- **Qué NO contiene:** ningún dato de cuentas, asientos, clientes ni importes de la empresa. Solo estructura y decisiones.

## 1. Qué pidió Pablo y qué se decidió

1. El 10/12/2026 pidió que el sustituto de ContaSOL se llame **ContaGlass** y que FactuGlass y ContaGlass estén «conectados tal y como se conectan esos dos programas en la realidad». Después conectó el ordenador con ContaSOL: «replícala entera».
2. Igual que FactuGlass, es **un módulo del panel, por fases**: sección de permisos `contabilidad`, ruta `/contabilidad`, tablas y funciones `conta_*`, código en `src/lib/contabilidad`, `src/components/contabilidad` y `src/hooks/useContabilidad.ts`. «ContaGlass» es el nombre visible.
3. Siguen en vigor los límites de Pablo (sección 2 de VENTAS-FACTUSOL.md): PCSRV1 en solo lectura, solo estructura, ficheros copiados fuera del proyecto y de GitHub, datos de prueba inventados, y todo se publica directamente en producción por una release.

## 2. El programa y sus datos

- **ContaSOL 2015** de Software DELSOL, en `C:\CONTASOL2015`. Mismas convenciones que FactuSOL: Access `.MDB` (Jet 4) **sin contraseña**, tablas `F_XXX`, columnas de 3 letras + sufijo de la tabla, sin claves foráneas.
- **Una base por empresa y ejercicio** en `Datos\`: `EEEAAAA.MDB` (`0022021.MDB`) o, para empresas con código corto, `EE_AAAA.MDB` (`50_2021.MDB`). Todas con el mismo esquema (57 tablas). Además `General.mdb` (empresas, usuarios, planes contables, enlace), `GeneralAux.mdb`, `Terminal.mdb` y plantillas.
- En PCSRV1 hay tres empresas (001, 002 y 50) y la contabilidad solo llega a 2021. Los ejercicios posteriores están en otro ordenador: Pablo copiará su carpeta `Datos` y la subirá desde ContaGlass › Ajustes.
- La estructura completa (todas las tablas, columnas, tipos, listas de valores e índices) está en la carpeta de archivos del proyecto de Claude: `contexto/Contasol_estructura.md`.

Tablas que importan para la primera fase:

| Tabla | Qué es | Columnas que se leen |
|---|---|---|
| `F_EMP` | Empresa y ejercicio | `EJEEMP` (texto), `FEIEMP`, `FEFEMP` |
| `F_MAE` | Plan de cuentas, todos los niveles | `CODMAE`, `NOMMAE` |
| `F_CLI`, `F_PRO` | Fichas de clientes y proveedores; **su clave es la cuenta** | `COD`, `NOM`, `CIF`, `DOM`, `CPO`, `POB`, `POV`, `TEL`, `EMA` |
| `F_APU` | Apuntes. Un asiento es «diario + fecha + número» (`DIAAPU`, `FECAPU`, `ASIAPU`), ordenado por `ORDAPU` | `CUEAPU`, `IMEAPU`, `D-HAPU` ('D'/'H'), `CONAPU`, `DOCAPU`, `PUNAPU`, `TIVAPU` ('R'/'S'), `CIVAPU` |
| `F_IVR`, `F_IVS` | Libros de IVA repercutido y soportado | `COD`, `FEC`, `FFA`, `CUE`, `FAC`, `NOM`, `CIF`, `BA0`–`BA3`, `PI1`–`3`, `PR1`–`3`, `CI1`–`3`, `CR1`–`3`, `TOT`, `PRET`, `IRET`, `347`; en soportado `DEDIVS`, `INVIVS` |

El apunte enlaza con su registro de IVA por `TIVAPU` + `CIVAPU`. Los registros de IVA guardan además qué documento de FactuSOL los creó (`FDO`, `FTI`, `FCO`): es la huella del traspaso entre los dos programas.

## 3. Cómo se enlazan FactuSOL y ContaSOL, y cómo lo hace el panel

En los programas de DELSOL el enlace se configura una vez y el traspaso lo lanza el usuario (por fechas o por números); no es automático al emitir. Cada factura emitida da un asiento (cliente al debe por el total; ventas al haber por la base; IVA repercutido y recargo; retención) y un registro en el libro de IVA; cada cobro, un asiento de caja o banco contra el cliente; y el documento queda marcado como traspasado. Las ventas pueden ir a una cuenta, por familia o por artículo, y la cuenta del cliente se crea sola (raíz + código).

En el panel:

- **Ajustes del enlace** (`conta_config`, ContaGlass › Ajustes): raíz de clientes (430), cuentas de ventas (700), devoluciones, IVA repercutido (477), recargo, retenciones (473), caja (570) y banco (572); desglose de ventas (una cuenta, por familia o por artículo); textos de los asientos; y dígitos de las cuentas (8).
- **Cuentas en FactuGlass:** `clientes.cuenta_contable`, `ventas_familias.cuenta_ventas`, `ventas_articulos.cuenta_ventas` y `ventas_formas_pago.cuenta_cobro`. Solo se enseñan si ContaGlass está en marcha.
- **Traspaso:** «Traer facturas» en el diario (ver más abajo; los cobros, con `conta_traspasar_ventas`) o «Pasar a ContaGlass» dentro de una factura (`conta_traspasar_factura`). La marca de traspasado es el propio asiento: `conta_asientos.ventas_documento_id` / `ventas_cobro_id`, con índice único, así que nada se pasa dos veces. Borrar el asiento deja la factura lista para pasarla otra vez.
- Las facturas **importadas de Factusol** no se traspasan salvo que se pida (su contabilidad ya vendrá en lo importado de ContaSOL). Una rectificativa (importes en negativo) cambia de lado y usa la cuenta de devoluciones si está puesta.
- **«Traer facturas»** (16/12/2026, migración `20261216201000_conta_traer_facturas.sql`): una lista de las facturas sin asiento de unas fechas, **recibidas** (las de proveedor del módulo Facturas) o **emitidas** (FactuGlass), con las cuentas que le tocan a cada una y de dónde sale la propuesta, como hacen los programas de contabilidad actuales:
  - *Aprendida*: la cuenta de gasto usada la última vez con ese proveedor (`proveedores.cuenta_gasto`, se guarda al contabilizar, igual que `proveedores.cuenta_contable`).
  - *Historial*: la cuenta de gasto (o de ventas) más usada con ese tercero en los asientos que ya hay, los importados de ContaSOL incluidos. La cuenta del proveedor se encuentra por su NIF entre las 400/410 existentes.
  - *IA*: la que propone Claude con «Proponer cuentas con IA» (Edge Function `conta-cuentas-ia`, que solo escribe en `conta_propuestas_cuentas`; ve el plan de cuentas, las líneas de la factura y las notas del proveedor, y decide también proveedor 400 o acreedor 410).
  - *Ajustes*: compras (600) o ventas (700) de Ajustes.
  Las cuentas se pueden cambiar en la lista antes de pulsar «Contabilizar» (`conta_contabilizar_facturas`, una a una: la que falla sale con su motivo). Una factura recibida da gasto (6xx, o 2xx si es inmovilizado) e IVA soportado (472) al debe y proveedor/acreedor (raíz + siguiente número libre) y retención (4751) al haber, con su registro en el libro de IVA soportado (una base por tipo de IVA de las líneas); un abono, al revés. El asiento lleva `conta_asientos.factura_id` (no se contabiliza dos veces) y origen «facturas». Las recibidas que ya están en el libro de IVA soportado con el mismo número y NIF (de ContaSOL) salen escondidas y marcadas «Ya en la contabilidad». Una emitida puede llevar otra cuenta de ventas: todas sus ventas pasan a esa cuenta.
- En FactuGlass las facturas con asiento llevan la etiqueta «ContaGlass» y, dentro, el número de asiento con enlace (`/contabilidad?asiento=<id>`).

## 4. Modelo de datos de ContaGlass

Migración `supabase/migrations/20261210200000_contaglass.sql` (vuelta atrás en `supabase/rollbacks/`).

| Tabla | Contenido |
|---|---|
| `conta_config` | Una fila: dígitos y ajustes del enlace. |
| `conta_ejercicios` | Ejercicio, fechas y si está cerrado (cerrado = no se toca). |
| `conta_cuentas` | Plan de cuentas. Sembrado con el PGC de PYMES (grupos y cuentas de 3 dígitos). Las auxiliares tienen los dígitos de `conta_config`; pueden llevar NIF y dirección (clientes, proveedores). |
| `conta_asientos`, `conta_apuntes` | Diario. Numeración por ejercicio y diario (`conta_numeracion`). Origen: manual, FactuGlass o ContaSOL. |
| `conta_iva` | Libros de IVA (repercutido y soportado), con sus líneas por tipo, retención, deducible, bien de inversión y 347, enlazados con su asiento. |

Reglas que impone la base (no la pantalla):

- Asientos, apuntes e IVA **solo se escriben con funciones** (`conta_guardar_asiento`, `conta_borrar_asiento`, `conta_puntear`, `conta_guardar_ejercicio`, los traspasos y el importador). Un asiento siempre cuadra, solo usa cuentas auxiliares que existan y no entra en un ejercicio cerrado.
- Una cuenta tecleada corta se completa: «700» es `70000000` y «430.12» es `43000012`.
- Lectura con `can_read_section('contabilidad')` y cambios con `can_edit_section('contabilidad')`, también el traspaso desde FactuGlass. Saber qué facturas están traspasadas (`conta_traspasados`) vale con leer `ventas` o `contabilidad`.
- Informes: `conta_sumas_y_saldos` (por nivel de dígitos y entre fechas), `conta_mayor` (con saldo anterior) y `conta_resumen`; y, desde la migración `20261216200000_contaglass_informes.sql` (sección 6 bis), `conta_saldos_cuentas`, `conta_saldos_mensuales`, `conta_diario`, `conta_extracto` y `conta_asientos_descuadrados`.
- Auditoría en ajustes, cuentas, asientos e IVA, salvo durante una importación.

## 5. Importar de ContaSOL

ContaGlass › Ajustes › Importar de ContaSOL: se elige **la carpeta de ContaSOL o una copia de su carpeta `Datos`** (o los `.MDB` sueltos). De todo lo que trae, `ficherosContasol` se queda con los ficheros de ejercicio, agrupados por empresa; solo se usan los de la **empresa 50 («50-CBV», la de Cristalería BV), todos sus ejercicios**; las demás empresas de la carpeta no se leen y un `.MDB` suelto de otra empresa se rechaza (pedido por Pablo el 16/12/2026). Los ficheros se leen en el navegador (`src/lib/ventas/leerMdb.ts`), se convierten (`src/lib/contabilidad/contasol.ts`) y se mandan a `conta_importar_contasol`: primero dígitos, ejercicio y cuentas; luego asientos; al final los libros de IVA. El envío es por tandas que se ajustan solas (`src/lib/importarPorTandas.ts`): cada una se mide y la siguiente crece o encoge para rondar los 2,5 segundos; la que se corta por tiempo o por la conexión se parte por la mitad y se repite sola, y un fallo de permisos o de datos para la importación. La base corta a los 8 segundos cualquier petición del panel; la función de importar tiene 45 como colchón (`statement_timeout` puesto en la función, que PostgREST aplica a la llamada). Mientras dura, la importación cuenta como actividad para el cierre automático de «Ventas».

- **Se puede repetir**: la clave de un asiento importado es diario + fecha + número, y la de un registro de IVA, libro + ejercicio + número. Volver a importar actualiza, no duplica.
- Los asientos se traen **tal cual**, aunque no cuadren en ContaSOL (se avisa antes de importar), y las cuentas que falten se crean.
- Los dígitos de las cuentas del panel pasan a ser los de ContaSOL (los más largos, si los ejercicios elegidos no coinciden; en los que tienen menos, a las auxiliares se les meten ceros detrás de las tres primeras cifras: `4300012` pasa a `43000012`). Solo se pueden cambiar mientras no haya apuntes: con el diario ya empezado y otros dígitos, la importación se para con un aviso.
- No se trae en esta fase: efectos y cartera, inmovilizado, presupuestos, plantillas y conceptos, liquidaciones guardadas, departamentos.

## 6. Estado del trabajo (primera fase, 10/12/2026)

Hecho: plan de cuentas, diario con editor de asientos (cuadre, IVA opcional y propuesta de apuntes), mayor con punteo, balance de sumas y saldos, libros de IVA con resumen por tipo y trimestre, ejercicios, ajustes del enlace, traspaso desde FactuGlass e importación de ContaSOL. Exportación a CSV de mayor, balance e IVA.

- **Pruebas:** `scripts/test-contaglass.mjs` (base de datos, dentro de `npm run test:nucleo:db`) y `src/lib/contabilidad/__tests__/` (cálculos e importador, con un `.mdb` de datos inventados que genera `scripts/contabilidad/GenerarMdbContasolPrueba.java`).

Para fases siguientes, en el orden en que suelen hacer falta:

1. Facturas recibidas enlazadas con el módulo Facturas del panel (asiento de compra e IVA soportado automáticos).
2. Cierre del ejercicio: regularización, cierre y apertura automáticos.
3. ~~Balance de situación y cuenta de pérdidas y ganancias~~ (hecho el 16/12/2026, sección 6 bis).
4. Tesorería: efectos a cobrar y a pagar, previsiones.
5. Liquidaciones y modelos (303, 390, 347, 111…): hoy el panel da las cifras del IVA por trimestre, no el modelo.
6. Inmovilizado y amortizaciones; asientos predefinidos y conceptos; presupuestos contables.

## 6 bis. Informes como los de ContaSOL (16/12/2026)

Pablo pidió los informes del menú «Asientos / IVA › Informes» de ContaSOL (diario de movimientos, extracto de movimientos, balance de sumas y saldos sacado por códigos de cuenta, saldos mensuales, asientos descuadrados, pérdidas y ganancias y balance de situación) y mejorar el Mayor.

- **Pestaña «Informes»** (`src/components/contabilidad/InformesConta.tsx` y `informes/`), que sustituye a la de «Sumas y saldos» (`?pestana=balance` lleva a ella). Cada informe sale en pantalla, en PDF con la forma de los listados de ContaSOL (`src/lib/contabilidad/pdfInformes.ts`, se abre en otra pestaña para verlo o imprimirlo) y en Excel (CSV). Las tablas tienen la fila de títulos fija al bajar.
- **Rangos de cuentas por prefijos**, como en ContaSOL: de «430» a «430» son todos los clientes; de «6» a «7», los grupos 6 y 7; «430.12» es la auxiliar 43000012 (`conta_en_rango`).
- **Sumas y saldos**: varios niveles a la vez (grupos, subgrupos, cuentas, subcuentas, 5 dígitos y auxiliares), periodo (ejercicio, trimestre, mes o fechas) con saldo anterior, «solo con saldo» y sin regularización ni cierre. Los totales suman solo el nivel de más detalle.
- **Tipo de asiento deducido** (`conta_tipos_asientos`): lo importado de ContaSOL llega como «normal»; se reconoce la regularización (la 129 contra cuentas de los grupos 6 y 7), el cierre y la apertura (por su concepto y la fecha de fin o inicio del ejercicio) para dejarlos fuera.
- **Pérdidas y ganancias y balance de situación** con los modelos de PYMES del PGC 2008 (`src/lib/contabilidad/informes.ts`): cada cuenta va a la partida de su prefijo más largo; las de saldo cambiante (551, 5523–5525) al activo o al pasivo según su saldo; lo que no encaja se ve en una línea «sin partida» para que el resultado y el balance cuadren. La PyG deja fuera regularización y cierre; el balance, solo el cierre (sin regularizar, el resultado sale de los grupos 6 y 7). Casilla «Desglosar cuentas».
- **Mayor**: flechas para ir a la cuenta anterior o siguiente con apuntes, resumen (saldo anterior, debe, haber, sin puntear y saldo final), contrapartida de cada apunte (con enlace a su mayor), saldo con D/H, filtro de punteados y puntear de golpe lo que falta, periodo rápido, PDF y Excel.
- **Pruebas:** `scripts/test-contaglass-informes.mjs` (base de datos, dentro de `npm run test:nucleo:db`), `src/lib/contabilidad/__tests__/informes.test.ts` y `pdfInformes.test.ts`.

## 7. Preguntas abiertas para Pablo

- ~~Cuál de las empresas de ContaSOL es la cristalería~~: la 50 («50-CBV»), dicho por Pablo el 16/12/2026.
- Con cuántos dígitos trabaja la gestoría y si quieren las ventas por familia.
- Si la contabilidad oficial la sigue llevando la gestoría: ContaGlass no presenta modelos ni legaliza libros.
