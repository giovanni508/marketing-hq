import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { hostname, platform } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { AgentRegistry, type ClaudeExecutor, type DriveClient, FsPlaybookProvider, type Id } from '@hq/core';
import {
  assertNotServiceRoleKey,
  createSupabaseRealtimeBridge,
  SupabaseDataStore,
  supabaseConfigFromEnv,
} from '@hq/db';
import { connectGoogleAccount, createGoogleDriveClient, KeyringTokenStore } from '@hq/drive';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseImportBucket, historyImportFactory } from '../history-import/index.ts';
import { collectInventory, RunObservation } from '../inventory/index.ts';
import { createLocalRuntime } from '../local-runtime.ts';
import { type AuthClientLike, ComputerAuth } from './auth.ts';
import {
  browserGuide,
  browserMcpProvider,
  createBrowserSupport,
  detectBrowser,
  openBrowserProfile,
} from './browser.ts';
import { Computer } from './computer.ts';
import { ComputerConfigStore, findAgency } from './config.ts';
import { createDriveResolver } from './drive-for.ts';
import { COMPUTER_HANDLER_FACTORIES } from './handler-registry.ts';
import { createComputerExecutor } from './isolation.ts';
import { KeyringSecretStore, stableMachineId } from './secrets.ts';

/**
 * `pnpm hq:computer [login|logout|status|agenzie|abilita|disabilita|drive|run]`: il computer di una persona.
 *   login [email] [--agenzia <slug>]  accesso con Google nel browser (default) o con un codice via email; poi si
 *                  sceglie l'agenzia da abilitare su questo computer (solo quella)
 *   logout         chiude la sessione e toglie tutto dal portachiavi
 *   status         chi è collegato e quali agenzie vede, e quali sono abilitate
 *   agenzie        elenco delle agenzie della persona con lo stato (abilitata o no)
 *   abilita <slug> / disabilita <slug>  abilita o toglie un'agenzia su questo computer (file di configurazione locale)
 *   drive login --agenzia <slug>   collega Google Drive per quell'agenzia (un collegamento per agenzia)
 *   drive logout --agenzia <slug>  scollega Drive di quell'agenzia
 *   run            (default) resta acceso e prende i job SOLO delle agenzie abilitate
 * Le chiavi Supabase e i client OAuth si leggono da `.env.local` alla radice del repository (docs/PRODUZIONE.md §4.2).
 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function openUrl(url: string): Promise<void> {
  const [file, args]: [string, string[]] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, () => resolve());
  });
}

function loadEnv(): void {
  const file = join(ROOT, '.env.local');
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Valore di un'opzione `--nome valore` (e la lista senza di essa). */
function takeOption(args: string[], name: string): { value: string | undefined; rest: string[] } {
  const i = args.indexOf(name);
  if (i < 0) return { value: undefined, rest: args };
  return { value: args[i + 1], rest: args.filter((_, k) => k !== i && k !== i + 1) };
}

