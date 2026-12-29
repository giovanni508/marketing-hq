/** La guida di Zeno: cosa si legge a ogni passo, secondo il ruolo e lo schermo. Solo dati: si prova senza browser. */
export type Mark =
  'stanza' | 'agenti' | 'ordine' | 'chat' | 'officina' | 'approvazioni' | 'piani' | 'clienti' | 'claude';
export type GuideRole = 'capo' | 'manager' | 'operatore' | 'viewer';

export interface GuideStep {
  id: string;
  /** L'elemento da illuminare (`data-guida="…"`); senza, la scheda sta in mezzo allo schermo. */
  mark?: Mark;
  title: string;
  text: string;
}

const APPROVALS: Record<GuideRole, string> = {
  capo: 'Niente viene pubblicato, inviato o speso senza il tuo ok. Qui trovi tutto quello che ti aspetta: approvi, modifichi o rifiuti.',
  manager:
    'Qui decidi sulle consegne dei tuoi clienti: approvi, modifichi o rifiuti. Le spese e le pubblicazioni le approva il Capo.',
  operatore: 'Qui vedi le consegne pronte e quelle che aspettano. A decidere sono il Capo e i Manager.',
  viewer: 'Qui vedi le consegne pronte e quelle che aspettano. A decidere sono il Capo e i Manager.',
};

export function guideSteps(i: { role: GuideRole; phone: boolean }): GuideStep[] {
  const { role, phone } = i;
  const viewer = role === 'viewer';
  const decides = role === 'capo' || role === 'manager';
  const steps: GuideStep[] = [
    {
      id: 'benvenuto',
      title: 'Eccoti nella Caverna',
      text: 'Sono Zeno e coordino la squadra. In un minuto ti mostro dove sta tutto.',
    },
    {
      id: 'squadra',
      mark: phone ? 'agenti' : 'stanza',
      title: 'Qui lavorano i tuoi 19 agenti',
      text: `${phone ? 'Tocca' : 'Clicca'} un agente per vedere cosa sta facendo e aprire la sua postazione: lì c’è tutto quello che sa fare.`,
    },
    viewer
      ? {
          id: 'chat',
          mark: 'chat',
          title: 'La squadra parla qui',
          text: 'Gli agenti raccontano cosa fanno e cosa consegnano. Tu puoi leggere tutto.',
        }
      : phone
        ? {
            id: 'ordine',
            mark: 'ordine',
            title: 'Dimmi cosa ti serve',
            text: 'Scegli il cliente in alto e scrivi qui l’obiettivo, anche a voce. Io scelgo gli agenti e preparo il piano. Per parlare con loro c’è Chat, in basso.',
          }
        : {
            id: 'ordine',
            mark: 'chat',
            title: 'Dimmi cosa ti serve',
            text: 'Scegli il cliente in alto, poi usa «Ordine a Zeno»: scrivi l’obiettivo, io scelgo gli agenti e preparo il piano. Con «Messaggio» parli con chi vuoi, basta scrivere @ e il nome.',
          },
    {
      id: 'officina',
      mark: 'officina',
      title: 'Guardali mentre costruiscono',
      text: 'In Officina vedi il lavoro che cresce passo per passo, e cosa si dicono gli agenti.',
    },
    {
      id: 'approvazioni',
      mark: 'approvazioni',
      title: decides ? 'L’ultima parola è tua' : 'Prima di uscire, tutto passa da qui',
      text: APPROVALS[role],
    },
    {
      id: 'piani',
      mark: 'piani',
      title: 'Ogni cliente ha il suo piano',
      text: decides
        ? 'Sole scrive da sola il piano social di ogni cliente, ogni mese. Qui li vedi tutti in un calendario: scegli un cliente, leggi le uscite, approvi e colleghi il suo Instagram.'
        : 'Qui c’è il calendario social di tutti i clienti: date, testi e a che punto è ogni post.',
    },
    {
      id: 'clienti',
      mark: 'clienti',
      title: 'Tutto di un cliente, in una pagina',
      text: decides
        ? 'Piano, scheda, stile e lavori fatti. Se aggiungi un cliente, HQ cerca da solo il sito, i dati e il lavoro già fatto in GoHighLevel.'
        : 'Aprendo un cliente trovi il suo piano, la scheda, lo stile e i lavori fatti.',
    },
  ];
  if (!viewer)
    steps.push({
      id: 'claude',
      mark: 'claude',
      title: 'Il motore è il tuo computer',
      text: `Gli agenti lavorano con il Claude del computer collegato. Se è spento, i lavori non partono. ${phone ? 'Tocca la spia per vedere se è pronto.' : 'Qui vedi subito se è pronto.'}`,
    });
  steps.push({
    id: 'inizio',
    title: 'Da dove si comincia',
    text: 'Questo tutorial lo ritrovi quando vuoi: è nel menu con la tua iniziale, in alto a destra.',
  });
  return steps;
}

