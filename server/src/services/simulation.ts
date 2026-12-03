// La velocidad del simulador del GPS, que un administrador puede subir desde «En vivo».
//
// Vive en la memoria del proceso de la API, no en la base: si la app se reinicia, el
// simulador vuelve a su propia velocidad (la de `--speed`; 1× en producción). Una
// aceleración dura una hora y se apaga sola; pedirla de nuevo la extiende otra hora.

export const BOOST_DURATION_MS = 60 * 60 * 1000;
// 1 es «normal»: quita la aceleración y el simulador sigue a su propia velocidad.
export const SPEEDS = [1, 10, 30, 60] as const;

export type Boost = { readonly speed: number; readonly until: Date; readonly setBy: string };

/** Uno por app: lo crea createApp, o lo recibe en sus opciones (los tests). */
export class SimulationControl {
  #boost: Boost | null = null;

  /** La aceleración vigente. Una que venció se borra aquí, al consultarla. */
  current(now: Date): Boost | null {
    if (this.#boost !== null && this.#boost.until.getTime() <= now.getTime()) this.#boost = null;
    return this.#boost;
  }

  /** Pone una aceleración nueva, que reemplaza a la anterior. Con 1, la quita. */
  set(speed: number, setBy: string, now: Date): Boost | null {
    if (!(SPEEDS as readonly number[]).includes(speed)) throw new RangeError(`Velocidad no permitida: ${speed}`);
    this.#boost = speed === 1 ? null : { speed, until: new Date(now.getTime() + BOOST_DURATION_MS), setBy };
    return this.#boost;
  }
}

/** Lo que ven la pantalla y el stream: sin aceleración, todo es null. */
export function simulationView(boost: Boost | null) {
  if (boost === null) return { speed: null, until: null, set_by: null };
  return { speed: boost.speed, until: boost.until.toISOString(), set_by: boost.setBy };
}
