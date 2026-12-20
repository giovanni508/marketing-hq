import { BROWSER_SENSITIVE_FIELD, BrowserPlan, browserPlanIssues, safeUrl } from '@hq/core/browser';

/** Un passo del piano del browser, in frasi per chi approva (decisione 261). */
export interface BrowserStepView {
  n: number;
  /** Frase del passo ("Scrive «Offerta» nel campo «Titolo»"). */
  text: string;
  /** Controllo prima del passo ("Prima controlla che la pagina mostri «Nuovo post»"), se c'è. */
  check?: string;
  /** Campo di password, codici o pagamento: non si mostra nessun valore e il piano non è approvabile. */
  sensitive: boolean;
  /** Passo con effetti sul sito (tutto tranne aprire una pagina). */
  effect: boolean;
}

export interface BrowserPlanView {
  domain: string;
  effect: string;
  steps: BrowserStepView[];
  /** Motivi per cui il piano non è approvabile (campi sensibili, indirizzi fuori dominio…). */
  issues: string[];
}

const q = (s: string) => `«${s.replace(/\s+/g, ' ').trim()}»`;
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Piano del browser di una bozza (`payload.browser`) o null se la bozza non ne ha. Mai valori nei campi sensibili. */
export function browserPlanView(payload: unknown): BrowserPlanView | null {
  const raw = (payload as { browser?: unknown } | null)?.browser;
  if (raw === undefined || raw === null) return null;
  const parsed = BrowserPlan.safeParse(raw);
  if (!parsed.success)
    return {
      domain: '',
      effect: '',
      steps: [],
      issues: ['Il piano del browser non è leggibile: non si può approvare.'],
    };
  const plan = parsed.data;
  const steps = plan.steps.map((s, i): BrowserStepView => {
    const target = s.target ?? 'elemento';
    const sensitive = BROWSER_SENSITIVE_FIELD.test(s.target ?? '');
    let text: string;
    switch (s.kind) {
      case 'open':
        text = `Apre ${safeUrl(s.url ?? '') || s.url || 'la pagina'}`;
        break;
      case 'click':
        text = `Clicca ${q(target)}`;
        break;
      case 'submit':
        text = `Preme ${q(target)} per inviare`;
        break;
      case 'fill':
        text = sensitive
          ? `Campo ${q(target)}: non lo compila l'agente`
          : `Scrive ${q(s.value ?? '')} nel campo ${q(target)}`;
        break;
      case 'select':
        text = `Sceglie ${q(s.value ?? '')} in ${q(target)}`;
        break;
      case 'upload':
        text = `Carica il file ${q(baseName(s.value ?? ''))} in ${q(target)}`;
        break;
      case 'confirm_dialog':
        text = 'Conferma il messaggio che compare nella pagina';
        break;
    }
    const checks = [
      s.expect?.urlPrefix ? `la pagina è ${safeUrl(s.expect.urlPrefix) || s.expect.urlPrefix}` : null,
      s.expect?.textIncludes ? `la pagina mostra ${q(s.expect.textIncludes)}` : null,
    ].filter(Boolean);
    return {
      n: i + 1,
      text,
      sensitive,
      effect: s.kind !== 'open',
      ...(checks.length > 0 ? { check: `Prima controlla che ${checks.join(' e ')}` } : {}),
    };
  });
  return { domain: plan.domain, effect: plan.effect, steps, issues: browserPlanIssues(plan) };
}
