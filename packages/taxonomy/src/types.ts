import type { SectorNode } from '@hq/core';

/** Ciò che si sa del cliente: bastano sito, descrizione e servizi (più, se ci sono, testi degli annunci attivi). */
export interface ClientProfile {
  name: string;
  website?: string | null;
  description?: string | null;
  services?: string[];
  /** Testo del sito (letto da Alfred con il web). */
  websiteText?: string | null;
  /** Testi degli annunci attivi. */
  adTexts?: string[];
}

export interface SectorScore {
  slug: string;
  /** 0-1. */
  confidence: number;
  isPrimary: boolean;
}

export interface SectorClassification {
  /** Il primo è il settore principale; gli altri sono secondari. Vuoto se non si riconosce nulla. */
  sectors: SectorScore[];
  rationale: string;
  /** Chi ha classificato: "heuristic", "llm", "heuristic+llm". */
  source: string;
}

export interface SectorClassifier {
  classify(profile: ClientProfile, taxonomy: SectorNode[]): Promise<SectorClassification>;
}

/** Soglia sotto cui la proposta passa da Approvazioni (stessa del contratto cliente). */
export { CLASSIFICATION_AUTO_APPLY_THRESHOLD } from '@hq/core';
