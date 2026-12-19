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
import { createDictationRepository } from '@hq/db';
import {
  DataError,
  type DictationAvailability,
  type DictationInput,
  type DictationPoll,
  type DictationStart,
} from '../src/data/types.ts';
import type { Runtime } from './runtime.ts';
import { transcriberIsOnline } from './telegram/sim-phone.ts';

/**
 * Dettatura dall'app (decisioni 177-179). Il vocale segue il percorso di quelli di Telegram: audio nello Storage
 * (qui in memoria), job `transcription` per un computer con la capacità `transcriber`, whisper.cpp in locale. Il testo
 * torna a chi ha parlato e finisce solo nella casella, da rileggere: non parte mai nulla da qui.
 */

const VIEWER = 'Il ruolo Viewer non può dare ordini.';
export const SIMULATED_NOTE =
  'Simulazione: l\u2019audio non è stato ascoltato, questo è un testo d\u2019esempio. Per dettare davvero serve whisper.cpp.';
const NO_COMPUTER =
  'Nessun computer con whisper.cpp è acceso in questo momento: scrivi l\u2019ordine a mano.';

export async function dictationAvailability(
  rt: Runtime,
  ws: Id,
  role: MemberRole,
): Promise<DictationAvailability> {
  const off = (reason: string): DictationAvailability => ({
    state: 'off',
    reason,
    maxSeconds: DICTATION_MAX_SECONDS,
  });
  if (role === 'viewer') return off(VIEWER);
  const t = rt.transcriber;
  if (!t) return off(DICTATION_NEEDS_WHISPER);
  if (t.kind === 'fake')
    return { state: 'simulated', reason: SIMULATED_NOTE, maxSeconds: DICTATION_MAX_SECONDS };
  if (!(await t.available().catch(() => false))) return off(DICTATION_NEEDS_WHISPER);
  if (!(await transcriberIsOnline(rt.gateway(null), ws, new Date()))) return off(NO_COMPUTER);
  return { state: 'ready', reason: null, maxSeconds: DICTATION_MAX_SECONDS };
}

const decodeBase64 = (s: string): Uint8Array => {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0)
    throw new DataError('invalid', 'Audio non valido.');
  return new Uint8Array(Buffer.from(s, 'base64'));
};

export async function startDictation(
  rt: Runtime,
  userId: string,
  ws: Id,
  role: MemberRole,
  input: DictationInput,
): Promise<DictationStart> {
  if (role === 'viewer') throw new DataError('forbidden', VIEWER);
  const t = rt.transcriber;
  if (!t) throw new DataError('blocked', DICTATION_NEEDS_WHISPER);
  const audio = decodeBase64(input.audioBase64);
  const check = checkDictationAudio({ audio, mimeType: input.mimeType, durationSeconds: input.seconds });
  if (!check.ok) throw new DataError('invalid', check.message);
  // il trascrittore finto non ascolta e non inventa il testo di un microfono vero: dice che è una simulazione
  if (t.kind === 'fake') return { kind: 'simulated', text: DICTATION_SIMULATED_TEXT, note: SIMULATED_NOTE };
  if (!(await t.available().catch(() => false))) throw new DataError('blocked', DICTATION_NEEDS_WHISPER);

  const repo = createDictationRepository(rt.gateway(userId));
  const audioStore = rt.telegram.audio;
  const id = randomUUID();
  const { path } = await audioStore.put({
    workspaceId: ws,
    proposalId: id,
    audio,
    mimeType: check.mimeType,
  });
  try {
    const r = await repo.start({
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
        r.status === 'no_transcriber' ? NO_COMPUTER : 'Troppe dettature di fila: riprova tra poco.',
      );
    }
  } catch (e) {
    await audioStore.remove(path).catch(() => undefined);
    throw e;
  }
  return { kind: 'started', dictationId: id };
}

/** Esito di una dettatura: si legge una volta sola; l'audio si cancella appena finita. */
export async function pollDictation(rt: Runtime, userId: string, id: Id): Promise<DictationPoll> {
  const state = await createDictationRepository(rt.gateway(userId)).take(id);
  if (!state) return { status: 'failed', message: 'Dettatura non trovata o già ritirata: riprova.' };
  if (state.status === 'transcribing') return { status: 'transcribing' };
  if (state.storagePath) await rt.telegram.audio.remove(state.storagePath).catch(() => undefined);
  if (state.status === 'failed')
    return { status: 'failed', message: state.error ?? 'Non sono riuscito a trascrivere: riprova.' };
  // il testo è un dato: stesso controllo dei caratteri nascosti degli ordini di Telegram prima di mostrarlo
  const clean = cleanDictatedText(state.text ?? '');
  return clean.ok ? { status: 'done', text: clean.text } : { status: 'failed', message: clean.message };
}

export async function cancelDictation(rt: Runtime, userId: string, id: Id): Promise<void> {
  const state = await createDictationRepository(rt.gateway(userId)).cancel(id);
  if (state?.storagePath) await rt.telegram.audio.remove(state.storagePath).catch(() => undefined);
}
