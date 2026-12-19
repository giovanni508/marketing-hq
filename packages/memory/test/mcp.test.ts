import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sectorId } from '@hq/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { contextFromEnv, createMemoryMcpServer, MCP_LIMITS } from '../src/index.ts';
import { agentCtx, CLIENT, makeService, WS } from './helpers.ts';

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

async function connect(ctx = agentCtx()) {
  const { service, ...rest } = makeService();
  const server = createMemoryMcpServer(service, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  closers.push(() => client.close());
  return { client, service, ...rest };
}

const textOf = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0]?.text ?? '';
const json = (r: unknown) => JSON.parse(textOf(r));

describe('server MCP hq-memory (in processo)', () => {
  it('espone i sei tool richiesti', async () => {
    const { client } = await connect();
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      'lesson_propose',
      'memory_append',
      'memory_link',
      'memory_read',
      'memory_search',
      'memory_write',
    ]);
  });

  it('write → search → read → append → link con il contesto della run', async () => {
    const { client } = await connect(agentCtx({ runId: '00000000-0000-4000-8000-0000000000f1' }));
    const w = json(
      await client.callTool({
        name: 'memory_write',
        arguments: {
          scope: 'client',
          title: 'Orari corsi',
          body: 'Yoga il martedì alle 19.',
          confidence: 0.8,
        },
      }),
    );
    expect(w).toMatchObject({
      scope: 'client',
      clientId: CLIENT,
      runId: '00000000-0000-4000-8000-0000000000f1',
      author: { type: 'agent', agentSlug: 'tony-stark' },
    });
    const found = json(await client.callTool({ name: 'memory_search', arguments: { text: 'yoga' } }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: w.id, snippet: 'Yoga il martedì alle 19.' });
    expect(found[0].body).toBeUndefined();
    const r = json(await client.callTool({ name: 'memory_read', arguments: { id: w.id } }));
    expect(r.body).toBe('Yoga il martedì alle 19.');
    const a = json(
      await client.callTool({ name: 'memory_append', arguments: { id: w.id, markdown: 'Anche giovedì.' } }),
    );
    expect(a.body).toContain('Anche giovedì.');
    const w2 = json(
      await client.callTool({
        name: 'memory_write',
        arguments: { scope: 'client', title: 'Orari corsi 2027', body: 'Yoga lunedì.' },
      }),
    );
    const l = json(
      await client.callTool({
        name: 'memory_link',
        arguments: { fromId: w2.id, toId: w.id, relation: 'supersedes' },
      }),
    );
    expect(l.archivedId).toBe(w.id);
  });

  it('errori di dominio come risultato di errore leggibile (isError), non come crash', async () => {
    const { client } = await connect();
    const priv = await client.callTool({
      name: 'memory_write',
      arguments: {
        scope: 'sector',
        sectorId: sectorId(WS, 'fitness'),
        title: 'x',
        body: 'La Palestra Demo Pilota va forte',
      },
    });
    expect(priv.isError).toBe(true);
    expect(textOf(priv)).toMatch(/^\[privacy\] Al livello settore/);
    const nf = await client.callTool({
      name: 'memory_read',
      arguments: { id: '00000000-0000-4000-8000-0000000000ee' },
    });
    expect(nf.isError).toBe(true);
    expect(textOf(nf)).toMatch(/\[not_found\]/);
    const bad = await client
      .callTool({ name: 'memory_read', arguments: { id: 'non-un-uuid' } })
      .catch((e: Error) => e);
    // validazione dello schema: errore di protocollo o risultato di errore, mai un successo
    expect(bad instanceof Error || (bad as { isError?: boolean }).isError === true).toBe(true);
  });

  it('input troppo lunghi rifiutati prima di toccare la memoria', async () => {
    const { client } = await connect();
    const rejected = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args }).catch((e: Error) => e);
      return r instanceof Error || (r as { isError?: boolean }).isError === true;
    };
    const long = (n: number) => 'x'.repeat(n);
    expect(await rejected('memory_search', { text: long(MCP_LIMITS.query + 1) })).toBe(true);
    expect(
      await rejected('memory_write', { scope: 'client', title: 'ok', body: long(MCP_LIMITS.body + 1) }),
    ).toBe(true);
    expect(
      await rejected('memory_write', {
        scope: 'client',
        title: 'ok',
        body: 'ok',
        tags: Array.from({ length: MCP_LIMITS.tags + 1 }, (_, i) => `t${i}`),
      }),
    ).toBe(true);
    expect(
      await rejected('memory_append', {
        id: '00000000-0000-4000-8000-0000000000ee',
        markdown: long(MCP_LIMITS.body + 1),
      }),
    ).toBe(true);
    expect(await rejected('lesson_propose', { scope: 'client', text: long(MCP_LIMITS.lesson + 1) })).toBe(
      true,
    );
  });

  it('lesson_propose', async () => {
    const { client, learning } = await connect();
    const l = json(
      await client.callTool({
        name: 'lesson_propose',
        arguments: {
          scope: 'agent',
          text: 'Usare numeri concreti',
          evidence: [{ kind: 'note', summary: 'visto in 3 run' }],
        },
      }),
    );
    expect(l).toMatchObject({ status: 'proposed' });
    expect(learning.lessons).toHaveLength(1);
  });

  it('i permessi del contesto valgono anche via MCP', async () => {
    const { client } = await connect(agentCtx({ allowedWriteScopes: ['client'] }));
    const r = await client.callTool({
      name: 'memory_write',
      arguments: { scope: 'team', title: 't', body: 'b' },
    });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/\[forbidden\]/);
  });
});

