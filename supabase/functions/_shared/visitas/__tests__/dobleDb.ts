/**
 * Doble mínimo del cliente de Supabase para las pruebas de Visitas técnicas: tablas en memoria con los métodos que
 * usa el servicio (select con filtros, insert, update, upsert, single/maybeSingle) y RPC simuladas a mano.
 */
type Fila = Record<string, unknown>;
type Filtro = (f: Fila) => boolean;

export class DobleDb {
  tablas: Record<string, Fila[]> = {};
  rpcs: Record<string, (args: Record<string, unknown>) => unknown> = {};
  llamadas: Array<{ tabla: string; op: string; datos?: unknown }> = [];

  tabla(nombre: string): Fila[] {
    return (this.tablas[nombre] ??= []);
  }

  from(tabla: string) {
    return new Consulta(this, tabla);
  }

  async rpc(fn: string, args: Record<string, unknown>) {
    const f = this.rpcs[fn];
    if (!f) return { data: null, error: { message: `rpc ${fn} no simulada` } };
    try {
      return { data: await f(args), error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  }
}

let secuencia = 0;
export const uuid = () => `00000000-0000-4000-8000-${String(++secuencia).padStart(12, "0")}`;

class Consulta implements PromiseLike<{ data: unknown; error: unknown; count?: number }> {
  private filtros: Filtro[] = [];
  private op: "select" | "insert" | "update" | "upsert" = "select";
  private datos: Fila | Fila[] | null = null;
  private uno: "single" | "maybe" | null = null;
  private orden: Array<[string, boolean]> = [];
  private tope: number | null = null;
  private cabeza = false;
  private columnas = "*";

  constructor(private db: DobleDb, private nombre: string) {}

  select(columnas = "*", op?: { count?: string; head?: boolean }) {
    this.columnas = columnas;
    if (op?.head) this.cabeza = true;
    return this;
  }
  insert(d: Fila | Fila[]) { this.op = "insert"; this.datos = d; return this; }
  update(d: Fila) { this.op = "update"; this.datos = d; return this; }
  upsert(d: Fila | Fila[], _op?: unknown) { this.op = "upsert"; this.datos = d; return this; }
  eq(c: string, v: unknown) { this.filtros.push((f) => f[c] === v); return this; }
  neq(c: string, v: unknown) { this.filtros.push((f) => f[c] !== v); return this; }
  gte(c: string, v: unknown) { this.filtros.push((f) => String(f[c]) >= String(v)); return this; }
  lte(c: string, v: unknown) { this.filtros.push((f) => String(f[c]) <= String(v)); return this; }
  lt(c: string, v: unknown) { this.filtros.push((f) => (f[c] as number) < (v as number)); return this; }
  in(c: string, vs: unknown[]) { this.filtros.push((f) => vs.includes(f[c])); return this; }
  order(c: string, op?: { ascending?: boolean }) { this.orden.push([c, op?.ascending !== false]); return this; }
  limit(n: number) { this.tope = n; return this; }
  single() { this.uno = "single"; return this; }
  maybeSingle() { this.uno = "maybe"; return this; }

  private ejecutar(): { data: unknown; error: unknown; count?: number } {
    const t = this.db.tabla(this.nombre);
    const coinciden = () => t.filter((f) => this.filtros.every((x) => x(f)));
    let filas: Fila[];
    this.db.llamadas.push({ tabla: this.nombre, op: this.op, datos: this.datos });
    if (this.op === "insert" || this.op === "upsert") {
      const defecto = this.nombre === "visitas_propuestas" ? { estado: "pendiente", aplicada: false, sin_aplicar: false } : {};
      const nuevas = (Array.isArray(this.datos) ? this.datos : [this.datos!]).map((d) => ({ id: uuid(), ...defecto, ...d }));
      if (this.op === "upsert" && this.nombre === "visitas_optimizaciones") {
        for (const n of nuevas) {
          const i = t.findIndex((f) => f.fecha === n.fecha && f.franja_inicio === n.franja_inicio);
          if (i >= 0) { n.id = t[i].id; t[i] = { ...t[i], ...n }; } else t.push(n);
        }
      } else t.push(...nuevas);
      filas = nuevas;
    } else if (this.op === "update") {
      filas = coinciden();
      for (const f of filas) Object.assign(f, this.datos);
    } else {
      filas = coinciden();
    }
    for (const [c, asc] of [...this.orden].reverse()) filas = [...filas].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : String(a[c]) > String(b[c]) ? 1 : 0) * (asc ? 1 : -1));
    if (this.tope !== null) filas = filas.slice(0, this.tope);
    // Relación visitas_propuestas → visitas_tecnicas (select con «visitas_tecnicas(...)»).
    if (this.columnas.includes("visitas_tecnicas(")) {
      filas = filas.map((f) => ({ ...f, visitas_tecnicas: this.db.tabla("visitas_tecnicas").find((v) => v.id === f.visita_id) ?? null }));
    }
    if (this.cabeza) return { data: null, error: null, count: filas.length };
    if (this.uno === "single") return filas.length === 1 ? { data: filas[0], error: null } : { data: null, error: { message: `single: ${filas.length} filas` } };
    if (this.uno === "maybe") return { data: filas[0] ?? null, error: null };
    return { data: filas, error: null };
  }

  then<A, B>(ok?: ((v: { data: unknown; error: unknown; count?: number }) => A | PromiseLike<A>) | null, ko?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(() => this.ejecutar()).then(ok, ko);
  }
}
