import type { TelegramPersonActions } from '@hq/core';

/**
 * COSA MANCA (docs/TELEGRAM.md §9, "Produzione: stato"): agire COME la persona (lanciare Zeno con `orderToFury`,
 * decidere una bozza con `decideDraft`, accendere Zeno per il cliente con `enableAgentForClient`) richiede in Deno una
 * connessione Postgres diretta (`SUPABASE_DB_URL`) con `set local role authenticated` e i claim della persona, i
 * manifest degli agenti impacchettati e l'`AgentLauncher` del core con uno `HqStore` su quella connessione. Non c'è
 * ancora.
 *
 * Finché manca, il bot in produzione collega persone e gruppi, riceve ordini e vocali, mostra la proposta e consuma
 * il tocco su [Vai] ma NON lancia nulla: la proposta diventa "Non partito" con questo motivo, e le bozze non si
 * approvano da Telegram (l'app resta l'unico posto dove si decide). È la direzione sicura: nessun potere in più.
 */
const REASON = 'Da Telegram, in produzione, questa azione non è ancora attiva: fallo dall’app.';

export const personActionsNotWired: TelegramPersonActions = {
  async orderToFury() {
    return { ok: false, reason: REASON };
  },
  async decideDraft() {
    return { ok: false, reason: REASON };
  },
  // [Accendi Zeno] (decisione 204): stessa cosa, Zeno si accende dall'app; il pulsante resta valido per chi lo farà
  async enableAgentForClient() {
    return { ok: false, reason: REASON };
  },
};
