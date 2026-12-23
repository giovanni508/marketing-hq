import { z } from 'zod';

/**
 * Browser nelle run (contratti 1.8, docs/BROWSER.md, decisioni 256-265). Prima MCP o CLI; il browser solo per ciò che
 * nessun connettore fa. La guardia `hq-action-guard` ammette navigazione e letture solo nei domini dichiarati, mai
 * password, codici, pagamenti o documenti, e le azioni con effetti solo da una bozza approvata con il piano esatto.
 */

/** Capacità del computer: browser locale con il profilo della persona (dichiarata dal runner se lo trova). */
export const BROWSER_CAPABILITY = 'browser';

/** Dominio ammesso: nome host minuscolo (anche punycode), facoltativamente `*.` per i sottodomini. */
export const BrowserDomain = z
  .string()
  .min(4)
  .max(253)
  .regex(
    /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    'dominio, es. business.facebook.com o *.example.com',
  );
export type BrowserDomain = z.infer<typeof BrowserDomain>;

/** `true` se l'host è ammesso da uno dei domini (`*.x.com` ammette i sottodomini di x.com, non x.com stesso). */
export function hostAllowed(host: string, domains: readonly string[]): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  return domains.some((d) =>
    d.startsWith('*.') ? h.endsWith(d.slice(1)) && h.length > d.length - 1 : h === d,
  );
}

/**
 * Browser dichiarato da un'automazione: domini fissi (es. il pannello di una piattaforma) più, se `clientDomains`, i
 * domini agganciati al cliente (`client_accounts` `web/domain`). `readClicks`: in una run che prepara bozze si può
 * cliccare per navigare (menu, schede), mai su elementi che inviano, pubblicano, pagano o cancellano (elenco della
 * guardia); senza, solo apertura di indirizzi, lettura della pagina e screenshot.
 */
export const BrowserScope = z.object({
  domains: z.array(BrowserDomain).max(20).default([]),
  clientDomains: z.boolean().default(false),
  readClicks: z.boolean().default(false),
  /** Perché serve il browser (nessun MCP o CLI lo fa): lo mostra la UI e lo controlla il revisore. */
  reason: z.string().trim().min(1).max(300),
});
export type BrowserScope = z.infer<typeof BrowserScope>;

/** Un passo del piano approvato: la guardia ammette solo questa chiamata, in questo ordine, con questi valori. */
export const BrowserPlanStep = z.object({
  kind: z.enum(['open', 'click', 'fill', 'select', 'upload', 'submit', 'confirm_dialog']),
  /** `open`: indirizzo completo `https://` in un dominio ammesso. */
  url: z.url().optional(),
  /** Descrizione leggibile dell'elemento (etichetta del campo o del pulsante) come appare nella pagina. */
  target: z.string().trim().min(1).max(200).optional(),
  /** Valore da scrivere o scegliere: mai segreti (vedi `BROWSER_SENSITIVE_FIELD`). */
  value: z.string().max(5000).optional(),
  /** Cosa deve vedere il browser prima del passo: se la pagina è diversa si ferma e chiede. */
  expect: z
    .object({ urlPrefix: z.string().max(2000).optional(), textIncludes: z.string().max(200).optional() })
    .optional(),
});
export type BrowserPlanStep = z.infer<typeof BrowserPlanStep>;

/** Piano di una bozza eseguibile nel browser (`payload.browser`). */
export const BrowserPlan = z.object({
  domain: BrowserDomain,
  steps: z.array(BrowserPlanStep).min(1).max(50),
  /** Effetto finale in una frase ("pubblica il post", "cambia il budget a 20 €/giorno"): lo vede chi approva. */
  effect: z.string().trim().min(1).max(300),
});
export type BrowserPlan = z.infer<typeof BrowserPlan>;

/** Campi che né l'agente né un piano possono riempire: password, codici, pagamenti, documenti d'identità. */
export const BROWSER_SENSITIVE_FIELD =
  /(password|passwort|parola ?chiave|pass ?code|\bpin\b|otp|codice (di )?(verifica|sicurezza|conferma)|2fa|mfa|totp|cvv|cvc|carta|card ?number|numero (della )?carta|iban|(?<![a-z])bic(?![a-z])|swift|scadenza carta|codice fiscale|passaporto|passport|carta d'identit|documento|patente|ssn|captcha)/i;

/** Pulsanti e collegamenti che non si cliccano mai in una run che prepara bozze (`readClicks`). */
export const BROWSER_EFFECT_WORDS =
  /(pubblic|invia|send|submit|conferm|confirm|acquist|compra|buy|purchase|pag[ah]|pay|ordina|order|elimin|cancell|delete|remove|rimuov|archivi|accett|accept|agree|consent|salva|save|aggiorn|update|attiv|activate|disattiv|deactivat|boost|promuov|sponsor|budget|abbonat|subscribe|disiscri|unsubscribe|condivid|share|carica|upload|importa)/i;

/** Come l'agente dichiara nella consegna di aver usato il browser (`AgentRunOutput.browser`). */
export const AgentBrowserUse = z.object({
  reason: z.string().trim().min(1).max(300),
  domains: z.array(BrowserDomain).min(1).max(20),
});
export type AgentBrowserUse = z.infer<typeof AgentBrowserUse>;
