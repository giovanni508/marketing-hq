import { HqEvent, type HqEventOf, type HqEventType } from '../contracts/events.ts';
import type { EventBus, Unsubscribe } from '../contracts/ports.ts';

/** Ponte opzionale verso Supabase Realtime (o altro trasporto): il bus locale non lo richiede. */
export interface RealtimeBridge {
  /** Invia un evento locale verso gli altri computer. */
  send(event: HqEvent): Promise<void>;
  /** Registra la funzione che riceve gli eventi remoti. Restituisce la funzione per scollegarsi. */
  onReceive(handler: (event: HqEvent) => void | Promise<void>): Unsubscribe;
}

export interface InMemoryEventBusOptions {
  /** Valida ogni evento pubblicato con lo schema Zod (default: true). */
  validate?: boolean;
  /** Chiamato quando un sottoscrittore solleva un errore (non blocca gli altri). */
  onHandlerError?: (error: unknown, event: HqEvent) => void;
  bridge?: RealtimeBridge;
}

/**
 * Event bus tipizzato in-process. I sottoscrittori sono isolati: un errore di uno non ferma gli altri.
 * Gli eventi con lo stesso `id` non vengono consegnati due volte (idempotenza, utile con il ponte Realtime).
 */
export class InMemoryEventBus implements EventBus {
  private readonly byType = new Map<HqEventType, Set<(e: HqEvent) => void | Promise<void>>>();
  private readonly all = new Set<(e: HqEvent) => void | Promise<void>>();
  private readonly seen = new Set<string>();
  private readonly seenOrder: string[] = [];
  private readonly options: InMemoryEventBusOptions;
  private unbridge: Unsubscribe | null = null;

  constructor(options: InMemoryEventBusOptions = {}) {
    this.options = options;
    if (options.bridge) {
      this.unbridge = options.bridge.onReceive((e) => this.deliver(e));
    }
  }

  async publish(event: HqEvent): Promise<void> {
    const parsed = this.options.validate === false ? event : HqEvent.parse(event);
    await this.deliver(parsed);
    if (this.options.bridge) {
      try {
        await this.options.bridge.send(parsed);
      } catch (e) {
        this.options.onHandlerError?.(e, parsed);
      }
    }
  }

  subscribe<T extends HqEventType>(
    type: T,
    handler: (event: HqEventOf<T>) => void | Promise<void>,
  ): Unsubscribe {
    let set = this.byType.get(type);
    if (!set) {
      set = new Set();
      this.byType.set(type, set);
    }
    const h = handler as (e: HqEvent) => void | Promise<void>;
    set.add(h);
    return () => {
      set.delete(h);
    };
  }

  subscribeAll(handler: (event: HqEvent) => void | Promise<void>): Unsubscribe {
    this.all.add(handler);
    return () => {
      this.all.delete(handler);
    };
  }

  /** Scollega il ponte Realtime (a fine vita dell'app). */
  close(): void {
    this.unbridge?.();
    this.unbridge = null;
    this.byType.clear();
    this.all.clear();
  }

  private remember(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 5000) {
      const old = this.seenOrder.shift();
      if (old) this.seen.delete(old);
    }
    return true;
  }

  private async deliver(event: HqEvent): Promise<void> {
    if (!this.remember(event.id)) return;
    const handlers = [...(this.byType.get(event.type) ?? []), ...this.all];
    for (const h of handlers) {
      try {
        await h(event);
      } catch (e) {
        this.options.onHandlerError?.(e, event);
      }
    }
  }
}

/** UUID v4 casuale (eventi, run di prova). */
export function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** Costruisce un evento con id e data già valorizzati. */
export function makeEvent<T extends HqEventType>(
  type: T,
  workspaceId: string,
  actor: HqEvent['actor'],
  payload: HqEventOf<T>['payload'],
  now: Date = new Date(),
): HqEventOf<T> {
  return {
    id: newId(),
    type,
    workspaceId,
    occurredAt: now.toISOString(),
    actor,
    payload,
  } as HqEventOf<T>;
}