describe('contextFromEnv', () => {
  it('legge workspace, autore, run, cliente e livelli', () => {
    const ctx = contextFromEnv({
      HQ_WORKSPACE_ID: WS,
      HQ_AGENT_SLUG: 'alfred',
      HQ_RUN_ID: 'r',
      HQ_CLIENT_ID: CLIENT,
      HQ_SECTOR_IDS: 'a, b',
      HQ_MEMORY_READ_SCOPES: 'client,team',
      HQ_MEMORY_WRITE_SCOPES: 'client',
    });
    expect(ctx).toMatchObject({
      workspaceId: WS,
      actor: { type: 'agent', agentSlug: 'alfred' },
      runId: 'r',
      clientId: CLIENT,
      sectorIds: ['a', 'b'],
      allowedReadScopes: ['client', 'team'],
      allowedWriteScopes: ['client'],
    });
  });
  it("persona al posto dell'agente; errori chiari se mancano i dati", () => {
    expect(contextFromEnv({ HQ_WORKSPACE_ID: WS, HQ_USER_ID: 'u' }).actor).toEqual({
      type: 'person',
      userId: 'u',
    });
    expect(() => contextFromEnv({})).toThrow(/HQ_WORKSPACE_ID/);
    expect(() => contextFromEnv({ HQ_WORKSPACE_ID: WS })).toThrow(/HQ_AGENT_SLUG/);
    expect(() =>
      contextFromEnv({ HQ_WORKSPACE_ID: WS, HQ_AGENT_SLUG: 'a', HQ_MEMORY_WRITE_SCOPES: 'boh' }),
    ).toThrow(/livello non valido/);
    expect(contextFromEnv({ HQ_MODE: 'simulated' }).actor).toEqual({ type: 'system' });
  });
});

describe('contextFromEnv: livelli di scrittura di default', () => {
  it('un agente senza HQ_MEMORY_WRITE_SCOPES scrive solo cliente e propria memoria', async () => {
    const ctx = contextFromEnv({ HQ_WORKSPACE_ID: WS, HQ_AGENT_SLUG: 'tony-stark', HQ_CLIENT_ID: CLIENT });
    expect(ctx.allowedWriteScopes).toEqual(['client', 'agent']);
    const { service } = makeService();
    await expect(service.write(ctx, { scope: 'team', title: 'Regola', body: 'b' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(service.write(ctx, { scope: 'client', title: 'Nota', body: 'b' })).resolves.toBeDefined();
  });

  it('i livelli dichiarati dal manifest valgono; una persona non ha limiti di default', () => {
    expect(
      contextFromEnv({ HQ_WORKSPACE_ID: WS, HQ_AGENT_SLUG: 'alfred', HQ_MEMORY_WRITE_SCOPES: 'team,sector' })
        .allowedWriteScopes,
    ).toEqual(['team', 'sector']);
    expect(contextFromEnv({ HQ_WORKSPACE_ID: WS, HQ_USER_ID: 'u' }).allowedWriteScopes).toBeUndefined();
  });
});

// Processi Node veri: con tutta la suite in parallelo (turbo) l'avvio può superare i 5 s di default.
describe('processo reale: node src/mcp.ts via stdio (modalità simulata)', { timeout: 30_000 }, () => {
  it('si avvia, elenca i tool e scrive/cerca su file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-mem-'));
    closers.push(() => rmSync(dir, { recursive: true, force: true }));
    const entry = fileURLToPath(new URL('../src/mcp.ts', import.meta.url));
    const run = async () => {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [entry],
        env: {
          ...process.env,
          HQ_MODE: 'simulated',
          HQ_MEMORY_DIR: dir,
          HQ_AGENT_SLUG: 'alfred',
          HQ_CLIENT_ID: CLIENT,
        } as Record<string, string>,
        stderr: 'pipe',
      });
      const client = new Client({ name: 'e2e', version: '1' });
      await client.connect(transport);
      return client;
    };
    const c1 = await run();
    expect((await c1.listTools()).tools).toHaveLength(6);
    // le voci di esempio delle fixture ci sono
    const seeded = json(
      await c1.callTool({ name: 'memory_search', arguments: { text: 'report', scopes: ['team'] } }),
    );
    expect(seeded.length).toBeGreaterThan(0);
    const w = json(
      await c1.callTool({
        name: 'memory_write',
        arguments: { scope: 'client', title: 'Prova e2e', body: 'contenuto persistente' },
      }),
    );
    await c1.close();
    // secondo avvio: la voce è ancora lì
    const c2 = await run();
    const again = json(await c2.callTool({ name: 'memory_read', arguments: { id: w.id } }));
    expect(again.title).toBe('Prova e2e');
    await c2.close();
  });

  it('senza HQ_AGENT_SLUG né HQ_USER_ID fuori dalla modalità simulata esce con errore chiaro', async () => {
    const entry = fileURLToPath(new URL('../src/mcp.ts', import.meta.url));
    const child = spawn(process.execPath, [entry], {
      env: { PATH: process.env.PATH ?? '', HQ_WORKSPACE_ID: WS },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => {
      err += String(d);
    });
    const code = await new Promise<number | null>((res) => child.on('close', res));
    expect(code).toBe(1);
    expect(err).toMatch(/HQ_AGENT_SLUG o HQ_USER_ID/);
  });
});
