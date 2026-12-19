import type { JsonValue } from '../contracts/common.ts';
import type { TelegramRepository, VoiceAudioStore, VoiceTranscriber } from '../contracts/ports.ts';
import { TranscriptionJobPayload } from '../contracts/telegram.ts';
import { JobClosedByHandler, type JobHandler } from '../jobs/worker.ts';
import { DictationJobPayload, type DictationRepository } from './dictation.ts';
import { redactSecrets } from './render.ts';

/**
 * Gestore del job `transcription` per il worker del computer che ha la capacità `transcriber`.
 *
 * Il computer scarica l'audio con la sua sessione (Storage privato), lo trascrive in LOCALE e consegna il testo con
 * `submit_telegram_transcript` (solo chi tiene il job): il testo diventa una proposta da confermare con Vai, mai un
 * ordine. Non riceve né usa mai il token del bot. Nessun servizio a pagamento.
 *
 * La consegna chiude il job lato DB (riuscito o fallito): il worker non deve chiuderlo una seconda volta
 * (`JobClosedByHandler`).
 */
export function createTranscriptionHandler(deps: {
  repo: Pick<TelegramRepository, 'submitTranscript'>;
  audio: Pick<VoiceAudioStore, 'get'> & Partial<Pick<VoiceAudioStore, 'remove'>>;
  transcriber: VoiceTranscriber;
  /**
   * Dettatura dall'app: stesso job `transcription`, ma il testo torna alla persona e non diventa una proposta.
   * Obbligatorio: un computer con `transcriber` prende anche le dettature, e senza gestore le farebbe fallire.
   */
  dictation: Pick<DictationRepository, 'submitTranscript'>;
}): JobHandler {
  return async (job, ctx): Promise<JsonValue | undefined> => {
    const dictated = DictationJobPayload.safeParse(job.payload);
    if (dictated.success) {
      return runDictation(deps, deps.dictation, dictated.data, job.id, ctx);
    }
    const payload = TranscriptionJobPayload.safeParse(job.payload);
    if (!payload.success) {
      await deliverFailure(deps, job.id, ctx.deviceId, 'job di trascrizione malformato');
      throw new JobClosedByHandler('job di trascrizione malformato');
    }
    let text: string;
    try {
      if (!(await deps.transcriber.available()))
        throw new Error('trascrittore non disponibile su questo computer');
      const audio = await deps.audio.get(payload.data.storagePath);
      if (ctx.signal.aborted) throw new Error('trascrizione interrotta');
      const out = await deps.transcriber.transcribe(
        {
          audio,
          mimeType: payload.data.mimeType,
          durationSeconds: payload.data.durationSeconds,
          language: payload.data.language,
        },
        ctx.signal,
      );
      text = out.text.trim();
    } catch (e) {
      // lease perso o Stop: il job torna in coda da solo, non si consegna un fallimento
      if (ctx.signal.aborted) throw e;
      await deliverFailure(deps, job.id, ctx.deviceId, (e as Error).message);
      throw new JobClosedByHandler('trascrizione non riuscita');
    }
    // testo vuoto o oltre il limite: lo decide `submit_telegram_transcript` (avvisa il gruppo)
    await deps.repo.submitTranscript(
      job.id,
      ctx.deviceId,
      text ? { ok: true, text } : { ok: false, error: 'vuota' },
    );
    throw new JobClosedByHandler('trascrizione consegnata');
  };
}

async function deliverFailure(
  deps: { repo: Pick<TelegramRepository, 'submitTranscript'> },
  jobId: string,
  deviceId: string,
  message: string,
): Promise<void> {
  await deps.repo.submitTranscript(jobId, deviceId, {
    ok: false,
    error: redactSecrets(message).slice(0, 300) || 'trascrizione non riuscita',
  });
}

/**
 * Dettatura: stessa conversione e stesso trascrittore dei vocali di Telegram. L'audio si cancella (se il computer può)
 * appena finito, riuscito o no; il server fidato lo cancella comunque alla consegna.
 */
async function runDictation(
  deps: {
    audio: Pick<VoiceAudioStore, 'get'> & Partial<Pick<VoiceAudioStore, 'remove'>>;
    transcriber: VoiceTranscriber;
  },
  sink: Pick<DictationRepository, 'submitTranscript'>,
  payload: DictationJobPayload,
  jobId: string,
  ctx: { deviceId: string; signal: AbortSignal },
): Promise<never> {
  let text: string;
  try {
    if (!(await deps.transcriber.available()))
      throw new Error('trascrittore non disponibile su questo computer');
    const audio = await deps.audio.get(payload.storagePath);
    if (ctx.signal.aborted) throw new Error('trascrizione interrotta');
    const out = await deps.transcriber.transcribe(
      {
        audio,
        mimeType: payload.mimeType,
        durationSeconds: payload.durationSeconds,
        language: payload.language,
      },
      ctx.signal,
    );
    text = out.text.trim();
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    await sink.submitTranscript(jobId, ctx.deviceId, {
      ok: false,
      error: redactSecrets((e as Error).message).slice(0, 300) || 'trascrizione non riuscita',
    });
    await deps.audio.remove?.(payload.storagePath).catch(() => undefined);
    throw new JobClosedByHandler('trascrizione non riuscita');
  }
  await sink.submitTranscript(jobId, ctx.deviceId, text ? { ok: true, text } : { ok: false, error: 'vuota' });
  await deps.audio.remove?.(payload.storagePath).catch(() => undefined);
  throw new JobClosedByHandler('trascrizione consegnata');
}
