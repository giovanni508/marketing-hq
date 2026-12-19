import type { SpendPolicyInput as CoreSpendInput, SpendPolicy, SpendPolicyDecision } from '@hq/core';
import type { CostEstimate, GenerationKind } from './pricing.ts';

/** Margine sulle stime non confermate quando si confrontano con il tetto (meglio sovrastimare). */
export const UNVERIFIED_MARGIN = 1.25;
/** Quota del tetto oltre la quale scatta l'avviso. */
export const ALERT_WARNING_RATIO = 0.8;

export type SpendMode = 'autonomous' | 'confirm';

export interface SpendPolicyInput {
  kind: GenerationKind;
  estimate: CostEstimate;
  /** Tetto mensile unico del workspace (default 0). */
  workspaceCapEur: number;
  /** Già speso nel mese da tutte le persone sull'account dell'agenzia. */
  spentThisMonthEur: number;
  /** Tetto per run dal manifest dell'agente (`cost.maxPerRunEur`). */
  maxPerRunEur?: number | null;
  /** Spesa già fatta in questa run. */
  spentInRunEur?: number;
  /** Tetto mensile del cliente, se la run ne ha uno da far valere (0 = sempre conferma). */
  clientCapEur?: number | null;
  spentThisMonthClientEur?: number;
}

export interface SpendDecision {
  mode: SpendMode;
  /** Motivi in italiano, mostrati accanto all'importo nella richiesta di conferma. */
  reasons: string[];
  /** L'importo supererebbe il tetto del workspace (o del cliente). */
  exceedsCap: boolean;
  /** Stima pronta per il confronto (con margine se non confermata); null se non stimabile. */
  comparedEur: number | null;
}

/**
 * Regole di spesa (PROMPT-FASE1, "Regole che valgono sempre"):
 * - con tetto a 0 € ogni generazione chiede conferma, mostrando il costo;
 * - le immagini (e l'audio) partono in autonomia solo se la stima è nota e sta entro il tetto mensile
 *   rimasto, entro il tetto della run e, se impostato, entro quello del cliente;
 * - i video chiedono sempre conferma;
 * - senza stima nota, o con stima a 0 €, si chiede conferma.
 * Una conferma non cancella il tetto: se lo si supera, `exceedsCap` lo segnala (la bozza di spesa la approva il Capo).
 */
export function decideSpend(input: SpendPolicyInput): SpendDecision {
  const reasons: string[] = [];
  const est = input.estimate;
  // un importo non numerico o negativo vale come "non stimabile" (meglio chiedere che spendere)
  const compared =
    est.costEur == null || !Number.isFinite(est.costEur) || est.costEur < 0
      ? null
      : Math.round(est.costEur * (est.needsVerification ? UNVERIFIED_MARGIN : 1) * 10_000) / 10_000;
  // un tetto mancante o non valido vale come 0 €
  const workspaceCapEur = Number.isFinite(input.workspaceCapEur) ? input.workspaceCapEur : 0;
  const spentThisMonthEur = Number.isFinite(input.spentThisMonthEur) ? input.spentThisMonthEur : Infinity;

  // video se lo dice la richiesta o il listino (una richiesta "image" su un modello video resta un video)
  if (input.kind === 'video' || est.listedKind === 'video') reasons.push('i video chiedono sempre conferma');
  if (workspaceCapEur <= 0) reasons.push('tetto mensile a 0 €: ogni generazione chiede conferma');
  if (compared == null) reasons.push(`costo non stimabile${est.reason ? ` (${est.reason})` : ''}`);
  else if (compared <= 0) reasons.push('stima a 0 €: un costo nullo va confermato a mano');
  if (input.clientCapEur != null && input.clientCapEur <= 0)
    reasons.push('tetto del cliente a 0 €: serve conferma');

  let exceedsCap = false;
  if (compared != null && workspaceCapEur > 0) {
    const after = spentThisMonthEur + compared;
    if (after > workspaceCapEur) {
      exceedsCap = true;
      reasons.push(`supererebbe il tetto mensile (${fmt(after)} € su ${fmt(workspaceCapEur)} €)`);
    }
  }
  if (compared != null && input.clientCapEur != null && input.clientCapEur > 0) {
    const after = (input.spentThisMonthClientEur ?? 0) + compared;
    if (after > input.clientCapEur) {
      exceedsCap = true;
      reasons.push(`supererebbe il tetto del cliente (${fmt(after)} € su ${fmt(input.clientCapEur)} €)`);
    }
  }
  if (compared != null && input.maxPerRunEur != null) {
    const after = (input.spentInRunEur ?? 0) + compared;
    if (after > input.maxPerRunEur)
      reasons.push(`supererebbe il tetto della run (${fmt(after)} € su ${fmt(input.maxPerRunEur)} €)`);
  }
  return {
    mode: reasons.length === 0 ? 'autonomous' : 'confirm',
    reasons,
    exceedsCap,
    comparedEur: compared,
  };
}

/**
 * La regola di spesa del progetto nella forma della porta `SpendPolicy` del core: l'`ActionGate` la riceve
 * come dipendenza, così gate e registro costi decidono con la stessa funzione.
 */
export const costsSpendPolicy: SpendPolicy = {
  decide(input: CoreSpendInput): SpendPolicyDecision {
    const kind: GenerationKind =
      input.kind === 'video' || input.kind === 'audio' || input.kind === 'speech' || input.kind === 'message'
        ? input.kind
        : 'image';
    const est = input.estimatedEur;
    const estimate: CostEstimate = {
      costEur: est,
      units: 1,
      unit: null,
      breakdown: est == null ? 'stima non disponibile' : `${est} €`,
      needsVerification: input.unverified ?? false,
      source: null,
      listedKind: input.kind === 'video' ? 'video' : null,
      ...(est == null ? { reason: 'stima non disponibile' } : {}),
    };
    return decideSpend({
      kind,
      estimate,
      workspaceCapEur: input.workspaceCapEur,
      spentThisMonthEur: input.spentThisMonthEur,
      maxPerRunEur: input.maxPerRunEur ?? null,
      spentInRunEur: input.spentInRunEur ?? 0,
      clientCapEur: input.clientCapEur ?? null,
      spentThisMonthClientEur: input.spentThisMonthClientEur ?? 0,
    });
  },
};

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
}
