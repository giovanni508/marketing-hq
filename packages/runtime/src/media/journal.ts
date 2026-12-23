import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Un file pronto, con ciò che non è come chiesto. */
export interface MediaFile {
  content: Uint8Array;
  extension: 'png' | 'jpg' | 'mp4';
  note?: string;
}

export interface JournalEntry {
  /** `sending`: si sta inviando, non si sa ancora se il servizio ha ricevuto. */
  state: 'sending' | 'sent';
  requestId: string | null;
  file?: { name: string; extension: MediaFile['extension']; note?: string };
}

/** Dopo un mese una bozza non si riprende più: i file sono su Drive. */
const KEEP_MS = 30 * 24 * 3600_000;

export function mediaDataDir(env: Record<string, string | undefined> = process.env): string {
  return env.LOCALAPPDATA
    ? join(env.LOCALAPPDATA, 'hq-lab', 'generazioni')
    : join(homedir(), '.hq-lab', 'generazioni');
}

/** Nome di file sicuro e unico per un id scritto da un agente. */
const safe = (id: string) =>
  `${id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60)}-${createHash('sha256').update(id).digest('hex').slice(0, 8)}`;

/**
 * Registro delle richieste a MuAPI su questo computer, una cartella per bozza e un file per voce. Serve quando il lavoro si
 * interrompe prima di scrivere l'esito sulla bozza (computer spento, rete caduta): dice se una richiesta era partita.
 */
export class MediaJournal {
  private pruned = false;
  private readonly root: string;
  private readonly now: () => number;

  constructor(root: string, now: () => number = Date.now) {
    this.root = root;
    this.now = now;
  }

  private path(draftId: string, itemId: string): string {
    return join(this.root, safe(draftId), `${safe(itemId)}.json`);
  }

  async read(draftId: string, itemId: string): Promise<JournalEntry | null> {
    let raw: string;
    try {
      raw = await readFile(this.path(draftId, itemId), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    try {
      const v = JSON.parse(raw) as JournalEntry;
      if (v.state === 'sent' || v.state === 'sending') return v;
    } catch {
      // un registro rovinato vale come un invio di cui non si sa l'esito
    }
    return { state: 'sending', requestId: null };
  }

  async write(draftId: string, itemId: string, entry: JournalEntry): Promise<void> {
    const file = this.path(draftId, itemId);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify(entry), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
    await this.prune();
  }

  async clear(draftId: string, itemId: string): Promise<void> {
    await rm(this.path(draftId, itemId), { force: true });
  }

  /** Tiene il file scaricato: se Drive non lo prende, il tentativo dopo non lo richiede al servizio. */
  async keep(draftId: string, itemId: string, requestId: string, f: MediaFile): Promise<void> {
    const name = `${safe(itemId)}.${f.extension}`;
    await mkdir(join(this.root, safe(draftId)), { recursive: true });
    await writeFile(join(this.root, safe(draftId), name), f.content, { mode: 0o600 });
    await this.write(draftId, itemId, {
      state: 'sent',
      requestId,
      file: { name, extension: f.extension, ...(f.note ? { note: f.note } : {}) },
    });
  }

  async file(draftId: string, entry: JournalEntry): Promise<MediaFile | null> {
    const f = entry.file;
    if (!f) return null;
    try {
      const content = new Uint8Array(await readFile(join(this.root, safe(draftId), f.name)));
      return content.byteLength > 0
        ? { content, extension: f.extension, ...(f.note ? { note: f.note } : {}) }
        : null;
    } catch {
      return null;
    }
  }

  private async prune(): Promise<void> {
    if (this.pruned) return;
    this.pruned = true;
    for (const name of await readdir(this.root).catch(() => [] as string[])) {
      const dir = join(this.root, name);
      const age = await stat(dir).then(
        (s) => this.now() - s.mtimeMs,
        () => 0,
      );
      if (age > KEEP_MS) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