function out(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(argv: string[]): Promise<number> {
  loadEnv();
  const [command = 'run', ...rest] = argv;
  const config = supabaseConfigFromEnv();
  if (!config) {
    out('Mancano SUPABASE_URL e SUPABASE_ANON_KEY (chiave publishable) in .env.local.');
    return 2;
  }
  assertNotServiceRoleKey(config.anonKey);
  const secrets = await KeyringSecretStore.system();
  // PKCE, nessun salvataggio automatico: la sessione sta solo nel portachiavi (token di rinnovo)
  const client = createClient(config.url, config.anonKey, {
    auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const auth = new ComputerAuth(client.auth as unknown as AuthClientLike, secrets);

  if (command === 'logout') {
    await auth.logout();
    out('Uscito: la sessione è stata tolta dal portachiavi.');
    return 0;
  }
  const local = new ComputerConfigStore();
  if (command === 'login') {
    const { value: agencyRef, rest: loginArgs } = takeOption(rest, '--agenzia');
    const email = loginArgs[0];
    if (email) {
      await auth.requestEmailCode(email);
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const code = await rl.question('Codice ricevuto per email: ');
      rl.close();
      await auth.loginWithEmailCode(email, code);
    } else {
      out('Apro il browser per entrare con Google…');
      await auth.loginWithGoogle({ openUrl });
    }
    const who = await auth.whoami();
    out(`Collegato come ${who?.email ?? who?.userId}.`);
    // primo login: si abilita solo l'agenzia scelta, mai tutte
    const loginSession = await auth.restore();
    const loginStore = new SupabaseDataStore(client, loginSession.user.id);
    const mineNow = await loginStore.workspaces.listMine();
    let chosen = agencyRef ? findAgency(mineNow, agencyRef) : undefined;
    if (agencyRef && !chosen)
      out(`Agenzia "${agencyRef}" non trovata tra le tue: usa "pnpm hq:computer agenzie".`);
    if (!agencyRef && mineNow.length > 0 && local.enabled().length === 0) {
      for (const w of mineNow) out(`- ${w.slug}: ${w.name} (${w.role})`);
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(
        'Quale agenzia abilito su questo computer? (slug, invio per nessuna): ',
      );
      rl.close();
      if (answer.trim()) {
        chosen = findAgency(mineNow, answer);
        if (!chosen) out('Non la trovo: nessuna agenzia abilitata. Usa "pnpm hq:computer abilita <slug>".');
      }
    }
    if (chosen) {
      local.enable(chosen.id);
      out(`Abilitata su questo computer: ${chosen.name}.`);
    } else if (local.enabled().length === 0) {
      out('Nessuna agenzia abilitata: il computer non prenderà job. Usa "pnpm hq:computer abilita <slug>".');
    }
    auth.stop();
    out('Ora lancia: pnpm hq:computer');
    return 0;
  }

  const session = await auth.restore();
  const store = new SupabaseDataStore(client, session.user.id);
  const mineAll = await store.workspaces.listMine();
  const stateOf = (id: Id) => (local.enabled().includes(id) ? 'abilitata' : 'NON abilitata');
  if (command === 'status' || command === 'agenzie') {
    out(`Collegato come ${session.user.email ?? session.user.id}.`);
    for (const w of mineAll) out(`- ${w.slug}: ${w.name} (${w.role}) - ${stateOf(w.id)} su questo computer`);
    if (mineAll.length === 0) out('Nessuna agenzia attiva: chiedi al Capo di invitarti.');
    auth.stop();
    return 0;
  }
  if (command === 'abilita' || command === 'disabilita') {
    const w = rest[0] ? findAgency(mineAll, rest[0]) : undefined;
    auth.stop();
    if (!w) {
      out(`Indica l'agenzia (slug): pnpm hq:computer ${command} <slug>. Elenco: pnpm hq:computer agenzie`);
      return 2;
    }
    if (command === 'abilita') {
      local.enable(w.id);
      out(
        `${w.name}: abilitata su questo computer. Collega il suo Drive con: pnpm hq:computer drive login --agenzia ${w.slug}`,
      );
    } else {
      local.disable(w.id);
      out(`${w.name}: disabilitata, questo computer non prenderà più job lì (riavvia il computer acceso).`);
    }
    return 0;
  }
  if (command === 'drive') {
    const { value: agencyRef, rest: driveArgs } = takeOption(rest, '--agenzia');
    const action = driveArgs[0];
    const w = agencyRef ? findAgency(mineAll, agencyRef) : undefined;
    auth.stop();
    if ((action !== 'login' && action !== 'logout') || !w) {
      out('Uso: pnpm hq:computer drive login --agenzia <slug>  (o logout). Elenco: pnpm hq:computer agenzie');
      return 2;
    }
    const tokenStore = await KeyringTokenStore.system();
    if (action === 'logout') {
      await tokenStore.clear(w.id);
      out(`Google Drive scollegato per ${w.name}.`);
      return 0;
    }
    const clientId = process.env.HQ_GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.HQ_GOOGLE_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      out('Mancano HQ_GOOGLE_OAUTH_CLIENT_ID e HQ_GOOGLE_OAUTH_CLIENT_SECRET in .env.local.');
      return 2;
    }
    out(`Collego il Google Drive di ${w.name}: scegli l'account Google di QUELL'agenzia.`);
    await connectGoogleAccount({ clientId, clientSecret, tokenStore, account: w.id, openUrl });
    out(`Google Drive collegato per ${w.name} (solo per questa agenzia).`);
    return 0;
  }
  if (command === 'browser') {
    // browser degli agenti: `browser` (stato e guida), `browser apri <dominio>` (la persona fa gli accessi)
    const mine = mineAll.filter((w) => local.enabled().includes(w.id));
    for (const w of mine) {
      const d = detectBrowser(w.id);
      if (rest[0] === 'apri' && rest[1]) {
        out(`${w.name}: ${openBrowserProfile(d, rest[1]).message}`);
        if (mine.length > 1) out("(profilo della prima agenzia; per le altre usa il nome dell'agenzia)");
        break;
      }
      out(`${w.name}: ${browserGuide(d)}`);
    }
    auth.stop();
    return 0;
  }
  if (command !== 'run') {
    out(`Comando sconosciuto: ${command}`);
    return 2;
  }

  // --- avvio del computer
  const agentsRegistry = new AgentRegistry({ store, agentsDir: join(ROOT, 'agents') });
  const loaded = agentsRegistry.load();
  for (const p of loaded.problems) out(`manifest non valido: ${JSON.stringify(p)}`);
  const playbooks = new FsPlaybookProvider(join(ROOT, 'playbooks'));
  const observation = new RunObservation();
  const executor: ClaudeExecutor = createComputerExecutor();
  const driveTokens = await KeyringTokenStore.system();
  const oauth = () => {
    const clientId = process.env.HQ_GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.HQ_GOOGLE_OAUTH_CLIENT_SECRET;
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  };
  let computerRef: Computer | null = null;
  const drives = createDriveResolver({
    tokens: driveTokens,
    oauthConfigured: () => oauth() !== null,
    create: (account) =>
      createGoogleDriveClient({
        ...(oauth() as NonNullable<ReturnType<typeof oauth>>),
        tokenStore: driveTokens,
        account,
      }),
    servedCount: () => computerRef?.servedCount ?? 0,
    onLog: (l) => out(`[hq] ${l}`),
  });
  const noDrive: DriveClient = new Proxy({} as DriveClient, {
    get: () => () =>
      Promise.reject(
        new Error(
          'Google Drive non è collegato su questo computer (pnpm hq:computer drive login --agenzia <slug>)',
        ),
      ),
  });

  const machineId = await stableMachineId(secrets);
  const computer = new Computer({
    store,
    enabledAgencies: () => local.enabled(),
    inventoryNeeds: () => {
      const manifests = agentsRegistry.list().map((a) => a.manifest);
      return {
        skills: manifests.flatMap((m) => m.skills ?? []),
        connectors: manifests.flatMap((m) => [...m.requires.mcp, ...m.requires.optionalMcp]),
      };
    },
    userId: session.user.id as Id,
    machine: {
      machineId,
      name: hostname(),
      platform: platform() === 'win32' ? 'windows' : platform() === 'darwin' ? 'macos' : 'linux',
      appVersion: '0.1.0',
    },
    registry: agentsRegistry,
    // la fabbrica dello storico dell'elenco, più quella che legge il bucket `hq-import` con la sessione della persona
    // (client Supabase di questo computer); a parità di tipo di job vince l'ultima
    handlerFactories: [
      ...COMPUTER_HANDLER_FACTORIES,
      historyImportFactory({
        bucket: () => createSupabaseImportBucket(client.storage.from('hq-import') as never),
      }),
    ],
    driveFor: drives.driveFor,
    realtimeFor: (workspaceId) => createSupabaseRealtimeBridge(client as never, workspaceId),
    createRuntime: (agency) =>
      createLocalRuntime({
        // browser degli agenti per agenzia: profilo, capacità e screenshot sono di quell'agenzia
        browser: createBrowserSupport({ workspaceId: agency.workspaceId, drive: agency.drive }),
        store,
        drive: agency.drive ?? noDrive,
        agents: agentsRegistry,
        bus: agency.bus,
        playbooks,
        executor: createComputerExecutor({ browserMcp: browserMcpProvider(agency.workspaceId) }),
      }),
    healthDeps: (agency) => ({
      claudeStatus: async () => {
        const s = await executor.status();
        return { installed: s.installed, loggedIn: s.loggedIn };
      },
      driveAuth: async () =>
        agency.drive ? 'connected' : (await drives.hasToken(agency.workspaceId)) ? 'needs_auth' : 'missing',
      supabasePing: async () => {
        const t = Date.now();
        const r = await client.from('workspaces').select('id').limit(1);
        return { ok: !r.error, latencyMs: Date.now() - t, error: r.error?.message ?? null } as never;
      },
    }),
    collectInventory: () =>
      collectInventory({ projectSkillsDir: join(ROOT, '.claude', 'skills'), observation }),
    onLog: (line) => out(`[hq] ${line}`),
  });
  computerRef = computer;
  if (local.enabled().length === 0)
    out(
      '[hq] Nessuna agenzia abilitata su questo computer: usa "pnpm hq:computer agenzie" e "pnpm hq:computer abilita <slug>".',
    );
  await computer.start();
  out(`Computer acceso per ${computer.agencies.length} agenzia/e abilitata/e. Ctrl+C per fermarlo.`);
  await new Promise<void>((resolve) => {
    const stop = () => {
      computer.stop();
      auth.stop();
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  },
);
