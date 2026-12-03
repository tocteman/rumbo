// Azar con semilla para el seed, la carga de los viajes y el simulador: con la misma
// semilla, la misma secuencia. Math.random() no acepta semilla.

/** mulberry32: 32 bits de estado, rápido y suficiente para datos demo. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // [0, 1)
  };
}

// Los mismos nombres que el módulo random de Python, para que el port se lea igual.
export type Rng = {
  random(): number; // [0, 1)
  uniform(a: number, b: number): number; // a + (b - a) * random()
  randint(a: number, b: number): number; // entero en [a, b], ambos incluidos
  randrange(a: number, b: number): number; // entero en [a, b)
  choice<T>(items: readonly T[]): T;
  choices<T>(items: readonly T[], weights: readonly number[]): T; // uno, con pesos
  sample<T>(items: readonly T[], k: number): T[]; // k distintos, sin repetir
};

export function createRng(seed: number): Rng {
  const random = mulberry32(seed);

  function randrange(a: number, b: number): number {
    if (b <= a) throw new RangeError(`Rango vacío: [${a}, ${b})`);
    return a + Math.floor(random() * (b - a));
  }

  return {
    random,
    uniform: (a, b) => a + (b - a) * random(),
    randint: (a, b) => randrange(a, b + 1),
    randrange,
    choice(items) {
      if (items.length === 0) throw new RangeError("No se puede elegir de una lista vacía");
      return items[randrange(0, items.length)] as (typeof items)[number];
    },
    choices(items, weights) {
      if (items.length === 0 || items.length !== weights.length) {
        throw new RangeError("choices necesita un peso por elemento");
      }
      const total = weights.reduce((sum, w) => sum + w, 0);
      if (!(total > 0)) throw new RangeError("La suma de los pesos tiene que ser mayor que cero");
      const target = random() * total;
      let cumulative = 0;
      for (let i = 0; i < items.length; i++) {
        cumulative += weights[i] as number;
        if (cumulative > target) return items[i] as (typeof items)[number];
      }
      // Por el redondeo, el último acumulado puede quedar justo en el total.
      const last = weights.findLastIndex((w) => w > 0);
      return items[last] as (typeof items)[number];
    },
    sample(items, k) {
      if (k < 0 || k > items.length) throw new RangeError("La muestra es más grande que la lista");
      const pool = [...items];
      for (let i = 0; i < k; i++) {
        const j = randrange(i, pool.length);
        [pool[i], pool[j]] = [pool[j] as (typeof items)[number], pool[i] as (typeof items)[number]];
      }
      return pool.slice(0, k);
    },
  };
}
