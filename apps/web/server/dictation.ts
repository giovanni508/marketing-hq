import { randomUUID } from 'node:crypto';
import {
  checkDictationAudio,
  cleanDictatedText,
  DICTATION_MAX_SECONDS,
  DICTATION_NEEDS_WHISPER,
  DICTATION_SIMULATED_TEXT,
  type Id,
  type MemberRole,
} from '@hq/core';
import { createDictationRepository, f, type Gateway } from '@hq/db/supabase';
import {
  DataError,
  type DictationAvailability,
  type DictationInput,
  type DictationPoll,
  type DictationStart,
} from '../src/data/types.ts';

/**
 * Ciò che la dettatura chiede al processo: il trascrittore (`kind: 'fake'` = simulazione), l'archivio dell'audio e un
 * gateway; `null` è il ruolo di servizio (RPC di avvio e pulizia). Solo il runtime simulato (o un computer) lo ha.
 */
export interface DictationRuntime {
  readonly transcriber: { readonly kind?: string } | null;
  gateway(userId: string | null): Gateway;
  readonly audio: {
    put(input: {
      workspaceId: string;
      proposalId: string;
      audio: Uint8Array;
      mimeType: string;
    }): Promise<{ path: string }>;
    remove(path: string): Promise<void>;
  };
}

/**
 * Dettatura dall'app (decisioni 177-179). Il vocale segue il percorso di quelli di Telegram: audio nello Storage
 * (qui in memoria), job `transcription` per un computer con la capacità `transcriber`, whisper.cpp in locale. Il testo
 * torna a chi ha parlato e finisce solo nella casella, da rileggere: non parte mai nulla da qui.
 */

const VIEWER = 'Il ruolo Viewer non può dare ordini.';
export const SIMULATED_NOTE =
  'Simulazione: l\u2019audio non viene ascoltato né trascritto e nella casella non compare nulla. Per dettare davvero serve whisper.cpp.';
/** Prefisso del percorso dell'audio: separato da quello dei vocali di Telegram (stesso bucket, id leggibili dai membri). */
const PATH_PREFIX = 'dictation';

/**
 * Disponibilità: `fake` (solo simulazione, lo sa il processo) = simulazione; altrimenti serve un computer DELLA PERSONA
 * che dichiara `transcriber` ed è stato visto da meno di 2 minuti (in produzione il trascrittore non è del server).
 */
export async function dictationAvailability(
  rt: DictationRuntime,
  userId: string,
  ws: Id,
  role: MemberRole,
): Promise<DictationAvailability> {
  const off = (reason: string): DictationAvailability => ({
    state: 'off',
    reason,
    maxSeconds: DICTATION_MAX_SECONDS,
  });
  if (role === 'viewer') return off(VIEWER);
  if (rt.transcriber?.kind === 'fake')
    return { state: 'simulated', reason: SIMULATED_NOTE, maxSeconds: DICTATION_MAX_SECONDS };
  const mine = await rt
    .gateway(null)
    .select('devices', { where: [f.eq('workspace_id', ws), f.eq('user_id', userId)] });
  const fresh = Date.now() - 120_000;
  const ready = mine.some(
    (d) =>
      Array.isArray(d.capabilities) &&
      (d.capabilities as string[]).includes('transcriber') &&
      new Date(d.last_seen_at as string | Date).getTime() > fresh,
  );
  return ready
    ? { state: 'ready', reason: null, maxSeconds: DICTATION_MAX_SECONDS }
    : off(DICTATION_NEEDS_WHISPER);
}

const decodeBase64 = (s: string): Uint8Array => {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0)
    throw new DataError('invalid', 'Audio non valido.');
  return new Uint8Array(Buffer.from(s, 'base64'));
};

