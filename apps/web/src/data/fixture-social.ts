/**
 * Il piano editoriale dei dati di esempio (decisione 584): un mese a metà, con uscite in stati diversi, e il mese dopo che
 * aspetta la risposta del cliente. Testi inventati; il giorno «di oggi» degli esempi è il 18 dicembre 2026.
 */
import {
  type ClientPlan,
  clientPlan,
  DEFAULT_TIME_ZONE,
  defaultSocialPeriod,
  itemInstant,
  PILOT_CLIENT_ID,
  type SocialItemState,
  type SocialMonth,
  type SocialMonthItem,
} from '@hq/core/browser';

type Row = [
  date: string,
  time: string,
  format: SocialMonthItem['format'],
  channels: 'ig' | 'fb' | 'tutti',
  state: SocialItemState,
  theme: string,
  caption: string,
  visualBrief: string,
];

const DICEMBRE: Row[] = [
  [
    '2026-12-02',
    '18:30',
    'carousel',
    'tutti',
    'published',
    'Tre esercizi per la schiena di chi sta seduto',
    'Otto ore alla scrivania si sentono. Prova questi tre esercizi: bastano dieci minuti e un tappetino.',
    'Carosello di 4 immagini: copertina e un esercizio per immagine.',
  ],
  [
    '2026-12-04',
    '12:30',
    'reel',
    'ig',
    'published',
    'Una lezione di pilates in 30 secondi',
    'Il corso delle 13, visto da dentro. La prima prova è gratuita.',
    'Riprese verticali in sala corsi.',
  ],
  [
    '2026-12-07',
    '18:30',
    'post',
    'tutti',
    'published',
    'Aperti anche nel ponte',
    'Martedì 8 siamo aperti dalle 9 alle 14. Niente corsi, sala pesi per tutti.',
    'Foto della sala pesi con gli orari.',
  ],
  [
    '2026-12-10',
    '08:00',
    'story',
    'ig',
    'published',
    'Sondaggio: mattina o sera?',
    '',
    'Due foto affiancate della sala, all’alba e di sera, con il sondaggio.',
  ],
  [
    '2026-12-11',
    '18:30',
    'post',
    'tutti',
    'published',
    'Perché saltare il riscaldamento costa caro',
    'Cinque minuti prima, due settimane di stop in meno. Il nostro riscaldamento tipo è qui.',
    'Foto di un’istruttrice che scalda le spalle.',
  ],
  [
    '2026-12-15',
    '12:30',
    'reel',
    'tutti',
    'published',
    'Lo squat, spiegato bene',
    'I tre errori che vediamo ogni giorno e come si correggono.',
    'Istruttore di profilo, scritte grandi sugli errori.',
  ],
  [
    '2026-12-18',
    '18:30',
    'post',
    'tutti',
    'scheduled',
    'Regala un mese di palestra',
    'La carta regalo si ritira alla reception in cinque minuti. Vale da gennaio.',
    'Carta regalo su sfondo scuro, con un nastro.',
  ],
  [
    '2026-12-21',
    '12:30',
    'reel',
    'ig',
    'scheduled',
    'Allenarsi in vacanza senza attrezzi',
    'Venti minuti, una sedia e una bottiglia d’acqua: il circuito da portare via.',
    'Circuito a corpo libero in salotto.',
  ],
  [
    '2026-12-21',
    '18:30',
    'story',
    'ig',
    'post_ok',
    'Orari delle feste',
    '',
    'Tabella degli orari dal 24 dicembre al 6 gennaio.',
  ],
  [
    '2026-12-23',
    '18:30',
    'post',
    'tutti',
    'post_ok',
    'Buone feste dallo staff',
    'Grazie per quest’anno insieme. Ci rivediamo il 27, con calma.',
    'Foto di gruppo dello staff in reception.',
  ],
  [
    '2026-12-28',
    '18:30',
    'carousel',
    'tutti',
    'rendering',
    'Come si riparte dopo le feste',
    'Niente corse: il piano in quattro settimane per tornare al tuo ritmo.',
    'Carosello di 5 immagini, una per settimana più la copertina.',
  ],
  [
    '2026-12-30',
    '12:30',
    'reel',
    'tutti',
    'making',
    'Il 2026 della palestra in un minuto',
    'Un anno di lezioni, sudore e risate. Ti riconosci?',
    'Montaggio di momenti dell’anno, ritmo veloce.',
  ],
];

