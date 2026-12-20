import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Id } from '@hq/core';

/**
 * Scelta locale delle agenzie per cui questo computer lavora. Ogni agenzia si abilita a mano: una agenzia nuova (o
 * un invito nuovo) non parte da sola. Il file contiene solo identificativi di agenzia, nessun segreto: i token
 * restano nel portachiavi.
 */
export interface ComputerConfig {
  version: 1;
  enabledWorkspaces: Id[];
}

export function defaultConfigPath(): string {
  const env = process.env.HQ_COMPUTER_CONFIG?.trim();
  if (env) return env;
  return join(homedir(), '.hq-lab', 'computer.json');
}

export class ComputerConfigStore {
  private readonly path: string;
  constructor(path: string = defaultConfigPath()) {
    this.path = path;
  }

  read(): ComputerConfig {
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<ComputerConfig>;
      const ids = Array.isArray(raw.enabledWorkspaces)
        ? raw.enabledWorkspaces.filter((x): x is Id => typeof x === 'string')
        : [];
      return { version: 1, enabledWorkspaces: [...new Set(ids)] };
    } catch {
      return { version: 1, enabledWorkspaces: [] };
    }
  }

  /** True se il file esiste e si legge (serve a distinguere il primo avvio). */
  exists(): boolean {
    try {
      readFileSync(this.path, 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  enabled(): Id[] {
    return this.read().enabledWorkspaces;
  }

  private write(config: ComputerConfig): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    renameSync(tmp, this.path);
  }

  enable(workspaceId: Id): void {
    const c = this.read();
    if (!c.enabledWorkspaces.includes(workspaceId)) c.enabledWorkspaces.push(workspaceId);
    this.write(c);
  }

  disable(workspaceId: Id): void {
    const c = this.read();
    c.enabledWorkspaces = c.enabledWorkspaces.filter((x) => x !== workspaceId);
    this.write(c);
  }
}

/** Trova un'agenzia per slug, id o nome esatto (senza maiuscole). */
export function findAgency<T extends { id: Id; slug: string; name: string }>(
  agencies: readonly T[],
  ref: string,
): T | undefined {
  const r = ref.trim().toLowerCase();
  return agencies.find(
    (w) => w.slug.toLowerCase() === r || w.id.toLowerCase() === r || w.name.toLowerCase() === r,
  );
}