export async function startDictation(
  rt: DictationRuntime,
  userId: string,
  ws: Id,
  role: MemberRole,
  input: DictationInput,
): Promise<DictationStart> {
  if (role === 'viewer') throw new DataError('forbidden', VIEWER);
  const audio = decodeBase64(input.audioBase64);
  const check = checkDictationAudio({ audio, mimeType: input.mimeType, durationSeconds: input.seconds });
  if (!check.ok) throw new DataError('invalid', check.message);
  // il trascrittore finto non ascolta e non inventa il testo di un microfono vero: dice che è una simulazione
  // (l'interfaccia non manda nemmeno l'audio: questo è solo il rifiuto sicuro di una richiesta diretta)
  if (rt.transcriber?.kind === 'fake')
    return { kind: 'simulated', text: DICTATION_SIMULATED_TEXT, note: SIMULATED_NOTE };

  // id e percorso li genera SOLO il server; la RPC è del ruolo di servizio e riceve la persona da qui
  const repo = createDictationRepository(rt.gateway(null));
  const audioStore = rt.audio;
  const id = randomUUID();
  const { path } = await audioStore.put({
    workspaceId: `${PATH_PREFIX}/${ws}`,
    proposalId: id,
    audio,
    mimeType: check.mimeType,
  });
  try {
    if (!path.startsWith(`${PATH_PREFIX}/${ws}/${id}.`))
      throw new DataError('offline', 'Percorso audio inatteso.');
    const r = await repo.start({
      userId,
      workspaceId: ws,
      dictationId: id,
      storagePath: path,
      mimeType: check.mimeType,
      durationSeconds: Math.min(DICTATION_MAX_SECONDS, Math.max(1, Math.ceil(input.seconds))),
    });
    if (r.status !== 'ok') {
      await audioStore.remove(path);
      throw new DataError(
        'blocked',
        r.status === 'no_transcriber'
          ? DICTATION_NEEDS_WHISPER
          : 'Troppe dettature di fila: riprova tra poco.',
      );
    }
  } catch (e) {
    await audioStore.remove(path).catch(() => undefined);
    throw e;
  }
  return { kind: 'started', dictationId: id };
}

/**
 * Pulizia periodica: righe di dettature vecchie di oltre 10 minuti (browser chiuso, computer caduto). Prima si
 * cancella l'audio, poi la riga: se la cancellazione dell'audio fallisce la riga resta e si riprova al giro dopo.
 */
export async function sweepDictations(
  gateway: DictationRuntime['gateway'],
  audio: { remove(path: string): Promise<void> },
): Promise<number> {
  const repo = createDictationRepository(gateway(null));
  const done: string[] = [];
  for (const row of await repo.stale()) {
    try {
      await audio.remove(row.storagePath);
      done.push(row.id);
    } catch {
      /* si riprova al prossimo giro: mai una riga senza il suo audio cancellato */
    }
  }
  return done.length ? repo.purge(done) : 0;
}

/** Esito di una dettatura: si legge una volta sola; l'audio si cancella appena finita. */
export async function pollDictation(rt: DictationRuntime, userId: string, id: Id): Promise<DictationPoll> {
  const state = await createDictationRepository(rt.gateway(userId)).take(id);
  if (!state) return { status: 'failed', message: 'Dettatura non trovata o già ritirata: riprova.' };
  if (state.status === 'transcribing') return { status: 'transcribing' };
  if (state.storagePath) await rt.audio.remove(state.storagePath).catch(() => undefined);
  if (state.status === 'failed')
    return { status: 'failed', message: state.error ?? 'Non sono riuscito a trascrivere: riprova.' };
  // il testo è un dato: stesso controllo dei caratteri nascosti degli ordini di Telegram prima di mostrarlo
  const clean = cleanDictatedText(state.text ?? '');
  return clean.ok ? { status: 'done', text: clean.text } : { status: 'failed', message: clean.message };
}

export async function cancelDictation(rt: DictationRuntime, userId: string, id: Id): Promise<void> {
  const state = await createDictationRepository(rt.gateway(userId)).cancel(id);
  if (state?.storagePath) await rt.audio.remove(state.storagePath).catch(() => undefined);
}