const GENNAIO: Row[] = [
  [
    '2027-01-04',
    '18:30',
    'carousel',
    'tutti',
    'planned',
    'Buoni propositi realistici',
    'Cinque obiettivi che puoi davvero mantenere a gennaio.',
    'Carosello di 5 immagini con la palette del brand.',
  ],
  [
    '2027-01-07',
    '12:30',
    'reel',
    'ig',
    'planned',
    'Dietro le quinte del corso di pilates',
    'Una lezione in 30 secondi.',
    'Time-lapse della lezione con tre esercizi in sovrimpressione.',
  ],
  [
    '2027-01-11',
    '18:30',
    'post',
    'tutti',
    'planned',
    'La prova gratuita, passo per passo',
    'Arrivi, ti cambi, ti segue un istruttore. Nessun contratto da firmare.',
    'Foto dell’accoglienza in reception.',
  ],
  [
    '2027-01-14',
    '08:00',
    'story',
    'ig',
    'planned',
    'Domande all’istruttore',
    '',
    'Riquadro delle domande su una foto della sala.',
  ],
  [
    '2027-01-18',
    '18:30',
    'post',
    'tutti',
    'planned',
    'Quante volte a settimana?',
    'Due bastano per cominciare. Tre se vuoi vedere la differenza a marzo.',
    'Calendario con due giorni cerchiati.',
  ],
  [
    '2027-01-21',
    '12:30',
    'reel',
    'tutti',
    'planned',
    'Lo stacco da terra senza farsi male',
    'Schiena, piedi, respiro: tre cose da controllare prima di sollevare.',
    'Istruttore di profilo, dettagli su mani e piedi.',
  ],
  [
    '2027-01-25',
    '18:30',
    'carousel',
    'tutti',
    'planned',
    'Cosa mangiare prima di allenarsi',
    'Quattro spuntini semplici, con i tempi giusti.',
    'Carosello di 5 immagini con gli spuntini.',
  ],
  [
    '2027-01-28',
    '18:30',
    'post',
    'tutti',
    'planned',
    'Un mese dopo: la storia di chi ha iniziato',
    'Da zero a tre allenamenti a settimana. Ce lo racconta un’iscritta.',
    'Ritratto in sala corsi, luce naturale.',
  ],
];

const CHANNELS = { ig: ['instagram'], fb: ['facebook'], tutti: ['facebook', 'instagram'] } as const;
/** Gli stati in cui il post esiste già. */
const WITH_POST: readonly SocialItemState[] = ['published', 'scheduled', 'post_ok'];

const itemsOf = (period: string, rows: readonly Row[]): SocialMonthItem[] =>
  rows.map(([date, time, format, channels, state, theme, caption, visualBrief], i) => {
    const ref = `p${String(i + 1).padStart(2, '0')}`;
    const on = [...CHANNELS[channels]];
    return {
      ref,
      at: itemInstant({ date, time }, DEFAULT_TIME_ZONE),
      channels: on,
      format,
      theme,
      caption,
      visualBrief,
      fromClient: false,
      state,
      note: null,
      files: [],
      posts: WITH_POST.includes(state)
        ? [
            {
              draftId: `esempio-social-${period}-${ref}`,
              channels: on,
              accounts: [],
              automatic: true,
              state,
              note: null,
              url: null,
              missed: [],
            },
          ]
        : [],
      mediaDraftId: null,
    };
  });

/** I mesi di un cliente di esempio: solo il cliente pilota ha un piano, gli altri mostrano come si comincia. */
export function demoSocialMonths(clientId: string): SocialMonth[] {
  if (clientId !== PILOT_CLIENT_ID) return [];
  const base = { clientNotes: null, planDraftId: null, writing: false, waiting: false, canRelink: 0 };
  return [
    {
      ...base,
      planId: 'esempio-social-2026-12',
      period: '2026-12',
      status: 'publishing',
      step: 'publish',
      items: itemsOf('2026-12', DICEMBRE),
    },
    {
      ...base,
      planId: 'esempio-social-2027-01',
      period: '2027-01',
      status: 'client_review',
      step: 'client',
      items: itemsOf('2027-01', GENNAIO),
    },
  ];
}

/** A che punto è il piano di un cliente di esempio per il mese che conta adesso (decisione 585). */
export function demoClientPlan(
  clientId: string,
  now: Date,
  c: { agentOn: boolean; known: boolean; automatic: boolean },
): ClientPlan {
  const period = defaultSocialPeriod(now);
  const month = demoSocialMonths(clientId).find((m) => m.period === period);
  return clientPlan({
    period,
    status: month?.status ?? null,
    saved: month?.items.length ?? 0,
    proposal: null,
    job: null,
    tried: false,
    ...c,
  });
}

/** Un post di questi non è una bozza vera: non si approva da nessuna parte. */
export const isDemoSocialPost = (draftId: string): boolean => draftId.startsWith('esempio-social-');
export const DEMO_SOCIAL_STOP = 'Con i dati di esempio i post non partono e il piano non si cambia.';
