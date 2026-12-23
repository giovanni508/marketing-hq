import type { SpendPricer } from '../runner/spend-check.ts';
import { MEDIA_MODELS, type MediaKind, type MediaModel } from './models.ts';

/** Cosa genera ogni azione di spesa (le stesse di `readMediaPlan`). */
const ACTION_KIND: Readonly<Record<string, MediaKind>> = {
  'creativita-statiche': 'image',
  'visual-e-caption': 'image',
  'script-video-ads': 'video',
  'produzione-reel': 'video',
};

/** Euro arrotondati al centesimo per eccesso: la stima di chi scrive la bozza non resta sotto quella ricalcolata. */
const euro = (eur: number): string => `${(Math.ceil(eur * 100 - 1e-6) / 100).toFixed(2).replace('.', ',')} €`;

function priceOf(name: string, model: MediaModel, pricer: SpendPricer): string | null {
  const ask = (durationSeconds?: number) =>
    pricer({
      service: 'muapi',
      model: name,
      kind: model.kind,
      count: 1,
      ...(durationSeconds ? { durationSeconds } : {}),
    }).eur;
  if (!model.seconds?.length) {
    const eur = ask();
    return eur === null ? null : `${euro(eur)} ${model.kind === 'image' ? "l'una" : 'a clip'}`;
  }
  const prices = model.seconds.map((s) => ({ s, eur: ask(s) }));
  if (prices.some((p) => p.eur === null)) return null;
  return prices.map((p) => `${euro(p.eur as number)} per ${p.s} secondi`).join(', ');
}

function modelLines(kind: MediaKind, pricer: SpendPricer): string[] {
  return Object.entries(MEDIA_MODELS).flatMap(([name, model]) => {
    if (model.kind !== kind) return [];
    const price = priceOf(name, model, pricer);
    if (!price) return [];
    const from = model.startImage === 'required' ? 'parte da una foto del cliente' : 'dal solo testo';
    return [`- \`${name}\`: ${price}; ${from}; formati ${model.ratios?.join(', ') ?? 'liberi'}`];
  });
}

/**
 * I modelli che HQ sa usare da solo, con il prezzo, per chi prepara una spesa di immagini o video (decisione 576).
 * Senza, l'agente conosce solo il modello dell'esempio. `null` = nessuna di queste azioni genera, o prezzi ignoti.
 */
export function mediaPriceList(actionIds: readonly string[], pricer: SpendPricer): string | null {
  const kinds = new Set(actionIds.flatMap((id) => ACTION_KIND[id] ?? []));
  const parts = (['image', 'video'] as const).flatMap((kind) => {
    const lines = kinds.has(kind) ? modelLines(kind, pricer) : [];
    return lines.length > 0 ? [`${kind === 'image' ? 'Immagini' : 'Video'}:\n${lines.join('\n')}`] : [];
  });
  return parts.length > 0 ? parts.join('\n\n') : null;
}
