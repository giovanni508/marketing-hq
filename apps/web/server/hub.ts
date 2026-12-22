import type { RunEvent, RunLive } from '@hq/core';
import type { Topic } from '../src/data/source.ts';

/** Messaggio che il server manda al browser (SSE). */
export type HubMessage =
  | {
      kind: 'topics';
      workspaceId: string;
      topics: Topic[] /** Solo per le sessioni di questa persona. */;
      userId?: string;
    }
  | { kind: 'run_event'; workspaceId: string; event: RunEvent }
  | { kind: 'run_live'; workspaceId: string; live: RunLive };

export type HubListener = (message: HubMessage) => void;

/** Punto di raccolta dei cambiamenti: bus degli eventi, scritture e worker lo alimentano, ogni connessione SSE lo ascolta. */
export class Hub {
  private readonly listeners = new Set<HubListener>();

  subscribe(listener: HubListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private readonly pending = new Map<string, Set<Topic>>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Avvisa che alcuni argomenti sono cambiati (`'*'` = qualsiasi workspace). Più avvisi ravvicinati si fondono. */
  topics(workspaceId: string, ...topics: Topic[]): void {
    const set = this.pending.get(workspaceId) ?? new Set<Topic>();
    for (const t of topics) set.add(t);
    this.pending.set(workspaceId, set);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const batch = [...this.pending];
      this.pending.clear();
      for (const [ws, ts] of batch) this.send({ kind: 'topics', workspaceId: ws, topics: [...ts] });
    }, 40);
  }

  /** Come `topics`, ma l'avviso arriva solo alle sessioni della persona indicata (es. i suoi contatori dei non letti). */
  topicsFor(userId: string, workspaceId: string, ...topics: Topic[]): void {
    this.send({ kind: 'topics', workspaceId, topics, userId });
  }

  runEvent(workspaceId: string, event: RunEvent): void {
    this.send({ kind: 'run_event', workspaceId, event });
  }

  /** Testo dal vivo di una run (Officina): passa e non si salva. */
  runLive(workspaceId: string, live: RunLive): void {
    this.send({ kind: 'run_live', workspaceId, live });
  }

  get size(): number {
    return this.listeners.size;
  }

  private send(message: HubMessage): void {
    for (const l of this.listeners) {
      try {
        l(message);
      } catch {
        /* una connessione chiusa male non ferma le altre */
      }
    }
  }
}
