/**
 * Solo per i test: il server Realtime di Supabase in miniatura, davanti al client VERO (`@supabase/supabase-js`). Un
 * finto client direbbe sempre di sì; qui valgono le regole che contano: chi non ha il token di una persona è anonimo
 * (fuori dai canali privati e senza cambiamenti dalle tabelle), un token scaduto fa chiudere il canale dal server, una
 * caduta di rete fa rientrare i canali con ciò che il client si ricorda.
 */
interface Change {
  id: number;
  event: string;
  table: string;
  filter?: string;
}
interface Member {
  topic: string;
  joinRef: string;
  token: string;
  changes: Change[];
  /** Le tabelle si ascoltano davvero solo da questo momento in poi. */
  from: number;
  socket: Wire;
}
export interface Join {
  topic: string;
  token: string;
  private: boolean;
}

interface Wire {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onclose: ((e: { code: number; wasClean: boolean }) => void) | null;
}

const COLUMNS = [
  { name: 'id', type: 'uuid' },
  { name: 'workspace_id', type: 'uuid' },
  { name: 'run_id', type: 'uuid' },
  { name: 'seq', type: 'int4' },
  { name: 'kind', type: 'text' },
  { name: 'message', type: 'text' },
  { name: 'data', type: 'jsonb' },
  { name: 'created_at', type: 'timestamptz' },
];

export class RealtimeServer {
  /** Token accettati adesso: gli altri (la chiave pubblica compresa) valgono come anonimo. */
  readonly valid = new Set<string>();
  /** Ogni richiesta di ingresso arrivata, nell'ordine. */
  readonly joins: Join[] = [];
  /** I token mandati ai canali già aperti. */
  readonly refreshed: string[] = [];
  /** Argomenti a cui il server risponde di no, per provare i nuovi tentativi. */
  readonly refuse = new Set<string>();
  /** Con la rete giù nessuna socket si apre. */
  offline = false;
  /** Quanto ci mette il database ad ascoltare le tabelle dopo l'ingresso nel canale (nel vero, anche un secondo). */
  slow = 0;
  private members: Member[] = [];
  private sockets: Wire[] = [];

  /** Da mettere al posto di `WebSocket`. */
  readonly WebSocket: new (
    url: string,
  ) => Wire;

  constructor() {
    const server = this;
    this.WebSocket = class implements Wire {
      readyState = 0;
      binaryType = '';
      bufferedAmount = 0;
      onopen: Wire['onopen'] = null;
      onmessage: Wire['onmessage'] = null;
      onclose: Wire['onclose'] = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor() {
        setTimeout(() => {
          if (this.readyState !== 0) return;
          if (server.offline) {
            this.readyState = 3;
            this.onclose?.({ code: 1006, wasClean: false });
            return;
          }
          this.readyState = 1;
          server.sockets.push(this);
          this.onopen?.();
        }, 1);
      }
      send(raw: string): void {
        if (this.readyState === 1) server.receive(this, raw);
      }
      close(code = 1000): void {
        if (this.readyState === 3) return;
        this.readyState = 3;
        server.forget(this);
        this.onclose?.({ code, wasClean: code === 1000 });
      }
    };
  }

  /** Gli argomenti agganciati adesso, senza il prefisso di Supabase. */
  topics(): string[] {
    return this.members.map((m) => m.topic.replace(/^realtime:/, ''));
  }

  private forget(socket: Wire): void {
    this.members = this.members.filter((m) => m.socket !== socket);
    this.sockets = this.sockets.filter((s) => s !== socket);
  }

  private tell(socket: Wire, message: unknown[]): void {
    const data = JSON.stringify(message);
    setTimeout(() => {
      if (socket.readyState === 1) socket.onmessage?.({ data });
    }, 1);
  }

