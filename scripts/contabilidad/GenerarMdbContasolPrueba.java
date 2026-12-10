// Genera el Access de prueba del importador de ContaSOL (src/lib/contabilidad/__tests__/datos/contasol-prueba.mdb):
// un ejercicio INVENTADO con las tablas y columnas que lee el panel (src/lib/contabilidad/contasol.ts), en formato
// Jet 4 como los de ContaSOL 2015. Ningún dato es real. Solo hace falta volver a lanzarlo si cambia lo que lee el
// importador:
//
//   javac -cp jackcess-4.0.5.jar:commons-lang3-3.14.0.jar:commons-logging-1.3.0.jar scripts/contabilidad/GenerarMdbContasolPrueba.java -d /tmp/gen
//   java  -cp /tmp/gen:jackcess-4.0.5.jar:commons-lang3-3.14.0.jar:commons-logging-1.3.0.jar GenerarMdbContasolPrueba src/lib/contabilidad/__tests__/datos/contasol-prueba.mdb
import com.healthmarketscience.jackcess.*;
import java.io.File;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;

public class GenerarMdbContasolPrueba {
  static Database db;

  /** "CODMAE:t10 NATMAE:i16 …" → tabla. Tipos: tN texto, i16, i32, cur moneda, dt fecha, memo. */
  static Table tabla(String nombre, String columnas) throws Exception {
    TableBuilder tb = new TableBuilder(nombre);
    for (String c : columnas.trim().split("\\s+")) {
      String[] p = c.split(":");
      String t = p[1];
      ColumnBuilder cb;
      if (t.startsWith("t")) cb = new ColumnBuilder(p[0], DataType.TEXT).setLengthInUnits(Integer.parseInt(t.substring(1)));
      else if (t.equals("i16")) cb = new ColumnBuilder(p[0], DataType.INT);
      else if (t.equals("i32")) cb = new ColumnBuilder(p[0], DataType.LONG);
      else if (t.equals("cur")) cb = new ColumnBuilder(p[0], DataType.MONEY);
      else if (t.equals("dt")) cb = new ColumnBuilder(p[0], DataType.SHORT_DATE_TIME);
      else if (t.equals("memo")) cb = new ColumnBuilder(p[0], DataType.MEMO);
      else throw new IllegalArgumentException(c);
      tb.addColumn(cb);
    }
    return tb.toTable(db);
  }

  /** fila(t, "CODMAE", "430", …): lo que no se nombra queda vacío (null), como en ContaSOL. */
  static void fila(Table t, Object... pares) throws Exception {
    Map<String, Object> m = new HashMap<>();
    for (int i = 0; i < pares.length; i += 2) {
      Object v = pares[i + 1];
      Column col = t.getColumn((String) pares[i]);
      if (v instanceof Number && col.getType() == DataType.MONEY) v = new BigDecimal(v.toString());
      m.put((String) pares[i], v);
    }
    t.addRowFromMap(m);
  }

  static LocalDateTime f(int a, int m, int d) { return LocalDateTime.of(a, m, d, 0, 0); }

  static Table apu;

  /** Un apunte: diario, fecha, asiento, orden, cuenta, D/H, importe, concepto, documento y (opcional) enlace con el IVA. */
  static void apunte(int diario, LocalDateTime fecha, int asiento, int orden, String cuenta, String dh, double importe, String concepto, String doc, int punteado, String tiva, int civa) throws Exception {
    fila(apu, "DIAAPU", diario, "FECAPU", fecha, "ASIAPU", asiento, "ORDAPU", orden, "CUEAPU", cuenta, "IMPAPU", 0, "IMEAPU", importe, "MONAPU", "E", "CONAPU", concepto,
      "DOCAPU", doc, "D-HAPU", dh, "PUNAPU", punteado, "TIVAPU", tiva, "CIVAPU", civa, "DEPAPU", 0, "SUBAPU", 0);
  }

