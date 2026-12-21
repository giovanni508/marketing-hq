/**
 * Prova leggera e locale del server della Memoria HQ (`hq-memory`, packages/memory). HQ lo aggiunge da sé: non è un
 * connettore di claude.ai, quindi NON compare in `claude mcp list` e la spia non lo cerca lì. La spia è verde se questo
 * computer può avviare il server e questo risponde a `initialize` entro pochi secondi; rossa, con il motivo, altrimenti.
 * Il server parte in modalità simulata su una cartella temporanea (nessuna rete, nessun dato vero, nessuna credenziale).
 */
import { type ChildProcessWithoutNullStreams, spawn as nodeSpawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProbeResult } from './lights.ts';

export interface MemoryServerSpec {
  command: string;
  args: string[];
  /** File che deve esistere (il punto d'ingresso del server). */
  entry: string;
}

const ZERO_UUID = '00000000-0000-4000-8000-000000000000';

/** Punto d'ingresso: `HQ_MEMORY_MCP_ENTRY`, poi la versione compilata, poi il sorgente TypeScript (Node ≥ 24 lo esegue). */
export function memoryServerSpec(
  repoRoot: string,
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = existsSync,
): MemoryServerSpec {
  const fromEnv = env.HQ_MEMORY_MCP_ENTRY?.trim();
  const dist = join(repoRoot, 'packages', 'memory', 'dist', 'mcp.js');
  const src = join(repoRoot, 'packages', 'memory', 'src', 'mcp.ts');
  const entry = fromEnv || (exists(dist) ? dist : src);
  return { command: process.execPath, args: [entry], entry };
}

type SpawnFn = (
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; windowsHide: boolean },
) => ChildProcessWithoutNullStreams;

export interface MemoryProbeOptions {
  spec: MemoryServerSpec;
  timeoutMs?: number;
  spawn?: SpawnFn;
  exists?: (p: string) => boolean;
  /** Cartella temporanea per la memoria simulata (default: una nuova in `os.tmpdir()`, poi cancellata). */
  tmpDir?: () => string;
  now?: () => number;
}

/** Variabili che il server riceve: solo lo stretto necessario per girare, mai le chiavi dell'ambiente di HQ. */
function probeEnv(dir: string): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LANG'];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return {
    ...env,
    HQ_MODE: 'simulated',
    HQ_WORKSPACE_ID: ZERO_UUID,
    HQ_USER_ID: ZERO_UUID,
    HQ_MEMORY_DIR: dir,
  };
}

const INIT = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'hq-health', version: '1' },
  },
};

/** Non lancia mai: l'esito è sempre un `ProbeResult`. */
export async function probeMemoryServer(o: MemoryProbeOptions): Promise<ProbeResult> {
  const now = o.now ?? Date.now;
  const exists = o.exists ?? existsSync;
  if (!exists(o.spec.entry))
    return { ok: false, latencyMs: null, error: `il server della memoria non si trova (${o.spec.entry})` };
  const dir = o.tmpDir ? o.tmpDir() : mkdtempSync(join(tmpdir(), 'hq-memory-probe-'));
  const started = now();
  const timeoutMs = o.timeoutMs ?? 12_000;
  let child: ChildProcessWithoutNullStreams | null = null;
  try {
    return await new Promise<ProbeResult>((resolve) => {
      let done = false;
      const finish = (r: ProbeResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(r);
      };
      const timer = setTimeout(
        () =>
          finish({
            ok: false,
            latencyMs: null,
            error: `il server della memoria non risponde (oltre ${Math.round(timeoutMs / 1000)} s)`,
          }),
        timeoutMs,
      );
      try {
        child = (o.spawn ?? (nodeSpawn as unknown as SpawnFn))(o.spec.command, o.spec.args, {
          env: probeEnv(dir),
          windowsHide: true,
        });
      } catch (e) {
        finish({
          ok: false,
          latencyMs: null,
          error: `il server della memoria non parte: ${(e as Error).message}`,
        });
        return;
      }
      let buf = '';
      let errTail = '';
      child.stdout.on('data', (chunk: Buffer | string) => {
        buf += chunk.toString();
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          nl = buf.indexOf('\n');
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as {
              id?: unknown;
              result?: { serverInfo?: { name?: unknown } };
              error?: unknown;
            };
            if (msg.id !== 1) continue;
            if (msg.result?.serverInfo?.name) finish({ ok: true, latencyMs: now() - started });
            else
              finish({
                ok: false,
                latencyMs: null,
                error: 'il server della memoria ha risposto in modo inatteso',
              });
          } catch {
            /* righe che non sono protocollo: ignorate */
          }
        }
      });
      child.stderr.on('data', (c: Buffer | string) => {
        errTail = (errTail + c.toString()).slice(-300);
      });
      child.on('error', (e: Error) =>
        finish({ ok: false, latencyMs: null, error: `il server della memoria non parte: ${e.message}` }),
      );
      child.on('exit', (code) =>
        finish({
          ok: false,
          latencyMs: null,
          error: `il server della memoria si è fermato (codice ${code ?? '?'})${errTail.trim() ? `: ${errTail.trim().split('\n').pop()}` : ''}`,
        }),
      );
      child.stdin.on('error', () => {
        /* il processo è già uscito: lo dice 'exit' */
      });
      child.stdin.write(`${JSON.stringify(INIT)}\n`);
    });
  } finally {
    try {
      (child as ChildProcessWithoutNullStreams | null)?.kill();
    } catch {
      /* già chiuso */
    }
    if (!o.tmpDir) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        /* pulizia best effort */
      }
    }
  }
}
