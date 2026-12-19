import { busyError, isInputError, timeoutError, unavailableError } from "./errors.js";

export interface RuntimePoolOptions<R extends { close(): Promise<void> }, C = undefined> {
  readonly create: (context: C) => Promise<R>;
  readonly max: number;
  readonly queueTimeoutMs: number;
  readonly operationTimeoutMs: number;
  readonly onCreate?: () => void;
  readonly onDiscard?: () => void;
}

interface RuntimeEntry<R, C> {
  readonly runtime: R;
  readonly context: C;
}

// Temporary deviation from architecture 7.1: runtimes are reused across requests and users until
// Stage G brings per-task isolation. Every operation still passes its full unit, so a runtime keeps
// no request state of its own.
export class RuntimePool<R extends { close(): Promise<void> }, C = undefined> {
  readonly #idle: RuntimeEntry<R, C>[] = [];
  readonly #live = new Set<RuntimeEntry<R, C>>();
  readonly #waiters = new Set<() => void>();
  #creating = 0;
  #closed = false;

  constructor(private readonly options: RuntimePoolOptions<R, C>) {}

  get stats() {
    return { idle: this.#idle.length, busy: this.#live.size - this.#idle.length };
  }

  /** Lease one runtime for one operation. An input error returns it; any other failure closes it. */
  async run<T>(
    operation: (runtime: R, signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    context: C = undefined as C,
  ): Promise<{ value: T; cold: boolean }> {
    const { entry, cold } = await this.#lease(signal, context);
    const runtime = entry.runtime;
    if (signal?.aborted) {
      this.#release(entry);
      throw signal.reason;
    }
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason ?? timeoutError());
    const timer = setTimeout(
      () => controller.abort(timeoutError()),
      this.options.operationTimeoutMs,
    );
    signal?.addEventListener("abort", abort, { once: true });
    const aborted = new Promise<never>((_resolve, reject) =>
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), {
        once: true,
      }),
    );
    try {
      const value = await Promise.race([operation(runtime, controller.signal), aborted]);
      this.#release(entry);
      return { value, cold };
    } catch (error) {
      if (!controller.signal.aborted && isInputError(error)) this.#release(entry);
      else {
        this.options.onDiscard?.();
        await this.#forget(entry);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const wake of [...this.#waiters]) wake();
    await Promise.all([...this.#live].map((entry) => this.#forget(entry)));
  }

  async #lease(
    signal: AbortSignal | undefined,
    context: C,
  ): Promise<{ entry: RuntimeEntry<R, C>; cold: boolean }> {
    const deadline = Date.now() + this.options.queueTimeoutMs;
    for (;;) {
      if (this.#closed) throw unavailableError();
      signal?.throwIfAborted();
      const idle = this.#takeIdle(context);
      if (idle) return { entry: idle, cold: false };
      if (this.#live.size + this.#creating < this.options.max)
        return { entry: await this.#create(context), cold: true };
      const stale = this.#idle.pop();
      if (stale) {
        void this.#forget(stale);
        continue;
      }
      await this.#wait(deadline - Date.now(), signal);
    }
  }

  #takeIdle(context: C): RuntimeEntry<R, C> | undefined {
    for (let index = this.#idle.length - 1; index >= 0; index -= 1) {
      if (this.#idle[index]?.context === context)
        return this.#idle.splice(index, 1)[0];
    }
    return undefined;
  }

  async #create(context: C): Promise<RuntimeEntry<R, C>> {
    this.#creating++;
    const creation = this.options.create(context);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const runtime = await Promise.race([
        creation,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(timeoutError()), this.options.operationTimeoutMs);
        }),
      ]);
      if (this.#closed) {
        void runtime.close().catch(() => {});
        throw unavailableError();
      }
      const entry: RuntimeEntry<R, C> = { runtime, context };
      this.#live.add(entry);
      this.options.onCreate?.();
      return entry;
    } catch (error) {
      void creation.then(
        (late) => late.close(),
        () => {},
      );
      throw error;
    } finally {
      clearTimeout(timer);
      this.#creating--;
      this.#wakeOne();
    }
  }

  #wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
    if (ms <= 0) throw busyError();
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.#waiters.delete(wake);
      };
      const wake = () => {
        done();
        resolve();
      };
      const onAbort = () => {
        done();
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        done();
        reject(busyError());
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#waiters.add(wake);
    });
  }

  #wakeOne() {
    const [wake] = this.#waiters;
    wake?.();
  }

  #release(entry: RuntimeEntry<R, C>) {
    if (!this.#live.has(entry)) return;
    this.#idle.push(entry);
    this.#wakeOne();
  }

  async #forget(entry: RuntimeEntry<R, C>) {
    if (!this.#live.delete(entry)) return;
    const index = this.#idle.indexOf(entry);
    if (index >= 0) this.#idle.splice(index, 1);
    this.#wakeOne();
    await entry.runtime.close().catch(() => {});
  }
}
