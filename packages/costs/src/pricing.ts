import type { SpendPricer } from '@hq/core';
import raw from '../data/pricelist.json' with { type: 'json' };

export type GenerationKind = 'image' | 'video' | 'audio' | 'speech' | 'message';
export type PriceUnit = 'generation' | 'second' | 'minute' | '1k_chars' | 'credit' | 'message';

export interface PriceEntry {
  service: string;
  /** "*" = vale per tutti i modelli del servizio (es. prezzo del credito Higgsfield). */
  model: string;
  kind: GenerationKind | 'credit';
  unit: PriceUnit;
  priceUsd: number;
  minimumUnits?: number;
  /** Secondi compresi nel prezzo di una generazione video: oltre, il costo si stima in proporzione. */
  includedSeconds?: number;
  source: string;
  /** false = copiato da una pagina pubblica, non confermato: la stima si marca "da verificare". */
  verified: boolean;
  notes?: string;
}

export interface PriceList {
  version: number;
  retrievedAt: string;
  note: string;
  usdToEur: { value: number; verified: boolean; note: string };
  entries: PriceEntry[];
}

export const PRICE_LIST: PriceList = raw as PriceList;

export interface GenerationRequest {
  service: string;
  model: string;
  kind: GenerationKind;
  /** Numero di generazioni (default 1). */
  count?: number;
  /** Per i video a minuti/secondi. */
  durationSeconds?: number;
  /** Per il parlato. */
  characters?: number;
  /** Crediti già stimati dal connettore (Higgsfield). */
  credits?: number;
}

export interface CostEstimate {
  /** null = non stimabile: serve sempre conferma. */
  costEur: number | null;
  units: number;
  unit: PriceUnit | null;
  /** Dettaglio leggibile, es. "2 × 0,03 USD × 0,95". */
  breakdown: string;
  /** La stima poggia su prezzi non confermati. */
  needsVerification: boolean;
  source: string | null;
  /** Tipo della voce di listino usata (es. "video"): vale anche se la richiesta dichiara un altro tipo. */
  listedKind: PriceEntry['kind'] | null;
  reason?: string;
}

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
const fmt = (n: number) => String(n).replace('.', ',');

export function findPrice(
  service: string,
  model: string,
  list: PriceList = PRICE_LIST,
): PriceEntry | undefined {
  const m = model.trim().toLowerCase();
  const s = service.trim().toLowerCase();
  return (
    list.entries.find((e) => e.service === s && e.model.toLowerCase() === m) ??
    list.entries.find((e) => e.service === s && e.model === '*')
  );
}

function unknown(reason: string): CostEstimate {
  return {
    costEur: null,
    units: 0,
    unit: null,
    breakdown: reason,
    needsVerification: true,
    source: null,
    listedKind: null,
    reason,
  };
}

/** Quantità facoltativa valida: assente, oppure un numero finito e non negativo. */
const validQty = (v: number | undefined) => v === undefined || (Number.isFinite(v) && v >= 0);

/** Stima il costo di una generazione prima di lanciarla. Senza prezzo noto restituisce `costEur: null`. */
export function estimateCost(req: GenerationRequest, list: PriceList = PRICE_LIST): CostEstimate {
  const entry = findPrice(req.service, req.model, list);
  if (!entry) return unknown(`modello ${req.service}/${req.model} non presente nel listino`);
  if (![req.count, req.durationSeconds, req.characters, req.credits].every(validQty))
    return { ...unknown('quantità della richiesta non valide'), listedKind: entry.kind };
  const count = Math.max(1, req.count ?? 1);
  let units: number;
  let unit: PriceUnit = entry.unit;
  switch (entry.unit) {
    case 'generation':
    case 'message':
      units =
        count *
        (entry.includedSeconds && req.durationSeconds
          ? Math.max(1, req.durationSeconds / entry.includedSeconds)
          : 1);
      break;
    case 'second':
      if (req.durationSeconds == null) return unknown('manca la durata');
      units = req.durationSeconds * count;
      break;
    case 'minute':
      if (req.durationSeconds == null) return unknown('manca la durata');
      units = Math.max(entry.minimumUnits ?? 0, req.durationSeconds / 60) * count;
      break;
    case '1k_chars':
      if (req.characters == null) return unknown('manca il numero di caratteri');
      units = (req.characters / 1000) * count;
      break;
    case 'credit':
      if (req.credits == null)
        return unknown(
          'i crediti per questa generazione non sono nel listino: chiedi la stima al connettore',
        );
      units = req.credits * count;
      unit = 'credit';
      break;
  }
  const costEur = round4(units * entry.priceUsd * list.usdToEur.value);
  return {
    costEur,
    units: round4(units),
    unit,
    breakdown: `${fmt(round4(units))} ${unit} × ${fmt(entry.priceUsd)} USD × ${fmt(list.usdToEur.value)} (cambio)`,
    needsVerification: !entry.verified || !list.usdToEur.verified,
    source: entry.source,
    listedKind: entry.kind,
  };
}

/**
 * Listino per il controllo delle bozze di spesa del core (`SpendPricer`): ricalcola il costo da modello e quantità.
 * `eur: null` se il modello non è nel listino o è a crediti (Higgsfield): la stima è sconosciuta e serve la conferma
 * del Capo.
 */
export const listinoSpendPricer: SpendPricer = (q) => {
  const est = estimateCost({
    service: q.service,
    model: q.model,
    kind: q.kind,
    ...(q.count !== undefined ? { count: q.count } : {}),
    ...(q.durationSeconds !== undefined ? { durationSeconds: q.durationSeconds } : {}),
    ...(q.characters !== undefined ? { characters: q.characters } : {}),
  });
  return { eur: est.costEur, unverified: est.needsVerification };
};
