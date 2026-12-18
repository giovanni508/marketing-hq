import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileLessonStore, InMemoryMemoryRepository, stemIt } from '../src/index.ts';
import { WS } from './helpers.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hq-mem-repo-'));
  dirs.push(d);
  return d;
};

const input = (title: string) => ({
  workspaceId: WS,
  scope: 'team' as const,
  clientId: null,
  sectorId: null,
  agentSlug: null,
  title,
  body: 'testo',
  author: { type: 'system' as const },
  runId: null,
  confidence: null,
  expiresAt: null,
  tags: [],
});

describe('InMemoryMemoryRepository', () => {
  it('lo stemmer unisce singolare/plurale e maschile/femminile', () => {
    expect(stemIt('recensioni')).toBe(stemIt('recensione'));
    expect(stemIt('Società')).toBe(stemIt('societa'));
    expect(stemIt('annunci')).toBe(stemIt('annuncio'));
  });

  it('salva su file e ricarica allo stesso percorso', async () => {
    const file = join(tmp(), 'sub', 'memory.json');
    const a = new InMemoryMemoryRepository({ filePath: file });
    const e = await a.write(input('Persistente'));
    await a.append(e.id, 'altro');
    const b = new InMemoryMemoryRepository({ filePath: file });
    expect((await b.read(e.id))?.body).toBe('testo\n\naltro');
  });

  it('seed carica solo se vuoto', async () => {
    const r = new InMemoryMemoryRepository();
    const seedEntry = { ...(await new InMemoryMemoryRepository().write(input('Seme'))) };
    r.seed([seedEntry]);
    r.seed([{ ...seedEntry, id: '00000000-0000-4000-8000-0000000000aa' }]);
    expect(await r.read('00000000-0000-4000-8000-0000000000aa')).toBeNull();
    expect(await r.read(seedEntry.id)).not.toBeNull();
  });
});

describe('FileLessonStore', () => {
  it('conserva le proposte tra gli avvii', async () => {
    const file = join(tmp(), 'lessons.json');
    const l = await new FileLessonStore(file).proposeLesson({
      workspaceId: WS,
      scope: 'team',
      clientId: null,
      sectorId: null,
      agentSlug: null,
      text: 'prova',
      evidence: [],
      proposedBy: { type: 'system' },
    });
    expect(new FileLessonStore(file).all().map((x) => x.id)).toEqual([l.id]);
    expect(l.status).toBe('proposed');
  });
});