  static String iva(String s) {
    StringBuilder b = new StringBuilder();
    b.append("COD").append(s).append(":i32 LIB").append(s).append(":i16 FEC").append(s).append(":dt FFA").append(s).append(":dt CUE").append(s).append(":t10 FAC").append(s)
     .append(":t30 NOM").append(s).append(":t100 CIF").append(s).append(":t18 BA0").append(s).append(":cur ");
    for (String c : new String[] {"BA", "PI", "PR", "CI", "CR"}) for (int n = 1; n <= 3; n++) b.append(c).append(n).append(s).append(":cur ");
    b.append("TOT").append(s).append(":cur SUP").append(s).append(":cur TIP").append(s).append(":i16 347").append(s).append(":i16 PRET").append(s).append(":cur IRET").append(s)
     .append(":cur OBS").append(s).append(":memo FDO").append(s).append(":t1 FTI").append(s).append(":t1 FCO").append(s).append(":i32 ");
    if (s.equals("IVS")) b.append("DEDIVS:i16 PDEIVS:cur INVIVS:i16 ");
    return b.toString();
  }

  public static void main(String[] a) throws Exception {
    File destino = new File(a[0]);
    destino.getParentFile().mkdirs();
    destino.delete();
    db = new DatabaseBuilder(destino).setFileFormat(Database.FileFormat.V2000).create();

    // ── Empresa y ejercicio (EJEEMP es texto, como en ContaSOL) ──
    Table emp = tabla("F_EMP", "CODEMP:t3 NIFEMP:t18 DENEMP:t100 NOMEMP:t100 EJEEMP:t4 FEIEMP:dt FEFEMP:dt AG0EMP:i16 AG1EMP:i16");
    fila(emp, "CODEMP", "002", "NIFEMP", "B00000000", "DENEMP", "Vidrios Inventados SL", "NOMEMP", "Vidrios Inventados", "EJEEMP", "2021", "FEIEMP", f(2021, 1, 1), "FEFEMP", f(2021, 12, 31), "AG0EMP", 4, "AG1EMP", 5);

    // ── Plan de cuentas: grupos y auxiliares de 8 dígitos ──
    Table mae = tabla("F_MAE", "CODMAE:t10 NOMMAE:t100 NEXMAE:t255 NATMAE:i16 OBSMAE:i16");
    String[][] cuentas = {
      {"1", "FINANCIACION BASICA"}, {"10", "CAPITAL"}, {"100", "CAPITAL SOCIAL"}, {"10000000", "CAPITAL SOCIAL"},
      {"4", "ACREEDORES Y DEUDORES"}, {"40", "PROVEEDORES"}, {"400", "PROVEEDORES"}, {"40000001", "ALUMINIOS DE MENTIRA SA"},
      {"43", "CLIENTES"}, {"430", "CLIENTES"}, {"43000001", "CLIENTE UNO INVENTADO"}, {"43000002", "CLIENTE DOS INVENTADO"},
      {"472", "H.P. IVA SOPORTADO"}, {"47200000", "H.P. IVA SOPORTADO"}, {"477", "H.P. IVA REPERCUTIDO"}, {"47700000", "H.P. IVA REPERCUTIDO"},
      {"570", "CAJA, EUROS"}, {"57000000", "CAJA, EUROS"}, {"572", "BANCOS"}, {"57200000", "BANCO DE PRUEBA"},
      {"600", "COMPRAS DE MERCADERIAS"}, {"60000000", "COMPRAS DE MERCADERIAS"}, {"700", "VENTAS DE MERCADERIAS"}, {"70000000", "VENTAS DE MERCADERIAS"},
    };
    for (String[] c : cuentas) fila(mae, "CODMAE", c[0], "NOMMAE", c[1], "NATMAE", 0, "OBSMAE", 0);
    // Una cuenta sin nombre y otra con el código vacío (no se trae).
    fila(mae, "CODMAE", "62900000", "NATMAE", 0);
    fila(mae, "CODMAE", " ", "NOMMAE", "SIN CODIGO");

    // ── Clientes y proveedores: su clave es la cuenta ──
    String tercero = "COD%1$s:t10 NOM%1$s:t100 CIF%1$s:t18 DOM%1$s:t100 CPO%1$s:t10 POB%1$s:t30 POV%1$s:t20 TEL%1$s:t20 EMA%1$s:t60";
    Table cli = tabla("F_CLI", String.format(tercero, "CLI"));
    fila(cli, "CODCLI", "43000001", "NOMCLI", "Cliente Uno Inventado", "CIFCLI", "00000001R", "DOMCLI", "Calle Falsa 1", "CPOCLI", "03330", "POBCLI", "Crevillent",
      "POVCLI", "Alicante", "TELCLI", "600000001", "EMACLI", "uno@example.com");
    fila(cli, "CODCLI", "43000002", "NOMCLI", "Cliente Dos Inventado", "CIFCLI", "00000002W");
    // Un cliente cuya cuenta no está en el plan: se crea con su nombre.
    fila(cli, "CODCLI", "43000003", "NOMCLI", "Cliente Tres Sin Cuenta");
    Table pro = tabla("F_PRO", String.format(tercero, "PRO"));
    fila(pro, "CODPRO", "40000001", "NOMPRO", "Aluminios de Mentira SA", "CIFPRO", "A00000001", "POBPRO", "Elche");

    // ── Apuntes ──
    apu = tabla("F_APU", "DIAAPU:i16 FECAPU:dt ASIAPU:i32 ORDAPU:i32 CUEAPU:t10 IMPAPU:cur IMEAPU:cur MONAPU:t1 CONAPU:t60 DOCAPU:t30 D-HAPU:t1 PUNAPU:i16 TIVAPU:t1 CIVAPU:i32 DEPAPU:i32 SUBAPU:i32");
    // 1 · Apertura.
    apunte(1, f(2021, 1, 1), 1, 1, "57200000", "D", 1000, "ASIENTO DE APERTURA", null, 0, null, 0);
    apunte(1, f(2021, 1, 1), 1, 2, "10000000", "H", 1000, "ASIENTO DE APERTURA", null, 0, null, 0);
    // 2 · Factura emitida (los apuntes están guardados desordenados: manda ORDAPU).
    apunte(1, f(2021, 1, 15), 2, 3, "47700000", "H", 21, "N/ FRA. 1-000001", "1-000001", 0, null, 0);
    apunte(1, f(2021, 1, 15), 2, 1, "43000001", "D", 121, "N/ FRA. 1-000001", "1-000001", 0, "R", 1);
    apunte(1, f(2021, 1, 15), 2, 2, "70000000", "H", 100, "N/ FRA. 1-000001", "1-000001", 0, null, 0);
    // 3 · Cobro, punteado.
    apunte(1, f(2021, 1, 20), 3, 1, "57000000", "D", 121, "COBRO N/ FRA. 1-000001", "1-000001", 1, null, 0);
    apunte(1, f(2021, 1, 20), 3, 2, "43000001", "H", 121, "COBRO N/ FRA. 1-000001", "1-000001", 1, null, 0);
    // 4 · Factura recibida.
    apunte(1, f(2021, 2, 3), 4, 1, "60000000", "D", 200, "S/ FRA. A-77", "A-77", 0, null, 0);
    apunte(1, f(2021, 2, 3), 4, 2, "47200000", "D", 42, "S/ FRA. A-77", "A-77", 0, "S", 1);
    apunte(1, f(2021, 2, 3), 4, 3, "40000001", "H", 242, "S/ FRA. A-77", "A-77", 0, null, 0);
    // 5 · Factura emitida con dos tipos de IVA y una parte exenta.
    apunte(1, f(2021, 3, 1), 5, 1, "43000002", "D", 206, "N/ FRA. 1-000002", "1-000002", 0, "R", 2);
    apunte(1, f(2021, 3, 1), 5, 2, "70000000", "H", 180, "N/ FRA. 1-000002", "1-000002", 0, null, 0);
    apunte(1, f(2021, 3, 1), 5, 3, "47700000", "H", 26, "N/ FRA. 1-000002", "1-000002", 0, null, 0);
    // 6 · Un asiento que no cuadra (se trae tal cual, con aviso).
    apunte(1, f(2021, 3, 5), 6, 1, "57000000", "D", 10, "DESCUADRE DE PRUEBA", null, 0, null, 0);
    // Otro diario, con el mismo número y fecha que el asiento 2: es otro asiento.
    apunte(2, f(2021, 1, 15), 2, 1, "57000000", "D", 5.5, null, null, 0, null, 0);
    apunte(2, f(2021, 1, 15), 2, 2, "57200000", "H", 5.5, "TRASPASO A CAJA", null, 0, null, 0);
    // Apuntes rotos: sin cuenta y sin fecha (no se traen).
    apunte(1, f(2021, 4, 1), 7, 1, null, "D", 1, "SIN CUENTA", null, 0, null, 0);
    apunte(1, null, 8, 1, "57000000", "D", 1, "SIN FECHA", null, 0, null, 0);

    // ── Libros de IVA ──
    Table ivr = tabla("F_IVR", iva("IVR"));
    fila(ivr, "CODIVR", 1, "LIBIVR", 1, "FECIVR", f(2021, 1, 15), "FFAIVR", f(2021, 1, 15), "CUEIVR", "43000001", "FACIVR", "1-000001", "NOMIVR", "Cliente Uno Inventado",
      "CIFIVR", "00000001R", "BA0IVR", 0, "BA1IVR", 100, "PI1IVR", 21, "PR1IVR", 0, "CI1IVR", 21, "CR1IVR", 0, "TOTIVR", 121, "347IVR", 1, "PRETIVR", 0, "IRETIVR", 0,
      "FDOIVR", "F", "FTIIVR", "1", "FCOIVR", 1);
    fila(ivr, "CODIVR", 2, "LIBIVR", 1, "FECIVR", f(2021, 3, 1), "FFAIVR", f(2021, 2, 27), "CUEIVR", "43000002", "FACIVR", "1-000002", "NOMIVR", "Cliente Dos Inventado",
      "CIFIVR", "00000002W", "BA0IVR", 30, "BA1IVR", 100, "PI1IVR", 21, "CI1IVR", 21, "BA2IVR", 50, "PI2IVR", 10, "CI2IVR", 5, "TOTIVR", 206, "347IVR", 1);
    // Con recargo de equivalencia y retención, sin asiento enlazado.
    fila(ivr, "CODIVR", 3, "LIBIVR", 1, "FECIVR", f(2021, 6, 30), "FFAIVR", f(2021, 6, 30), "CUEIVR", "43000001", "FACIVR", "1-000003", "NOMIVR", "Cliente Uno Inventado",
      "BA1IVR", 100, "PI1IVR", 21, "PR1IVR", 5.2, "CI1IVR", 21, "CR1IVR", 5.2, "TOTIVR", 111.2, "347IVR", 0, "PRETIVR", 15, "IRETIVR", 15);
    // Solo base exenta.
    fila(ivr, "CODIVR", 4, "LIBIVR", 1, "FECIVR", f(2021, 7, 1), "FACIVR", "1-000004", "NOMIVR", "Cliente Dos Inventado", "BA0IVR", 80, "TOTIVR", 80, "347IVR", 1);
    // Sin fecha: no se trae. Y uno con fecha de otro año: se avisa.
    fila(ivr, "CODIVR", 5, "LIBIVR", 1, "NOMIVR", "Registro sin fecha", "BA1IVR", 1, "TOTIVR", 1);
    fila(ivr, "CODIVR", 6, "LIBIVR", 1, "FECIVR", f(2022, 1, 2), "NOMIVR", "Cliente Uno Inventado", "FACIVR", "1-000005", "BA1IVR", 10, "PI1IVR", 21, "CI1IVR", 2.1, "TOTIVR", 12.1, "347IVR", 1);

    Table ivs = tabla("F_IVS", iva("IVS"));
    fila(ivs, "CODIVS", 1, "LIBIVS", 1, "FECIVS", f(2021, 2, 3), "FFAIVS", f(2021, 2, 1), "CUEIVS", "40000001", "FACIVS", "A-77", "NOMIVS", "Aluminios de Mentira SA",
      "CIFIVS", "A00000001", "BA1IVS", 200, "PI1IVS", 21, "CI1IVS", 42, "TOTIVS", 242, "347IVS", 1, "DEDIVS", 0, "PDEIVS", 100, "INVIVS", 0);
    fila(ivs, "CODIVS", 2, "LIBIVS", 1, "FECIVS", f(2021, 5, 10), "CUEIVS", "40000001", "FACIVS", "A-90", "NOMIVS", "Aluminios de Mentira SA",
      "BA1IVS", 1000, "PI1IVS", 21, "CI1IVS", 210, "TOTIVS", 1210, "347IVS", 1, "DEDIVS", 1, "INVIVS", 1);

    // Una tabla que el panel no lee, para comprobar que no molesta.
    Table otra = tabla("F_DIA", "CODDIA:i16 DESDIA:t50 ASIDIA:i32");
    fila(otra, "CODDIA", 1, "DESDIA", "DIARIO GENERAL", "ASIDIA", 8);

    db.close();
    System.out.println("Creado " + destino + " (" + destino.length() + " bytes)");
  }
}
