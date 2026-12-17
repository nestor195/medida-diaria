/* Backend simulado para las pruebas.

   Imita lo justo del cliente del backend (from / select / eq / gte / lte /
   order / limit / insert / update) como para probar las herramientas sin red y
   sin tocar la cuenta de nadie. Cada consulta queda registrada, así las pruebas
   pueden comprobar qué se pidió. */

const TIPOS_POR_DEFECTO = [
  { id: 'presion', nombre: 'Presión arterial', unidad: 'mmHg', requiere_dos_valores: true, permite_pulso: true, orden: 1, activo: true },
  { id: 'glucosa', nombre: 'Glucosa', unidad: 'mg/dL', requiere_dos_valores: false, permite_pulso: false, orden: 2, activo: true },
  { id: 'peso', nombre: 'Peso', unidad: 'kg', requiere_dos_valores: false, permite_pulso: false, orden: 3, activo: true },
];

function iguales(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a) === String(b);
}

function comparar(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

class Consulta {
  constructor(backend, tabla) {
    this.backend = backend;
    this.tabla = tabla;
    this.filtros = [];
    this.orden = null;
    this.limite = null;
    this.accion = 'select';
    this.fila = null;
    this.pideColumnas = false;
  }

  select(columnas) {
    if (this.accion === 'insert') this.pideColumnas = true;
    this.columnas = columnas;
    return this;
  }

  eq(columna, valor) {
    this.filtros.push({ tipo: 'eq', columna, valor });
    return this;
  }

  gte(columna, valor) {
    this.filtros.push({ tipo: 'gte', columna, valor });
    return this;
  }

  lte(columna, valor) {
    this.filtros.push({ tipo: 'lte', columna, valor });
    return this;
  }

  order(columna, opciones = {}) {
    this.orden = { columna, ascending: opciones.ascending !== false };
    return this;
  }

  limit(cantidad) {
    this.limite = cantidad;
    return this;
  }

  insert(fila) {
    this.accion = 'insert';
    this.fila = fila;
    return this;
  }

  update(fila) {
    this.accion = 'update';
    this.fila = fila;
    return this;
  }

  ejecutar() {
    const registro = this.backend.registro;
    registro.consultas.push({
      tabla: this.tabla,
      accion: this.accion,
      filtros: this.filtros,
      orden: this.orden,
      limite: this.limite,
    });

    const filas = this.backend.tablas[this.tabla];
    if (!filas) return { data: null, error: { message: `no existe la tabla ${this.tabla}`, code: '42P01' } };

    if (this.accion === 'update') {
      const alcanzadas = filas.filter((fila) =>
        this.filtros.every((filtro) => {
          if (filtro.tipo === 'eq') return iguales(fila[filtro.columna], filtro.valor);
          if (filtro.tipo === 'gte') return comparar(fila[filtro.columna], filtro.valor) >= 0;
          if (filtro.tipo === 'lte') return comparar(fila[filtro.columna], filtro.valor) <= 0;
          return true;
        })
      );
      for (const fila of alcanzadas) Object.assign(fila, this.fila);
      registro.actualizaciones.push({ tabla: this.tabla, fila: this.fila, alcanzadas: alcanzadas.length });
      return { data: this.pideColumnas ? alcanzadas.map((fila) => ({ ...fila })) : null, error: null };
    }

    if (this.accion === 'insert') {
      const nueva = {
        id: this.backend.siguienteId++,
        created_at: '2026-12-13T22:00:00.000Z',
        ...this.fila,
      };
      filas.push(nueva);
      registro.inserciones.push({ tabla: this.tabla, fila: nueva });
      return { data: this.pideColumnas ? [{ id: nueva.id }] : null, error: null };
    }

    let resultado = filas.filter((fila) =>
      this.filtros.every((filtro) => {
        if (filtro.tipo === 'eq') return iguales(fila[filtro.columna], filtro.valor);
        if (filtro.tipo === 'gte') return comparar(fila[filtro.columna], filtro.valor) >= 0;
        if (filtro.tipo === 'lte') return comparar(fila[filtro.columna], filtro.valor) <= 0;
        return true;
      })
    );

    if (this.orden) {
      const { columna, ascending } = this.orden;
      resultado = [...resultado].sort((a, b) => comparar(a[columna], b[columna]) * (ascending ? 1 : -1));
    }
    if (this.limite) resultado = resultado.slice(0, this.limite);

    return { data: resultado, error: null };
  }

  then(resolver, rechazar) {
    try {
      resolver(this.ejecutar());
    } catch (error) {
      rechazar(error);
    }
  }
}

export function crearBackendFalso(datos = {}) {
  const backend = {
    tablas: {
      tipos_medicion: datos.tipos_medicion ? [...datos.tipos_medicion] : [...TIPOS_POR_DEFECTO],
      mediciones: datos.mediciones ? [...datos.mediciones] : [],
      push_subscriptions: datos.push_subscriptions ? [...datos.push_subscriptions] : [],
      recordatorios: datos.recordatorios ? [...datos.recordatorios] : [],
    },
    registro: { consultas: [], inserciones: [], actualizaciones: [] },
    siguienteId: datos.siguienteId ?? 500,
    from(tabla) {
      return new Consulta(backend, tabla);
    },
  };
  return backend;
}

/* Backend que siempre contesta lo mismo: sirve para probar la sesión vencida. */
export function crearBackendConError(error) {
  return {
    from() {
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        gte: () => consulta,
        lte: () => consulta,
        order: () => consulta,
        limit: () => consulta,
        insert: () => consulta,
        update: () => consulta,
        then: (resolver) => resolver({ data: null, error }),
      };
      return consulta;
    },
  };
}
