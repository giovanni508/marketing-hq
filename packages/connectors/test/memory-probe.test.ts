import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { memoryServerSpec, probeMemoryServer } from '../src/node.ts';

function fakeChild(onInput: (line: string, out: PassThrough, child: FakeChild) => void) {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    return true;
  };
  child.stdin.on('data', (c: Buffer) => {
    for (const l of c.toString().split('\n').filter(Boolean)) onInput(l, child.stdout, child);
  });
  return child;
}
interface FakeChild extends EventEmitter {
  stdout: PassThrough;
  stderr: PassThrough;
  stdin: PassThrough;
  killed: boolean;
  kill: () => boolean;
}

const base = {
  spec: { command: 'node', args: ['mcp.js'], entry: 'mcp.js' },
  exists: () => true,
  tmpDir: () => 'x',
};

describe('probeMemoryServer', () => {
  it('verde: risponde a initialize con il suo nome; il processo viene chiuso', async () => {
    let child!: FakeChild;
    const r = await probeMemoryServer({
      ...base,
      spawn: (() => {
        child = fakeChild((line, out) => {
          const m = JSON.parse(line);
          expect(m.method).toBe('initialize');
          out.write(
            `${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { serverInfo: { name: 'hq-memory' } } })}\n`,
          );
        });
        return child;
      }) as never,
    });
    expect(r.ok).toBe(true);
    expect(child.killed).toBe(true);
  });

  it("l'ambiente del processo non contiene chiavi di HQ e la memoria è simulata", async () => {
    process.env.SUPABASE_ANON_KEY = 'non-deve-passare';
    process.env.HQ_SUPABASE_ACCESS_TOKEN = 'non-deve-passare';
    let env: NodeJS.ProcessEnv = {};
    await probeMemoryServer({
      ...base,
      timeoutMs: 50,
      spawn: ((_c: string, _a: string[], o: { env: NodeJS.ProcessEnv }) => {
        env = o.env;
        return fakeChild(() => {});
      }) as never,
    });
    expect(env.HQ_MODE).toBe('simulated');
    expect(env.SUPABASE_ANON_KEY).toBeUndefined();
    expect(env.HQ_SUPABASE_ACCESS_TOKEN).toBeUndefined();
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.HQ_SUPABASE_ACCESS_TOKEN;
  });

  it('rosso: il file non esiste', async () => {
    const r = await probeMemoryServer({ ...base, exists: () => false });
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toMatch(/non si trova/);
  });

  it('rosso: il processo esce subito, con il motivo di stderr', async () => {
    const r = await probeMemoryServer({
      ...base,
      spawn: (() => {
        const c = fakeChild(() => {});
        setTimeout(() => {
          c.stderr.write("[hq-memory] errore all'avvio: manca HQ_WORKSPACE_ID\n");
          setTimeout(() => c.emit('exit', 1), 5);
        }, 5);
        return c;
      }) as never,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/si è fermato \(codice 1\).*manca HQ_WORKSPACE_ID/);
  });

  it('rosso: non risponde entro il tempo', async () => {
    const r = await probeMemoryServer({
      ...base,
      timeoutMs: 40,
      spawn: (() => fakeChild(() => {})) as never,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/non risponde/);
  });

  it('rosso: risposta senza serverInfo; spawn che lancia', async () => {
    const odd = await probeMemoryServer({
      ...base,
      spawn: (() =>
        fakeChild((l, out) =>
          out.write(`${JSON.stringify({ id: JSON.parse(l).id, result: {} })}\n`),
        )) as never,
    });
    expect(odd.ok).toBe(false);
    const thrown = await probeMemoryServer({
      ...base,
      spawn: (() => {
        throw new Error('EPERM');
      }) as never,
    });
    expect(thrown.error).toMatch(/non parte: EPERM/);
  });

  it('ignora righe che non sono protocollo', async () => {
    const r = await probeMemoryServer({
      ...base,
      spawn: (() =>
        fakeChild((l, out) => {
          out.write('rumore di avvio\n');
          out.write(
            `${JSON.stringify({ id: JSON.parse(l).id, result: { serverInfo: { name: 'hq-memory' } } })}\n`,
          );
        })) as never,
    });
    expect(r.ok).toBe(true);
  });
});

describe('memoryServerSpec', () => {
  it('preferisce la versione compilata, poi il sorgente; HQ_MEMORY_MCP_ENTRY vince', () => {
    expect(memoryServerSpec('/r', {}, () => true).entry).toMatch(/dist[\\/]mcp\.js$/);
    expect(memoryServerSpec('/r', {}, () => false).entry).toMatch(/src[\\/]mcp\.ts$/);
    expect(memoryServerSpec('/r', { HQ_MEMORY_MCP_ENTRY: '/x/m.js' }, () => true).entry).toBe('/x/m.js');
  });
});

describe('server vero della memoria (locale, modalità simulata, nessuna rete)', () => {
  it('si avvia e risponde a initialize', async () => {
    const root = new URL('../../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const r = await probeMemoryServer({ spec: memoryServerSpec(root, {}), timeoutMs: 40_000 });
    expect(r).toMatchObject({ ok: true });
  }, 60_000);

  it("con un punto d'ingresso inesistente è rosso con il motivo", async () => {
    const r = await probeMemoryServer({
      spec: { command: process.execPath, args: ['x'], entry: 'C:/non/esiste/mcp.js' },
    });
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toMatch(/non si trova/);
  });
});