  private receive(socket: Wire, raw: string): void {
    const [joinRef, ref, topic, event, payload] = JSON.parse(raw) as [string, string, string, string, never];
    const reply = (status: string, response: unknown) =>
      this.tell(socket, [joinRef, ref, topic, 'phx_reply', { status, response }]);
    if (event === 'heartbeat') reply('ok', {});
    else if (event === 'phx_join') this.join(socket, joinRef, topic, payload, reply);
    else if (event === 'phx_leave') {
      this.members = this.members.filter((m) => !(m.socket === socket && m.topic === topic));
      reply('ok', {});
      this.tell(socket, [joinRef, null, topic, 'phx_close', {}]);
    } else if (event === 'access_token') {
      const { access_token: token } = payload as { access_token: string };
      this.refreshed.push(token);
      const m = this.members.find((x) => x.socket === socket && x.topic === topic);
      if (m) m.token = token;
    }
  }

  private join(
    socket: Wire,
    joinRef: string,
    topic: string,
    payload: {
      access_token?: string;
      config: {
        private: boolean;
        postgres_changes: Omit<Change, 'id'>[];
        postgres_changes_options?: { wait?: boolean };
      };
    },
    reply: (status: string, response: unknown) => void,
  ): void {
    const token = payload.access_token ?? '';
    const name = topic.replace(/^realtime:/, '');
    this.joins.push({ topic: name, token, private: payload.config.private });
    if (this.refuse.has(name) || (payload.config.private && !this.valid.has(token))) {
      reply('error', { reason: `Unauthorized: You do not have permissions to read from ${name}` });
      return;
    }
    const changes = payload.config.postgres_changes.map((c, i) => ({ ...c, id: i + 1 }));
    // stesso argomento sulla stessa socket: il server chiude quello di prima
    this.members = this.members.filter((m) => !(m.socket === socket && m.topic === topic));
    this.members.push({ topic, joinRef, token, changes, from: Date.now() + this.slow, socket });
    const answer = () => reply('ok', { postgres_changes: changes });
    if (changes.length && payload.config.postgres_changes_options?.wait) setTimeout(answer, this.slow);
    else answer();
  }

  /** Una riga nuova: arriva a chi ha un token valido e un filtro che la prende. */
  insert(table: string, record: Record<string, unknown>): void {
    for (const m of this.members) {
      if (!this.valid.has(m.token) || Date.now() < m.from) continue;
      const ids = m.changes
        .filter((c) => c.table === table && c.event === 'INSERT')
        .filter((c) => {
          const [column, value] = (c.filter ?? '').split('=eq.') as [string, string | undefined];
          return !value || record[column] === value;
        })
        .map((c) => c.id);
      if (!ids.length) continue;
      const data = {
        schema: 'public',
        table,
        type: 'INSERT',
        commit_timestamp: '2026-12-22T09:00:00.000Z',
        columns: COLUMNS,
        record,
        errors: null,
      };
      this.tell(m.socket, [null, null, m.topic, 'postgres_changes', { ids, data }]);
    }
  }

  /** Un messaggio sul canale privato, a chi ci è dentro. */
  broadcast(name: string, event: string, payload: unknown): void {
    for (const m of this.members)
      if (m.topic === `realtime:${name}`)
        this.tell(m.socket, [null, null, m.topic, 'broadcast', { type: 'broadcast', event, payload }]);
  }

  /** Cade la rete: le socket si chiudono male, il client deve tornare da solo. */
  drop(): void {
    const all = [...this.sockets];
    for (const s of all) {
      s.readyState = 3;
      this.forget(s);
      s.onclose?.({ code: 1006, wasClean: false });
    }
  }

  /** Il server chiude un canale di sua iniziativa (token scaduto, troppi messaggi). */
  kick(name: string): void {
    const gone = this.members.filter((m) => m.topic === `realtime:${name}`);
    this.members = this.members.filter((m) => !gone.includes(m));
    for (const m of gone) this.tell(m.socket, [m.joinRef, null, m.topic, 'phx_close', {}]);
  }

  /** Scade un token: chi lo sta usando viene chiuso, come fa Supabase. */
  expire(token: string): void {
    this.valid.delete(token);
    const names = this.members.filter((m) => m.token === token).map((m) => m.topic.replace(/^realtime:/, ''));
    for (const n of names) this.kick(n);
  }
}
