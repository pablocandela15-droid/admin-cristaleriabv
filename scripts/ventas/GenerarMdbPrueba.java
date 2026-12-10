// Genera el Access de prueba del importador de Factusol (src/lib/ventas/__tests__/datos/factusol-prueba.mdb): un
// ejercicio INVENTADO con las tablas y columnas que lee el panel (src/lib/ventas/factusol.ts), en formato Jet 4 como
// los de FactuSOL 2015. Ningún dato es real. Solo hace falta volver a lanzarlo si cambia lo que lee el importador:
//
//   javac -cp jackcess-4.0.5.jar:commons-lang3-3.14.0.jar:commons-logging-1.3.0.jar scripts/ventas/GenerarMdbPrueba.java -d /tmp/gen
//   java  -cp /tmp/gen:jackcess-4.0.5.jar:commons-lang3-3.14.0.jar:commons-logging-1.3.0.jar GenerarMdbPrueba src/lib/ventas/__tests__/datos/factusol-prueba.mdb
import com.healthmarketscience.jackcess.*;
import java.io.File;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;

public class GenerarMdbPrueba {
  static Database db;

  /** "CODCLI:i32 NOFCLI:t100 OBSCLI:memo …" → tabla. Tipos: tN texto, i16, i32, cur moneda, dt fecha, memo, sgl real. */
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
      else if (t.equals("sgl")) cb = new ColumnBuilder(p[0], DataType.FLOAT);
      else throw new IllegalArgumentException(c);
      tb.addColumn(cb);
    }
    return tb.toTable(db);
  }

  /** fila(t, "CODCLI", 1, "NOFCLI", "Ana", …): lo que no se nombra queda vacío (null), como en Factusol. */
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

  static String cabecera(String s) {
    StringBuilder b = new StringBuilder();
    b.append("TIP").append(s).append(":t1 COD").append(s).append(":i32 REF").append(s).append(":t50 FEC").append(s).append(":dt EST").append(s)
     .append(":i16 CLI").append(s).append(":i32 CNO").append(s).append(":t100 CDO").append(s).append(":t100 CPO").append(s).append(":t30 CCP").append(s)
     .append(":t10 CPR").append(s).append(":t40 CNI").append(s).append(":t18 TIV").append(s).append(":i16 REQ").append(s).append(":i32 TEL").append(s).append(":t20 ");
    for (int n = 1; n <= 3; n++)
      for (String c : new String[] {"NET", "PDTO", "IDTO", "PPPA", "IPPA", "BAS", "PIVA", "IIVA", "PREC", "IREC"}) b.append(c).append(n).append(s).append(":cur ");
    b.append("PRET1").append(s).append(":cur IRET1").append(s).append(":cur TOT").append(s).append(":cur FOP").append(s).append(":t3 OB1").append(s)
     .append(":t100 OB2").append(s).append(":t100 PRI").append(s).append(":memo COM").append(s).append(":memo CEM").append(s).append(":t60 CPA").append(s)
     .append(":t50 NET4").append(s).append(":cur IDTO4").append(s).append(":cur IPPA4").append(s).append(":cur BAS4").append(s).append(":cur ");
    if (!s.equals("PRE")) b.append("COB").append(s).append(":i16 ");
    return b.toString();
  }

  static String linea(String s, boolean conOrigen) {
    String b = "TIP" + s + ":t1 COD" + s + ":i32 POS" + s + ":i16 ART" + s + ":t13 DES" + s + ":memo CAN" + s + ":cur DT1" + s + ":sgl DT2" + s + ":sgl DT3" + s
      + ":sgl PRE" + s + ":cur TOT" + s + ":cur IVA" + s + ":" + (s.equals("LAL") ? "i16" : "sgl") + " ALT" + s + ":cur ANC" + s + ":cur COS" + s + ":cur ";
    if (conOrigen) b += "DOC" + s + ":t1 DTP" + s + ":t1 DCO" + s + ":i32 EJE" + s + ":t4 ";
    return b;
  }

  public static void main(String[] a) throws Exception {
    File destino = new File(a[0]);
    destino.getParentFile().mkdirs();
    destino.delete();
    db = new DatabaseBuilder(destino).setFileFormat(Database.FileFormat.V2000).create();

    Table emp = tabla("F_EMP", "CODEMP:t3 NIFEMP:t18 DENEMP:t100 NOMEMP:t100 DOMEMP:t100 NUMEMP:t5 POBEMP:t30 CPOEMP:t10 PROEMP:t40 TELEMP:t12 EJEEMP:t4 REGEMP:t30 EMAEMP:t50 WEBEMP:t50");
    fila(emp, "CODEMP", "001", "NIFEMP", "B00000000", "DENEMP", "Cristalería de Prueba SL", "NOMEMP", "Cristalería Prueba", "DOMEMP", "Calle Inventada", "NUMEMP", "12",
      "POBEMP", "Elche", "CPOEMP", "03200", "PROEMP", "Alicante", "TELEMP", "965000000", "EJEEMP", "2025", "REGEMP", "RM Alicante, tomo 1", "EMAEMP", "hola@example.com", "WEBEMP", "www.example.com");

    Table aut = tabla("F_AUT", "CODAUT:i16 IVA1AUT:cur IVA2AUT:cur IVA3AUT:cur REQ1AUT:cur REQ2AUT:cur REQ3AUT:cur");
    fila(aut, "CODAUT", 1, "IVA1AUT", 21, "IVA2AUT", 10, "IVA3AUT", 4, "REQ1AUT", 5.2, "REQ2AUT", 1.4, "REQ3AUT", 0.5);

    Table fpa = tabla("F_FPA", "CODFPA:t3 DESFPA:t100 VENFPA:i16 DIA1FPA:t3 DIA2FPA:t3 DIA3FPA:t3 DIA4FPA:t3 DIA5FPA:t3 DIA6FPA:t3 EFEFPA:i16 MESFPA:i16");
    fila(fpa, "CODFPA", "CON", "DESFPA", "Contado", "VENFPA", 1, "DIA1FPA", "0", "EFEFPA", 1, "MESFPA", 0);
    fila(fpa, "CODFPA", "T30", "DESFPA", "Transferencia a 30 días", "VENFPA", 1, "DIA1FPA", "30", "EFEFPA", 0, "MESFPA", 0);
    fila(fpa, "CODFPA", "G36", "DESFPA", "Giro a 30 y 60 días", "VENFPA", 2, "DIA1FPA", "30", "DIA2FPA", "60", "DIA3FPA", "90", "EFEFPA", 0, "MESFPA", 0);
    fila(fpa, "CODFPA", "M2", "DESFPA", "A dos meses", "VENFPA", 1, "DIA1FPA", "2", "EFEFPA", 0, "MESFPA", 1);

    Table fam = tabla("F_FAM", "CODFAM:t3 DESFAM:t50");
    fila(fam, "CODFAM", "VID", "DESFAM", "Vidrio");
    fila(fam, "CODFAM", "ESP", "DESFAM", "Espejos");

    Table tar = tabla("F_TAR", "CODTAR:i32 DESTAR:t50 IVATAR:i32");
    fila(tar, "CODTAR", 1, "DESTAR", "General", "IVATAR", 0);
    fila(tar, "CODTAR", 2, "DESTAR", "Otra", "IVATAR", 0);
    Table lta = tabla("F_LTA", "TARLTA:i32 ARTLTA:t13 MARLTA:cur PRELTA:cur");
    fila(lta, "TARLTA", 1, "ARTLTA", "V4", "PRELTA", 19.5);
    fila(lta, "TARLTA", 1, "ARTLTA", "E5", "PRELTA", 30);
    fila(lta, "TARLTA", 1, "ARTLTA", "MO", "PRELTA", 28.1234);
    fila(lta, "TARLTA", 2, "ARTLTA", "V4", "PRELTA", 99);
    Table sto = tabla("F_STO", "ARTSTO:t13 ALMSTO:t3 ACTSTO:cur");
    fila(sto, "ARTSTO", "V4", "ALMSTO", "GEN", "ACTSTO", 12.5);
    fila(sto, "ARTSTO", "V4", "ALMSTO", "AL2", "ACTSTO", 2);
    fila(sto, "ARTSTO", "E5", "ALMSTO", "GEN", "ACTSTO", 0);

    Table art = tabla("F_ART", "CODART:t13 FAMART:t3 DESART:t50 TIVART:i16 PCOART:cur UBIART:t30 OBSART:memo NPUART:i16 REFART:t30 DLAART:memo STOART:i16 DSCART:i16 EANART:t50");
    fila(art, "CODART", "V4", "FAMART", "VID", "DESART", "Vidrio 4 mm", "TIVART", 0, "PCOART", 8.1234, "UBIART", "A1", "OBSART", "Pedir por planchas", "NPUART", 0,
      "REFART", "REF-V4", "DLAART", "Vidrio float incoloro de 4 mm.\r\nCorte a medida.", "STOART", 1, "DSCART", 0, "EANART", "8400000000017");
    fila(art, "CODART", "E5", "FAMART", "ESP", "DESART", "Espejo 5 mm", "TIVART", 0, "PCOART", 12.5, "NPUART", 0, "STOART", 0, "DSCART", 0);
    fila(art, "CODART", "MO", "FAMART", "ZZZ", "DESART", "Mano de obra (reforma de vivienda)", "TIVART", 1, "PCOART", 0, "NPUART", 0, "STOART", 0, "DSCART", 0);
    fila(art, "CODART", "VIEJO", "DESART", "Artículo descatalogado", "TIVART", 3, "PCOART", 1, "NPUART", 0, "STOART", 0, "DSCART", 1);

    Table cli = tabla("F_CLI", "CODCLI:i32 NIFCLI:t18 NOFCLI:t100 NOCCLI:t100 DOMCLI:t100 POBCLI:t30 CPOCLI:t10 PROCLI:t40 TELCLI:t50 MOVCLI:t50 PCOCLI:t50 FPACLI:t3 IVACLI:i16 REQCLI:i16 "
      + "EMACLI:t60 OBSCLI:memo PAICLI:t50 SWFCLI:t50 ESTCLI:i32 RETCLI:i16 PRECLI:cur DTCCLI:cur");
    fila(cli, "CODCLI", 1, "NIFCLI", "12345678Z", "NOFCLI", "Ana Pérez Ñíguez", "NOCCLI", "Ana Pérez Ñíguez", "DOMCLI", "C/ Mayor, 1", "POBCLI", "Elche", "CPOCLI", "03201", "PROCLI", "Alicante",
      "TELCLI", "600000000", "MOVCLI", "611111111", "PCOCLI", "Ana", "FPACLI", "T30", "IVACLI", 0, "REQCLI", 0, "EMACLI", "ana@example.com", "OBSCLI", "Llamar por la tarde",
      "PAICLI", "España", "SWFCLI", "ES00 0000 0000 0000 0000 0000", "ESTCLI", 1, "RETCLI", 0, "PRECLI", 0, "DTCCLI", 5);
    fila(cli, "CODCLI", 2, "NIFCLI", "B03000000", "NOFCLI", "Carpintería Sol SL", "NOCCLI", "Carpintería Sol", "POBCLI", "Crevillent", "FPACLI", "G36", "IVACLI", 0, "REQCLI", 1,
      "ESTCLI", 1, "RETCLI", 1, "PRECLI", 15, "DTCCLI", 0);
    fila(cli, "CODCLI", 3, "NOFCLI", "Cliente de Baja SA", "FPACLI", "XXX", "IVACLI", 0, "REQCLI", 0, "ESTCLI", 3, "RETCLI", 0, "PRECLI", 7);
    fila(cli, "CODCLI", 4, "NIFCLI", "FR00000000000", "NOCCLI", "Verre du Sud", "IVACLI", 2, "REQCLI", 0, "PAICLI", "Francia", "ESTCLI", 2);

    // Presupuestos
    Table pre = tabla("F_PRE", cabecera("PRE"));
    fila(pre, "TIPPRE", "1", "CODPRE", 9, "REFPRE", "Reforma baño", "FECPRE", f(2025, 1, 5), "ESTPRE", 3, "CLIPRE", 2, "CNOPRE", "Carpintería Sol SL", "CPOPRE", "Crevillent",
      "CNIPRE", "B03000000", "TIVPRE", 0, "REQPRE", 0, "NET1PRE", 100, "BAS1PRE", 100, "PIVA1PRE", 21, "IIVA1PRE", 21, "TOTPRE", 121, "FOPPRE", "G36",
      "OB1PRE", "Plazo: 15 días", "COMPRE", "Medidas a confirmar en obra.", "PRIPRE", "Cliente habitual");
    fila(pre, "TIPPRE", "1", "CODPRE", 10, "FECPRE", f(2025, 2, 1), "ESTPRE", 2, "CLIPRE", 1, "CNOPRE", "Ana Pérez Ñíguez", "TIVPRE", 0, "REQPRE", 0, "TOTPRE", 0);
    Table lps = tabla("F_LPS", linea("LPS", false));
    fila(lps, "TIPLPS", "1", "CODLPS", 9, "POSLPS", 2, "DESLPS", "Corte a medida incluido", "CANLPS", 0, "PRELPS", 0, "TOTLPS", 0, "IVALPS", 0f);
    fila(lps, "TIPLPS", "1", "CODLPS", 9, "POSLPS", 1, "ARTLPS", "V4", "DESLPS", "Vidrio 4 mm", "CANLPS", 2, "DT1LPS", 0f, "PRELPS", 50, "TOTLPS", 100, "IVALPS", 0f,
      "ALTLPS", 1.2, "ANCLPS", 0.8, "COSLPS", 8.1234);

    // Albaranes
    Table alb = tabla("F_ALB", cabecera("ALB"));
    fila(alb, "TIPALB", "1", "CODALB", 40, "FECALB", f(2025, 3, 1), "ESTALB", 1, "CLIALB", 1, "CNOALB", "Ana Pérez Ñíguez", "CDOALB", "C/ Mayor, 1", "CPOALB", "Elche", "CCPALB", "03201",
      "CPRALB", "Alicante", "CNIALB", "12345678Z", "TIVALB", 0, "REQALB", 0, "TELALB", "600000000", "NET1ALB", 100, "BAS1ALB", 100, "PIVA1ALB", 21, "IIVA1ALB", 21, "TOTALB", 121,
      "FOPALB", "T30", "COBALB", 0);
    fila(alb, "TIPALB", "1", "CODALB", 41, "FECALB", f(2025, 3, 2), "ESTALB", 0, "CLIALB", 2, "CNOALB", "Carpintería Sol SL", "TIVALB", 0, "REQALB", 1,
      "NET1ALB", 200, "BAS1ALB", 200, "PIVA1ALB", 21, "IIVA1ALB", 42, "PREC1ALB", 5.2, "IREC1ALB", 10.4, "NET2ALB", 50, "BAS2ALB", 50, "PIVA2ALB", 10, "IIVA2ALB", 5,
      "PREC2ALB", 1.4, "IREC2ALB", 0.7, "TOTALB", 308.1, "FOPALB", "G36", "COBALB", 2);
    Table lal = tabla("F_LAL", linea("LAL", true));
    fila(lal, "TIPLAL", "1", "CODLAL", 40, "POSLAL", 1, "ARTLAL", "E5", "DESLAL", "Espejo 5 mm", "CANLAL", 2, "PRELAL", 50, "TOTLAL", 100, "IVALAL", 0, "DOCLAL", "P", "DTPLAL", "1", "DCOLAL", 9);
    fila(lal, "TIPLAL", "1", "CODLAL", 41, "POSLAL", 1, "ARTLAL", "V4", "DESLAL", "Vidrio 4 mm", "CANLAL", 10, "DT1LAL", 0f, "PRELAL", 20, "TOTLAL", 200, "IVALAL", 0);
    fila(lal, "TIPLAL", "1", "CODLAL", 41, "POSLAL", 2, "ARTLAL", "MO", "DESLAL", "Mano de obra", "CANLAL", 2, "DT1LAL", 50f, "PRELAL", 50, "TOTLAL", 50, "IVALAL", 1);
    Table lac = tabla("F_LAC", "TFALAC:t1 CALLAC:i32 LINLAC:i32 FECLAC:dt IMPLAC:cur CPTLAC:t40 TIPLAC:i16 FPALAC:t3");
    fila(lac, "TFALAC", "1", "CALLAC", 41, "LINLAC", 1, "FECLAC", f(2025, 3, 2), "IMPLAC", 100, "CPTLAC", "A cuenta", "TIPLAC", 0, "FPALAC", "CON");

    // Facturas
    Table fac = tabla("F_FAC", cabecera("FAC"));
    fila(fac, "TIPFAC", "1", "CODFAC", 120, "FECFAC", f(2025, 3, 10), "ESTFAC", 2, "CLIFAC", 1, "CNOFAC", "Ana Pérez Ñíguez", "CNIFAC", "12345678Z", "TIVFAC", 0, "REQFAC", 0,
      "NET1FAC", 100, "BAS1FAC", 100, "PIVA1FAC", 21, "IIVA1FAC", 21, "TOTFAC", 121, "FOPFAC", "T30", "CEMFAC", "ana@example.com", "CPAFAC", "España");
    fila(fac, "TIPFAC", "1", "CODFAC", 121, "FECFAC", f(2025, 6, 30), "ESTFAC", 1, "CLIFAC", 2, "CNOFAC", "Carpintería Sol SL", "TIVFAC", 0, "REQFAC", 0,
      "NET1FAC", 1000, "PDTO1FAC", 10, "IDTO1FAC", 100, "BAS1FAC", 900, "PIVA1FAC", 21, "IIVA1FAC", 189, "PRET1FAC", 15, "IRET1FAC", 135, "TOTFAC", 954, "FOPFAC", "G36");
    fila(fac, "TIPFAC", "2", "CODFAC", 1, "FECFAC", f(2025, 7, 1), "ESTFAC", 4, "CLIFAC", 4, "CNOFAC", "Verre du Sud", "TIVFAC", 2, "REQFAC", 0, "NET4FAC", 300, "BAS4FAC", 300, "TOTFAC", 300);
    fila(fac, "TIPFAC", "1", "CODFAC", 122, "FECFAC", f(2025, 7, 15), "ESTFAC", 0, "CLIFAC", 99, "CNOFAC", "Cliente de paso", "TIVFAC", 0, "REQFAC", 0,
      "NET1FAC", -100, "BAS1FAC", -100, "PIVA1FAC", 21, "IIVA1FAC", -21, "TOTFAC", -121);
    Table lfa = tabla("F_LFA", linea("LFA", true));
    fila(lfa, "TIPLFA", "1", "CODLFA", 120, "POSLFA", 1, "ARTLFA", "E5", "DESLFA", "Espejo 5 mm", "CANLFA", 2, "PRELFA", 50, "TOTLFA", 100, "IVALFA", 0f, "DOCLFA", "A", "DTPLFA", "1", "DCOLFA", 40, "EJELFA", "2025");
    fila(lfa, "TIPLFA", "1", "CODLFA", 121, "POSLFA", 1, "ARTLFA", "NOEXISTE", "DESLFA", "Mampara a medida", "CANLFA", 1, "PRELFA", 1000, "TOTLFA", 1000, "IVALFA", 0f);
    fila(lfa, "TIPLFA", "2", "CODLFA", 1, "POSLFA", 1, "DESLFA", "Verre trempé", "CANLFA", 3, "PRELFA", 100, "TOTLFA", 300, "IVALFA", 3f);
    fila(lfa, "TIPLFA", "1", "CODLFA", 122, "POSLFA", 1, "DESLFA", "Abono", "CANLFA", -1, "PRELFA", 100, "TOTLFA", -100, "IVALFA", 0f);
    Table lco = tabla("F_LCO", "TFALCO:t1 CFALCO:i32 LINLCO:i32 FECLCO:dt IMPLCO:cur CPTLCO:t40 TIPLCO:i16 FPALCO:t3");
    fila(lco, "TFALCO", "1", "CFALCO", 120, "LINLCO", 1, "FECLCO", f(2025, 4, 9), "IMPLCO", 121, "CPTLCO", "Transferencia", "TIPLCO", 0, "FPALCO", "T30");
    fila(lco, "TFALCO", "1", "CFALCO", 121, "LINLCO", 2, "FECLCO", f(2025, 8, 29), "IMPLCO", 477, "CPTLCO", "Giro 2", "TIPLCO", 0, "FPALCO", "G36");
    fila(lco, "TFALCO", "1", "CFALCO", 121, "LINLCO", 1, "FECLCO", f(2025, 7, 30), "IMPLCO", 477, "CPTLCO", "Giro 1", "TIPLCO", 0, "FPALCO", "G36");
    fila(lco, "TFALCO", "1", "CFALCO", 121, "LINLCO", 3, "FECLCO", f(2025, 9, 2), "IMPLCO", 477, "CPTLCO", "Devolución giro 2", "TIPLCO", 1, "FPALCO", "G36");

    Table ref = tabla("F_REF", "DINREF:t3 TIIREF:t1 COIREF:i32 DFIREF:t3 TIFREF:t1 COFREF:i32");
    fila(ref, "DINREF", "PRE", "TIIREF", "1", "COIREF", 9, "DFIREF", "ALB", "TIFREF", "1", "COFREF", 40);
    fila(ref, "DINREF", "ALB", "TIIREF", "1", "COIREF", 40, "DFIREF", "FAC", "TIFREF", "1", "COFREF", 120);
    fila(ref, "DINREF", "PED", "TIIREF", "1", "COIREF", 1, "DFIREF", "ALB", "TIFREF", "1", "COFREF", 40);

    // Una tabla que el panel no lee, para comprobar que no molesta.
    Table otra = tabla("F_CFG", "CODCFG:t50 NUMCFG:cur TEXCFG:memo TIPCFG:i16");
    fila(otra, "CODCFG", "X", "NUMCFG", 1, "TEXCFG", "no se lee", "TIPCFG", 0);

    db.close();
    System.out.println("Creado " + destino + " (" + destino.length() + " bytes)");
  }
}
