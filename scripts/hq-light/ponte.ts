/**
 * Il ponte di «Passa a Claude Code» (decisione 517): l'hook `.claude/hooks/ponte.mjs` della light. Scrive un file per
 * evento nella cartella del computer di HQ Lab, e solo se il servizio lo ha acceso per QUESTA cartella con
 * `ponte.json`: chi usa la light da sola non vede differenze. Non legge né inoltra gli input degli strumenti (solo il
 * nome), non scrive nulla su stdout (finirebbe nel contesto della sessione) e un suo errore non ferma mai il lavoro.
 * I segreti li oscura il computer prima di mandare.
 */

const CODICE = String.raw`
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Quanti file possono aspettare il computer: oltre, gli eventi nuovi si perdono (il disco non si riempie). */
export const MASSIMO_IN_ATTESA = 3000;
/** Testo massimo per evento sul disco: il computer oscura i segreti e poi accorcia a 8.000. */
export const TESTO_SU_DISCO = 40000;

export function cartellaPonte(env = process.env) {
  if (env.HQ_CLAUDE_CODE_DIR) return env.HQ_CLAUDE_CODE_DIR;
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'hq-lab', 'claude-code') : join(homedir(), '.hq-lab', 'claude-code');
}

const stessa = (a, b) =>
  process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/** Il ponte acceso per questa cartella: { dir, sessionId } oppure null. */
export function ponteAcceso(cartella, base = cartellaPonte()) {
  let agenzie = [];
  try {
    agenzie = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return null;
  }
  for (const a of agenzie) {
    try {
      const dir = join(base, a.name);
      const p = JSON.parse(readFileSync(join(dir, 'ponte.json'), 'utf8'));
      if (typeof p.folder === 'string' && typeof p.sessionId === 'string' && /^[0-9a-fA-F-]{8,64}$/.test(p.sessionId))
        if (stessa(p.folder, cartella)) return { dir, sessionId: p.sessionId };
    } catch {
      /* quell'agenzia non ha il ponte acceso */
    }
  }
  return null;
}

let conta = 0;

/** Scrive un evento in modo atomico (nome temporaneo, poi rinomina): il computer non legge mai un file a metà. */
export function scriviEvento(ponte, voce) {
  const dir = join(ponte.dir, 'eventi', ponte.sessionId);
  mkdirSync(dir, { recursive: true });
  if (readdirSync(dir).length >= MASSIMO_IN_ATTESA) return null;
  const nome =
    String(Date.now()).padStart(15, '0') + '-' + String(process.pid).padStart(7, '0') + '-' + String(conta++).padStart(4, '0') +
    '-' + Math.random().toString(36).slice(2, 7);
  const temporaneo = join(dir, nome + '.tmp');
  writeFileSync(temporaneo, JSON.stringify(voce), { mode: 0o600 });
  renameSync(temporaneo, join(dir, nome + '.json'));
  return nome + '.json';
}

/** Messaggi che Claude Code o gli altri agenti infilano nella conversazione: non li ha scritti la persona. */
const DI_SISTEMA = /^\s*<(task-notification|teammate-message|agent-message|cross-session-message|system-reminder|local-command|command-)/;

const testo = (v) => (typeof v === 'string' && v.trim() ? v.slice(0, TESTO_SU_DISCO) : null);

/** L'evento di un hook ridotto a ciò che serve (null = da non inoltrare). Mai gli input degli strumenti. */
export function voceDa(evento, adesso = new Date()) {
  const nome = evento?.hook_event_name;
  const sottoagente = typeof evento?.agent_id === 'string' && evento.agent_id !== '';
  if (typeof evento?.session_id !== 'string') return null;
  const voce = {
    v: 1,
    at: adesso.toISOString(),
    evento: nome,
    claude: evento.session_id.slice(0, 80),
    agente: !sottoagente && typeof evento.agent_type === 'string' ? evento.agent_type.slice(0, 80) : null,
  };
  if (nome === 'SessionStart') return { ...voce, origine: String(evento.source ?? '') };
  if (nome === 'PreToolUse')
    return typeof evento.tool_name === 'string' ? { ...voce, strumento: evento.tool_name.slice(0, 120) } : null;
  if (sottoagente) return null;
  if (nome === 'UserPromptSubmit') {
    const t = testo(evento.prompt);
    return t && !DI_SISTEMA.test(t) ? { ...voce, testo: t } : null;
  }
  if (nome === 'Stop') return { ...voce, testo: testo(evento.last_assistant_message) };
  if (nome === 'Notification') return { ...voce, tipo: String(evento.notification_type ?? '') };
  if (nome === 'SessionEnd') return { ...voce, motivo: String(evento.reason ?? '') };
  return null;
}

/** Un evento dall'inizio alla fine (usato dall'hook). */
export function inoltra(evento, env = process.env) {
  const cartella = env.CLAUDE_PROJECT_DIR || evento?.cwd;
  if (typeof cartella !== 'string' || !cartella) return null;
  const ponte = ponteAcceso(cartella, cartellaPonte(env));
  if (!ponte) return null;
  const voce = voceDa(evento);
  return voce ? scriviEvento(ponte, voce) : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    inoltra(JSON.parse(readFileSync(0, 'utf8')));
  } catch {
    /* il ponte non ferma mai il lavoro */
  }
}
`;

/** Testo di `ponte.mjs`. */
export function renderPonte(avviso: string): string {
  return `// ${avviso}\n// Ponte di HQ Light verso HQ Lab: scrive gli eventi solo quando il computer di HQ Lab lo accende per questa cartella.\n${CODICE}`;
}

/** Gli eventi che il ponte ascolta. */
export const EVENTI_PONTE = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'Notification',
  'Stop',
  'SessionEnd',
] as const;

/**
 * Aggiunge il ponte agli hook già presenti in `settings.json` (dopo quelli che ci sono). Asincrono e senza
 * `onFailure`: se non parte, il lavoro continua.
 */
export function conPonte(hooks: Record<string, unknown[]>): Record<string, unknown[]> {
  const ponte = {
    hooks: [
      {
        type: 'command',
        command: 'node',
        args: [`${'$'}{CLAUDE_PROJECT_DIR}/.claude/hooks/ponte.mjs`],
        timeout: 10,
        async: true,
      },
    ],
  };
  const out: Record<string, unknown[]> = { ...hooks };
  for (const evento of EVENTI_PONTE) out[evento] = [...(out[evento] ?? []), ponte];
  return out;
}
