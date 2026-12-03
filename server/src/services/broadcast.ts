// Reparte a los navegadores abiertos en «En vivo» lo que pasa con los viajes, en el
// mismo proceso. Cada pestaña es un suscriptor con su cola.
//
// Funciona porque la API corre en un solo proceso. Con varios procesos haría falta
// algo en medio (Redis, por ejemplo).

// Una pestaña que no lee (dormida, con mala conexión) no acumula sin límite: se le
// saltan los mensajes nuevos y se pone al día con el próximo que quepa.
export const QUEUE_SIZE = 200;

/**
 * Un mensaje en el formato de Server-Sent Events. JSON.stringify escribe las fechas
 * en ISO con Z, como la API REST, y no escapa las tildes.
 */
export function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data, refuseNonJson)}\n\n`;
}

// JSON.stringify calla las funciones y los símbolos: aquí, como en Python, un valor
// que no es JSON es un error, no un campo que desaparece.
function refuseNonJson(_key: string, value: unknown): unknown {
  const type = typeof value;
  if (type === "function" || type === "symbol" || type === "bigint") {
    throw new TypeError(`No se puede convertir ${type} a JSON`);
  }
  return value;
}

/** Una pestaña suscrita: su cola de mensajes y la forma de despertar a quien espera. */
export class Subscription {
  readonly #queue: string[] = [];
  readonly #release: (subscription: Subscription) => void;
  #wake: (() => void) | null = null;
  #closed = false;

  constructor(release: (subscription: Subscription) => void) {
    this.#release = release;
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Lo usa el Broadcaster. Con la cola llena, el mensaje nuevo se descarta. */
  push(message: string): void {
    if (this.#closed || this.#queue.length >= QUEUE_SIZE) return;
    this.#queue.push(message);
    this.#wakeUp();
  }

  /**
   * El próximo mensaje. Si no hay, espera hasta `timeoutMs`; devuelve null si se
   * cumple el plazo sin mensajes (la hora del latido) o si la suscripción se cerró.
   */
  async next(timeoutMs: number): Promise<string | null> {
    if (this.#queue.length === 0 && !this.#closed) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
        timer = setTimeout(resolve, timeoutMs);
      });
      clearTimeout(timer);
      this.#wake = null;
    }
    return this.#queue.shift() ?? null;
  }

  /** Se va del Broadcaster enseguida y despierta a quien esperaba. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#queue.length = 0;
    this.#release(this);
    this.#wakeUp();
  }

  #wakeUp(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }
}

/** Uno por app: lo crea createApp, o lo recibe en sus opciones (los tests). */
export class Broadcaster {
  readonly #subscriptions = new Set<Subscription>();

  get subscribers(): number {
    return this.#subscriptions.size;
  }

  subscribe(): Subscription {
    const subscription = new Subscription((s) => this.#subscriptions.delete(s));
    this.#subscriptions.add(subscription);
    return subscription;
  }

  /**
   * Arma el mensaje una vez y lo pone en la cola de cada suscriptor, sin bloquear a
   * ninguno. Sin suscriptores no hace nada. Se llama después de la transacción.
   */
  publish(event: string, data: unknown): void {
    if (this.#subscriptions.size === 0) return;
    const message = sse(event, data);
    for (const subscription of this.#subscriptions) subscription.push(message);
  }
}
