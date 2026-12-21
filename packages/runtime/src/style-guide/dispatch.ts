import { type JobHandler, STYLE_JOB_MODE } from '@hq/core';

/**
 * La guida di stile usa il tipo di job `history_import` con `payload.mode = 'stile'` (decisione 432: nessun tipo nuovo,
 * nessun contratto cambiato). Questo gestore smista: la guida a `style`, tutto il resto all'import dello storico. Senza
 * gestore della guida il job fallisce con un messaggio chiaro (il trigger del DB chiude la preparazione in errore).
 */
export function withStyleGuide(history: JobHandler, style: JobHandler | null): JobHandler {
  return async (job, ctx) => {
    if (job.payload.mode !== STYLE_JOB_MODE) return history(job, ctx);
    if (!style) throw new Error('questo computer non sa ancora preparare la guida di stile: aggiorna HQ Lab');
    return style(job, ctx);
  };
}
