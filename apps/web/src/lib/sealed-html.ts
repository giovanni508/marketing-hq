/**
 * Una pagina scritta da un agente, pronta da mostrare in un riquadro isolato. Il contenuto non è fidato: il riquadro
 * (`sandbox` vuoto) toglie script, moduli e accesso all'app; qui si chiude la rete, perché un'immagine da internet
 * basta a far uscire dei dati. Le immagini si caricano solo se la persona lo chiede.
 */
const SEALED = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const WITH_IMAGES =
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src data: https:; font-src data: https://fonts.gstatic.com";

/** Il fondo della pagina resta in vista mentre si allunga, senza script: è l'inizio a uscire dal bordo in alto. */
const FOLLOW =
  'html{height:100vh!important;display:flex!important;flex-direction:column-reverse!important}body{flex:none!important;width:100%;box-sizing:border-box;min-height:100vh!important}';

export function sealedHtml(html: string, opts: { images?: boolean; follow?: boolean } = {}): string {
  // le regole vanno per prime: valgono per tutto ciò che viene dopo, e un secondo doctype il browser lo ignora
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${
    opts.images ? WITH_IMAGES : SEALED
  }"><meta name="referrer" content="no-referrer"><style>a,button,input,select,textarea{pointer-events:none}${
    opts.follow ? FOLLOW : ''
  }</style>${html}`;
}

/** La pagina chiede qualcosa a internet: senza, si vedrebbe incompleta. */
export const wantsNetwork = (html: string): boolean =>
  /<(?:img|source|video)\b[^>]*\b(?:src|srcset)\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html) ||
  /url\(\s*["']?(?:https?:)?\/\//i.test(html) ||
  /<link\b[^>]*href\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html);

/** Le ultime righe di ciò che si sta scrivendo, senza spazi in testa: il lavoro che avanza. */
export function lastLines(text: string, lines = 3, width = 140): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-lines)
    .map((l) => (l.length > width ? `…${l.slice(-(width - 1))}` : l));
}