export type FirstId = 'claude' | 'cliente' | 'ordine' | 'approva' | 'officina' | 'clienti';
export interface FirstMove {
  id: FirstId;
  label: string;
  /** true fatto, false da fare, null non si sa ancora (o non è una cosa da spuntare). */
  done: boolean | null;
}

/** Le prime cose da fare, con lo stato vero dell'agenzia. Chi guarda soltanto trova dove andare a guardare. */
export function firstMoves(i: {
  role: GuideRole;
  claude: boolean | null;
  clients: number | null;
  runs: number | null;
  decided: number | null;
}): FirstMove[] {
  if (i.role === 'viewer')
    return [
      { id: 'officina', label: 'Guarda chi sta lavorando', done: null },
      { id: 'clienti', label: 'Apri la scheda di un cliente', done: null },
    ];
  const some = (n: number | null) => (n === null ? null : n > 0);
  const decides = i.role === 'capo' || i.role === 'manager';
  return [
    { id: 'claude', label: 'Collega il Claude del tuo computer', done: i.claude },
    ...(decides
      ? [{ id: 'cliente' as const, label: 'Aggiungi il primo cliente', done: some(i.clients) }]
      : []),
    { id: 'ordine', label: 'Dai il primo ordine a Zeno', done: some(i.runs) },
    ...(decides
      ? [{ id: 'approva' as const, label: 'Decidi la prima consegna', done: some(i.decided) }]
      : []),
  ];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}

const MARGIN = 12;
const GAP = 16;
/** Un elemento più alto di così si illumina solo in cima: deve restare posto per la scheda. */
const TALL = 0.46;

/** La parte da illuminare: dentro allo schermo, con un filo d'aria attorno. */
export function litBox(target: Box, screen: Size, narrow: boolean): Box {
  const air = 6;
  const left = Math.max(4, target.x - air);
  const top = Math.max(4, target.y - air);
  const right = Math.min(screen.w - 4, target.x + target.w + air);
  const bottom = Math.min(screen.h - 4, target.y + target.h + air);
  const h = Math.max(0, bottom - top);
  return { x: left, y: top, w: Math.max(0, right - left), h: narrow ? Math.min(h, screen.h * TALL) : h };
}

const between = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/**
 * Dove sta la scheda: accanto a ciò che spiega, dalla parte dove ci sta intera. Se non ci sta da nessuna parte (la
 * stanza intera) sta dentro, in basso. Senza niente da illuminare sta in mezzo.
 */
export function placeCard(lit: Box | null, card: Size, screen: Size): { x: number; y: number } {
  const midX = (screen.w - card.w) / 2;
  if (!lit) return { x: midX, y: Math.max(MARGIN, (screen.h - card.h) / 2) };
  const x = between(lit.x + lit.w / 2 - card.w / 2, MARGIN, screen.w - card.w - MARGIN);
  const y = between(lit.y + lit.h / 2 - card.h / 2, MARGIN, screen.h - card.h - MARGIN);
  const right = lit.x + lit.w + GAP;
  if (right + card.w + MARGIN <= screen.w) return { x: right, y };
  const left = lit.x - GAP - card.w;
  if (left >= MARGIN) return { x: left, y };
  const below = lit.y + lit.h + GAP;
  if (below + card.h + MARGIN <= screen.h) return { x, y: below };
  const above = lit.y - GAP - card.h;
  if (above >= MARGIN) return { x, y: above };
  return { x, y: between(lit.y + lit.h - card.h - GAP, MARGIN, screen.h - card.h - MARGIN) };
}
