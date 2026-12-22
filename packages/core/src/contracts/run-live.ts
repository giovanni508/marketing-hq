import { z } from 'zod';
import { Id, IsoDateTime, ModelPhase, Slug } from './common.ts';

/** Tetti del messaggio dal vivo: sta in un broadcast di Realtime e si mostra come testo semplice. */
export const RUN_LIVE_LIMITS = { text: 400, doing: 160, artifactName: 200, artifact: 60_000 } as const;

/** `attende`: Claude è occupato e riprova da solo. */
export const RunLiveState = z.enum(['ragiona', 'scrive', 'usa_strumento', 'attende']);
export type RunLiveState = z.infer<typeof RunLiveState>;

export const RunLiveArtifact = z.object({
  kind: z.enum(['html', 'testo']),
  name: z.string().max(RUN_LIVE_LIMITS.artifactName),
  content: z.string().max(RUN_LIVE_LIMITS.artifact),
  complete: z.boolean(),
});
export type RunLiveArtifact = z.infer<typeof RunLiveArtifact>;

/**
 * Cosa sta facendo una run in questo momento (Officina, decisione 503). È effimero: viaggia sul canale privato
 * dell'agenzia e non si salva mai. È testo non ancora controllato dal revisore e può mandarlo chiunque operi nel
 * workspace (decisione 110): si valida, si mostra come testo semplice e non è fonte di verità.
 */
export const RunLive = z.object({
  runId: Id,
  agentSlug: Slug,
  clientId: Id.nullable(),
  phase: ModelPhase,
  attempt: z.number().int().positive(),
  state: RunLiveState,
  /** Ultime parole di prosa della fase. */
  text: z.string().max(RUN_LIVE_LIMITS.text),
  /** Es. «sta scrivendo «Dieci sedute…»». */
  doing: z.string().max(RUN_LIVE_LIMITS.doing).nullable(),
  /** Caratteri scritti finora nella fase. */
  chars: z.number().int().nonnegative(),
  artifact: RunLiveArtifact.nullable(),
  at: IsoDateTime,
});
export type RunLive = z.infer<typeof RunLive>;
