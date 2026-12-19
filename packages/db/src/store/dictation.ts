import type { DictationRepository, DictationState } from '@hq/core';
import { z } from 'zod';
import type { Gateway } from './gateway.ts';
import { HqStoreError } from './gateway.ts';

/**
 * Dettature dall'app (decisioni 177-179, migrazione `20261219002400_dettatura.sql`): RPC con la sessione di chi chiama
 * (la persona che detta; il computer che trascrive per la consegna). Ogni regola di ruolo è nel DB.
 */
const Started = z.object({
  status: z.enum(['ok', 'no_transcriber', 'rate_limited']),
  jobId: z.string().nullable(),
});
const State = z.object({
  id: z.string(),
  status: z.enum(['transcribing', 'done', 'failed']),
  text: z.string().nullable(),
  error: z.string().nullable(),
  storagePath: z.string().nullable(),
});

const stateOf = (r: unknown): DictationState | null => (r == null ? null : State.parse(r));

export function createDictationRepository(g: Gateway): DictationRepository {
  return {
    async start(input) {
      const r = await g.rpc(
        'start_dictation',
        {
          p_user_id: input.userId,
          p_workspace_id: input.workspaceId,
          p_dictation_id: input.dictationId,
          p_storage_path: input.storagePath,
          p_mime_type: input.mimeType,
          p_duration_seconds: input.durationSeconds,
        },
        'scalar',
      );
      if (!r || typeof r !== 'object')
        throw new HqStoreError('dettatura: risposta inattesa dal database', 'P0002');
      return Started.parse(r);
    },
    async stale() {
      const r = await g.rpc('dictation_stale', {}, 'scalar');
      return z.array(z.object({ id: z.string(), storagePath: z.string() })).parse(r ?? []);
    },
    async purge(ids) {
      const r = await g.rpc('dictation_purge', { p_ids: ids }, 'scalar', {
        casts: { p_ids: 'uuid[]' },
      });
      return typeof r === 'number' ? r : 0;
    },
    async take(dictationId) {
      return stateOf(await g.rpc('take_dictation', { p_dictation_id: dictationId }, 'scalar'));
    },
    async cancel(dictationId) {
      return stateOf(await g.rpc('cancel_dictation', { p_dictation_id: dictationId }, 'scalar'));
    },
    async submitTranscript(jobId, deviceId, result) {
      await g.rpc(
        'submit_dictation_transcript',
        { p_job_id: jobId, p_device_id: deviceId, p_result: result },
        'scalar',
        { json: ['p_result'] },
      );
    },
  };
}
