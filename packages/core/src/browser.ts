/**
 * Punto di ingresso per il browser: solo moduli senza dipendenze da Node (`node:*`).
 * L'interfaccia (`apps/web`) importa da qui e mai da `@hq/core`: la radice del pacchetto esporta anche
 * executor, registry e runner (child_process, fs, crypto), che nel bundle client di Next.js non si risolvono.
 * Si possono aggiungere altri moduli puri (es. gate e collab del backend); il test `browser.test.ts` lo verifica.
 * La chat (`ChatService`, narratore, ripulitura, menzioni) è pura: la UI la usa da qui.
 */
export * from './accounts/index.ts';
export * from './catalog/index.ts';
export * from './chat/index.ts';
export * from './clients/index.ts';
export * from './contracts/index.ts';
export * from './defaults/index.ts';
export * from './diff/index.ts';
export { isClaudeLimitText } from './executor/limit.ts';
export * from './guard/browser-rules.ts';
// da quale bozza approvata parte un lavoro (decisione 552)
export * from './jobs/after-approval.ts';
// il piano di ogni cliente (decisione 585)
export { isClientKnown } from './jobs/automation-state.ts';
// orario di un lavoro automatico, con l'ora del briefing scelta dall'agenzia (decisione 551)
export * from './jobs/schedule-spec.ts';
// immagini e video generati dopo l'ok: piano ed esito della bozza (decisione 554)
export * from './media/index.ts';
export * from './push/endpoint.ts';
export * from './push/paths.ts';
export * from './push/types.ts';
// ricerca attiva del cliente: cosa si è trovato e cosa diventa ciò che si conferma (decisione 582)
export * from './research/index.ts';
export * from './runner/drive-records.ts';
// testo dal vivo e della consegna: funzioni pure (Officina, decisione 507)
export * from './runner/live-delivery.ts';
export * from './runner/public-event.ts';
export * from './runner/sms.ts';
export * from './runner/station.ts';
export * from './runner/web-research.ts';
export * from './social/client-plan.ts';
// mese del piano editoriale: la stessa regola di chi lancia (decisione 541)
export * from './social/flow.ts';
// un post con il pianificatore social di GoHighLevel (decisione 562)
export * from './social/ghl-post.ts';
// il mese di social di un cliente (decisioni 564 e 566)
export * from './social/month.ts';
export * from './social/month-view.ts';
// il post è uscito davvero? (decisione 569)
export * from './social/outcome.ts';
// chi scrive il piano editoriale, e quando lo si sta chiedendo (decisione 586)
export * from './social/plan-request.ts';
export * from './social/planner-post.ts';
export * from './style/index.ts';
// stipendi finti e risparmio del mese (decisione 583)
export * from './team/index.ts';
export * from './text.ts';
