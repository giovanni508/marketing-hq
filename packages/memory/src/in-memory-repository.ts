import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { MemoryEntry, MemoryLink, MemorySearchQuery } from '@hq/core';
import { MemoryError } from './errors.ts';
import { SCOPE_PRIORITY } from './rows.ts';
import type { ExpirableMemoryRepository } from './types.ts';

/** Minuscolo, senza accenti. */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

/** Stemmer molto semplice per l'italiano (basta alla simulazione: la ricerca vera è il full-text di Postgres). */
export function stemIt(word: string): string {
  let w = fold(word);
  for (const suffix of ['mente', 'zione', 'zioni', 'ando', 'endo', 'are', 'ere', 'ire']) {
    if (w.length > suffix.length + 3 && w.endsWith(suffix)) return w.slice(0, -suffix.length);
  }
  while (w.length > 3 && /[aeiou]$/.test(w)) w = w.slice(0, -1);
  return w;
}

function tokens(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1)
    .map(stemIt);
}

/** Interpreta la query come `websearch_to_tsquery`: termini in AND, `or`, `-escluso` e "frasi tra virgolette" (come AND). */
function parseQuery(text: string): { groups: string[][]; excluded: string[] } {
  const excluded: string[] = [];
  const groups: string[][] = [[]];
  for (const raw of fold(text).match(/-?"[^"]+"|-?\S+/g) ?? []) {
    if (raw === 'or') {
      groups.push([]);
      continue;
    }
    if (raw.startsWith('-')) {
      excluded.push(...tokens(raw.slice(1)));
      continue;
    }
    groups[groups.length - 1]?.push(...tokens(raw));
  }
  return { groups: groups.filter((g) => g.length > 0), excluded };
}

export interface InMemoryMemoryRepositoryOptions {
  /** Se indicato, lo stato viene salvato in questo file JSON (memoria simulata che sopravvive ai riavvii). */
  filePath?: string;
  now?: () => Date;
}

interface Snapshot {
  entries: MemoryEntry[];
  links: MemoryLink[];
}

/** `MemoryRepository` in memoria (con salvataggio facoltativo su file): per i test e per `HQ_MODE=simulated`. */
export class InMemoryMemoryRepository implements ExpirableMemoryRepository {
  private entries = new Map<string, MemoryEntry>();
  private links: MemoryLink[] = [];
  private readonly filePath: string | undefined;
  private readonly now: () => Date;

  constructor(options: InMemoryMemoryRepositoryOptions = {}) {
    this.filePath = options.filePath;
    this.now = options.now ?? (() => new Date());
    if (this.filePath && existsSync(this.filePath)) {
      const snap = JSON.parse(readFileSync(this.filePath, 'utf8')) as Snapshot;
      for (const e of snap.entries) this.entries.set(e.id, e);
      this.links = snap.links;
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ entries: [...this.entries.values()], links: this.links } satisfies Snapshot, null, 2),
    );
    renameSync(tmp, this.filePath);
  }

  async search(query: MemorySearchQuery): Promise<Array<MemoryEntry & { rank: number }>> {
    const { groups, excluded } = parseQuery(query.text);
    const now = this.now().getTime();
    const out: Array<MemoryEntry & { rank: number }> = [];
    for (const e of this.entries.values()) {
      if (e.workspaceId !== query.workspaceId) continue;
      if (query.scopes && !query.scopes.includes(e.scope)) continue;
      if (query.clientId && e.scope === 'client' && e.clientId !== query.clientId) continue;
      if (query.sectorId && e.scope === 'sector' && e.sectorId !== query.sectorId) continue;
      if (query.agentSlug && e.scope === 'agent' && e.agentSlug !== query.agentSlug) continue;
      if (
        !query.includeArchived &&
        (e.status !== 'active' || (e.expiresAt && Date.parse(e.expiresAt) <= now))
      )
        continue;
      const titleTokens = new Set(tokens(e.title));
      const bodyTokens = new Set(tokens(e.body));
      if (excluded.some((t) => titleTokens.has(t) || bodyTokens.has(t))) continue;
      let best = 0;
      for (const g of groups) {
        if (!g.every((t) => titleTokens.has(t) || bodyTokens.has(t))) continue;
        const score = g.reduce((s, t) => s + (titleTokens.has(t) ? 1 : 0.4), 0) / g.length;
        best = Math.max(best, score);
      }
      if (best > 0) out.push({ ...e, rank: best });
    }
    out.sort((a, b) => SCOPE_PRIORITY[a.scope] - SCOPE_PRIORITY[b.scope] || b.rank - a.rank);
    return out.slice(0, query.limit ?? 20);
  }

  async read(entryId: string): Promise<MemoryEntry | null> {
    return this.entries.get(entryId) ?? null;
  }

  async write(input: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt' | 'status'>): Promise<MemoryEntry> {
    const ts = this.now().toISOString();
    const entry: MemoryEntry = {
      ...input,
      tags: input.tags ?? [],
      id: randomUUID(),
      status: 'active',
      createdAt: ts,
      updatedAt: ts,
    };
    this.entries.set(entry.id, entry);
    this.persist();
    return entry;
  }

  async append(entryId: string, markdown: string): Promise<MemoryEntry> {
    const e = this.entries.get(entryId);
    if (!e) throw new MemoryError('not_found', `voce ${entryId} non trovata`);
    if (e.status !== 'active')
      throw new MemoryError('archived', 'la voce è archiviata: non si può modificare');
    const next = { ...e, body: `${e.body}\n\n${markdown}`, updatedAt: this.now().toISOString() };
    this.entries.set(entryId, next);
    this.persist();
    return next;
  }

  async link(input: Omit<MemoryLink, 'createdAt'>): Promise<MemoryLink> {
    for (const id of [input.fromId, input.toId])
      if (!this.entries.has(id)) throw new MemoryError('not_found', `voce ${id} non trovata`);
    if (input.fromId === input.toId)
      throw new MemoryError('invalid_input', 'una voce non si collega a sé stessa');
    const existing = this.links.find(
      (l) => l.fromId === input.fromId && l.toId === input.toId && l.relation === input.relation,
    );
    if (existing) return existing;
    const link: MemoryLink = { ...input, createdAt: this.now().toISOString() };
    this.links.push(link);
    this.persist();
    return link;
  }

  async archive(entryId: string): Promise<MemoryEntry> {
    const e = this.entries.get(entryId);
    if (!e) throw new MemoryError('not_found', `voce ${entryId} non trovata`);
    const next: MemoryEntry = { ...e, status: 'archived', updatedAt: this.now().toISOString() };
    this.entries.set(entryId, next);
    this.persist();
    return next;
  }

  async listExpiredActive(workspaceId: string, now: Date): Promise<MemoryEntry[]> {
    return [...this.entries.values()].filter(
      (e) =>
        e.workspaceId === workspaceId &&
        e.status === 'active' &&
        e.expiresAt !== null &&
        Date.parse(e.expiresAt) <= now.getTime(),
    );
  }

  /** Carica voci già pronte (es. le fixture) se l'archivio è vuoto. */
  seed(entries: MemoryEntry[]): void {
    if (this.entries.size > 0) return;
    for (const e of entries) this.entries.set(e.id, e);
    this.persist();
  }

  /** Solo per i test: collegamenti registrati. */
  allLinks(): MemoryLink[] {
    return [...this.links];
  }
}
