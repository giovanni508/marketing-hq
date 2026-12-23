import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import type { Id } from '@hq/core';
import { assertNotServiceRoleKey, SupabaseDataStore, supabaseConfigFromEnv } from '@hq/db';
import { connectGoogleAccount, KeyringTokenStore } from '@hq/drive';
import { MuapiGenerator } from '../media/muapi.ts';
import { type AuthClientLike, ComputerAuth } from './auth.ts';
import { browserGuide, detectBrowser, openBrowserProfile } from './browser.ts';
import { ComputerConfigStore, findAgency } from './config.ts';
import { type DriveCommandDeps, driveLogin, driveStatus } from './drive-commands.ts';
import { openSystemUrl } from './open-url.ts';
import { createRefreshSignal, defaultRefreshSignalPath, healthEveryMsFromEnv } from './refresh-signal.ts';
import { KeyringSecretStore } from './secrets.ts';
import {
  createComputerService,
  createComputerSupabaseClient,
  googleOauthFromEnv,
  repositoryMemoryServer,
  repositoryPaths,
} from './service.ts';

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
 *   drive stato [--agenzia <slug>]  Drive collegato, da collegare o non configurato, per agenzia
 *             Il client Google è quello che il Capo ha configurato per l'agenzia (Impostazioni); .env.local è il ripiego.
 *   run            (default) resta acceso e prende i job SOLO delle agenzie abilitate
 * Le chiavi Supabase e i client OAuth si leggono da `.env.local` alla radice del repository (docs/PRODUZIONE.md §4.2).
 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * Apre la pagina di Google nel browser predefinito e stampa anche l'indirizzo: se il browser predefinito è un profilo
 * Chrome con un altro account, la persona copia l'indirizzo nel profilo giusto (il ritorno è su 127.0.0.1, vale da
 * qualunque browser di questo PC). L'indirizzo non contiene segreti: state e PKCE challenge sono pubblici.
 */
const openUrl = (url: string) => {
  out(
    "Se si è aperto il Chrome con l'account sbagliato, chiudi quella scheda e incolla questo indirizzo nel Chrome giusto (entro 5 minuti):",
  );
  out(url);
  return openSystemUrl(url);
};

/**
 * Codice di uscita quando l'account collegato non è membro di nessuna agenzia attiva (di solito: nel browser era
 * aperto un altro account Google). Lo script `/collega.ps1` lo riconosce e rifà l'accesso.
 */
const NO_AGENCY_EXIT = 3;

function noAgencyText(who: string): string {
  return [
    `Sei entrato come ${who}, che non è in nessuna agenzia di HQ Lab.`,
    "Rifai l'accesso con lo stesso account Google con cui entri nell'app (pnpm hq:computer logout, poi pnpm hq:computer login),",
    'oppure chiedi al Capo di invitare questo indirizzo.',
  ].join('\n');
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
  const client = createComputerSupabaseClient(config);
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
    if (mineNow.length === 0) {
      out(noAgencyText(who?.email ?? who?.userId ?? ''));
      auth.stop();
      return NO_AGENCY_EXIT;
    }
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
    auth.stop();
    if (mineAll.length === 0) {
      out(noAgencyText(session.user.email ?? session.user.id));
      return NO_AGENCY_EXIT;
    }
    return 0;
  }
  if (command === 'abilita' || command === 'disabilita') {
    const w = rest[0] ? findAgency(mineAll, rest[0]) : undefined;
    auth.stop();
    if (mineAll.length === 0) {
      out(noAgencyText(session.user.email ?? session.user.id));
      return NO_AGENCY_EXIT;
    }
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
    const { value: agencyRef, rest: afterAgency } = takeOption(rest, '--agenzia');
    const perScript = afterAgency.includes('--per-script');
    const driveArgs = afterAgency.filter((a) => a !== '--per-script');
    const action = driveArgs[0];
    const w = agencyRef ? findAgency(mineAll, agencyRef) : undefined;
    const tokenStore = await KeyringTokenStore.system();
    const deps: DriveCommandDeps = {
      store,
      tokens: tokenStore,
      fallback: () => googleOauthFromEnv(),
      connect: (o) => connectGoogleAccount({ ...o, tokenStore, openUrl }),
      out,
    };
    try {
      if (action === 'stato') {
        const list = agencyRef ? (w ? [w] : []) : mineAll.filter((x) => local.enabled().includes(x.id));
        if (agencyRef && !w)
          out(`Agenzia "${agencyRef}" non trovata tra le tue: usa "pnpm hq:computer agenzie".`);
        return await driveStatus(deps, list, { perScript });
      }
      if ((action !== 'login' && action !== 'logout') || !w) {
        out(
          'Uso: pnpm hq:computer drive login --agenzia <slug>  (o logout, o stato). Elenco: pnpm hq:computer agenzie',
        );
        return 2;
      }
      if (action === 'logout') {
        await tokenStore.clear(w.id);
        out(`Google Drive scollegato per ${w.name}.`);
        return 0;
      }
      return await driveLogin(deps, w);
    } finally {
      auth.stop();
    }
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
  // controllo dei connettori: ogni 15 minuti, o `HQ_HEALTH_EVERY_MIN` di .env.local (minimo 5); più il file segnale
  // dell'icona ("Aggiorna i connettori"), che si guarda ogni 10 secondi
  const healthEveryMs = healthEveryMsFromEnv();
  const driveTokens = await KeyringTokenStore.system();
  const service = await createComputerService({
    client,
    store,
    userId: session.user.id,
    local,
    secrets,
    driveTokens,
    oauth: () => googleOauthFromEnv(),
    paths: repositoryPaths(ROOT),
    memoryServer: repositoryMemoryServer(ROOT),
    appVersion: '0.1.0',
    driveHint: 'pnpm hq:computer drive login --agenzia <slug>',
    healthEveryMs,
    refreshSignal: createRefreshSignal(defaultRefreshSignalPath()),
    media: new MuapiGenerator(),
    onLog: (l) => out(`[hq] ${l}`),
  });
  if (healthEveryMs !== 15 * 60_000)
    out(
      `[hq] controllo dei connettori ogni ${Math.round(healthEveryMs / 60_000)} minuti (HQ_HEALTH_EVERY_MIN).`,
    );
  for (const p of service.manifestProblems) out(`manifest non valido: ${JSON.stringify(p)}`);
  const computer = service.computer;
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
