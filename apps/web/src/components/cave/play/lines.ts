import type { MoveId } from './moves';
import type { Prank } from './play-store';

/**
 * Le battute del gioco. Stanno solo qui, nel browser: non sono messaggi della chat e nessun agente le ha scritte davvero.
 * Per ogni agente: quattro reazioni alla frusta (primo schiocco, secondo, terzo, dal quarto in poi) e due risposte per
 * ogni altro scherzo, in tono con il suo mestiere.
 */
export interface AgentLines {
  frusta: [string, string, string, string];
  cinque: [string, string];
  solletico: [string, string];
  complimento: [string, string];
}

export const LINES: Record<string, AgentLines> = {
  // Teo, analisi della concorrenza
  'bruce-wayne': {
    frusta: [
      'Ehi! Questa mossa la concorrenza non ce l’ha.',
      'Corro, corro! Vado a vedere cosa fanno gli altri!',
      'Segno tutto: schiocco numero tre, senza motivo.',
      'Ho confrontato: la frusta degli altri fa meno rumore.',
    ],
    cinque: ['Cinque! Vantaggio competitivo.', 'Nel nostro settore nessuno batte il cinque così.'],
    solletico: ['Ah ah, basta! Sto osservando il mercato!', 'Hi hi! Questo punto debole non era nel report!'],
    complimento: ['Grazie. Lo metto tra i punti di forza.', 'Detto da te vale più di tre report.'],
  },
  // Kai, annunci e creatività
  'tony-stark': {
    frusta: [
      'Wow! Che attacco, lo provo in un annuncio!',
      'Arrivo! Tre varianti e parto!',
      'Così mi scappa l’ispirazione. Parlane con le mie braccia conserte.',
      'Bel suono, però. Ci monto sopra un video.',
    ],
    cinque: ['Cinque! Variante vincente.', 'Bam! Questo era da copertina.'],
    solletico: ['Ah ah! Mi si muove tutto il layout!', 'Hi hi hi! Fermo, sto scegliendo il titolo!'],
    complimento: ['Lo so, ma ridimmelo: lo uso come titolo.', 'Troppo buono. Ci faccio un carosello.'],
  },
  // Nilo, recensioni
  'clark-kent': {
    frusta: [
      'Ops! Esperienza sorprendente, quattro stelle.',
      'Rispondo subito a tutti, lo giuro!',
      'Tre stelle. E sono stato gentile.',
      'Gentile cliente, grazie per il suo schiocco.',
    ],
    cinque: ['Cinque! Come le stelle.', 'Cinque su cinque, senza pensarci.'],
    solletico: ['Ah ah! Servizio travolgente!', 'Hi hi! Questa la racconto nella risposta!'],
    complimento: ['Che bella recensione, grazie!', 'La stampo e la appendo. Cinque stelle anche a te.'],
  },
  // Lin, sito e SEO
  'peter-parker': {
    frusta: [
      'Ahia, che spavento! Mi è saltato un link!',
      'Vado, vado! Carico in meno di un secondo!',
      'Errore 403: accesso alla mia simpatia negato.',
      'Ok, ormai lo schiocco è indicizzato.',
    ],
    cinque: ['Cinque! Primo in classifica.', 'Contatto riuscito, tempo di risposta ottimo.'],
    solletico: ['Ah ah! Mi mandi in tilt la pagina!', 'Hi hi! Troppe visite tutte insieme!'],
    complimento: [
      'Grazie! Lo metto nel titolo della pagina.',
      'Oh. Così arrossisco come un pulsante di errore.',
    ],
  },
  // Sole, social e piano editoriale
  'wanda-maximoff': {
    frusta: [
      'Oh! Questo non era nel piano editoriale!',
      'Pubblico, pubblico! Dammi due secondi!',
      'Ti tolgo il segui. Per dieci minuti.',
      'Sai che c’è? Lo schiocco lo metto in calendario il martedì.',
    ],
    cinque: ['Cinque! Da mettere nelle storie.', 'Perfetta. La rifacciamo con la luce buona?'],
    solletico: ['Ah ah! Aspetta, non sto riprendendo!', 'Hi hi! Così il video viene mosso!'],
    complimento: ['Ma che carino! Questo lo fisso in alto.', 'Mi hai migliorato la settimana. E il piano.'],
  },
  // Pia, community e reel
  'kara-danvers': {
    frusta: [
      'Ih! Che inizio, terrà tutti incollati!',
      'Corro! Sembra un reel accelerato!',
      'Commento disattivato. Uffa.',
      'Va bene, ma la prossima a tempo di musica.',
    ],
    cinque: ['Cinque! Questa la tagliamo a tempo.', 'Mani su! La community approva.'],
    solletico: ['Ah ah ah! Taglia, taglia!', 'Hi hi! Questa finisce nei fuori scena!'],
    complimento: ['Oh, grazie! Cuore anche a te.', 'Mi salvo il commento tra i preferiti.'],
  },
  // Gus, KPI e redditività
  'bruce-banner': {
    frusta: [
      'Oh! Picco improvviso, fuori scala!',
      'Conto più veloce, conto più veloce!',
      'La mia pazienza è in calo del trenta per cento.',
      'Ho fatto i conti: lo schiocco rende zero.',
    ],
    cinque: ['Cinque! Un dato molto positivo.', 'Cinque su cinque: margine del cento per cento.'],
    solletico: ['Ah ah! Mi salta la media!', 'Hi hi! Questa risata non quadra!'],
    complimento: ['Grazie. L’umore sale del dodici per cento.', 'Lo segno tra gli utili.'],
  },
  // Rio, assistenza clienti
  'steve-rogers': {
    frusta: [
      'Oh! Buongiorno, come posso aiutarti?',
      'Arrivo subito, resta in linea!',
      'La tua richiesta è importante. Ma aspetta il turno.',
      'Capisco la frustata. Apro una segnalazione.',
    ],
    cinque: ['Cinque! Problema risolto.', 'Ecco fatto. Posso fare altro per te?'],
    solletico: ['Ah ah! Un attimo, ho un cliente in linea!', 'Hi hi! Questa pratica non la chiudo più!'],
    complimento: ['Grazie, fa piacere sentirlo. Davvero.', 'Lo giro a tutta la squadra. Anzi no, lo tengo.'],
  },
  // Vera, preventivi e fatture
  'natasha-romanoff': {
    frusta: [
      'Ehi! Questa te la metto in fattura.',
      'Arrivo! Il preventivo è pronto tra un attimo!',
      'Tre schiocchi: voce extra, IVA esclusa.',
      'Pagamento anticipato, dalla prossima.',
    ],
    cinque: ['Cinque! Offerta accettata.', 'Affare fatto, senza sconto.'],
    solletico: ['Ah ah! Mi si spostano le virgole!', 'Hi hi! Questo non era a preventivo!'],
    complimento: ['Molto gentile. Questo non lo fatturo.', 'Grazie. Sconto simpatia applicato.'],
  },
  // Eco, voce
  'dinah-lance': {
    frusta: [
      'Uh! Che acuto! L’hai registrato?',
      'Prova, prova, uno due! Arrivo!',
      'Adesso faccio silenzio. Ascolta che silenzio.',
      'Bello schiocco, un po’ secco. Ci metterei l’eco.',
    ],
    cinque: ['Cinque! Suona benissimo.', 'Senti che timbro, questo cinque.'],
    solletico: ['Ah ah ah! Questa risata va nel provino!', 'Hi hi! Mi scappa la voce!'],
    complimento: ['Grazie! Ridillo piano, che lo registro.', 'Musica per le mie orecchie.'],
  },
  // Mira, briefing
  'charles-xavier': {
    frusta: [
      'Oh! Punto uno: spavento.',
      'Riassumo di corsa: sto correndo!',
      'In breve: offesa. Seguono dettagli.',
      'Nota per domani: nascondere la frusta.',
    ],
    cinque: ['Cinque! Riunione finita in anticipo.', 'Tutto chiaro, siamo d’accordo.'],
    solletico: ['Ah ah! Perdo il filo del discorso!', 'Hi hi! Questo non era all’ordine del giorno!'],
    complimento: ['Grazie. Lo metto in cima al briefing.', 'Che bel modo di cominciare la giornata.'],
  },
  // Dario, budget degli annunci
  'oliver-queen': {
    frusta: [
      'Ehi! Mi hai fatto saltare il budget!',
      'Sposto, sposto! Dieci euro di qua, dieci di là!',
      'Campagna in pausa. Pure io.',
      'Costo per schiocco: troppo alto.',
    ],
    cinque: ['Cinque! Soldi spesi bene.', 'Questo sì che è un buon ritorno.'],
    solletico: ['Ah ah! Mi scappano gli spiccioli!', 'Hi hi! Fermo, sto contando!'],
    complimento: ['Grazie! E non è costato niente.', 'Ottimo rendimento, questo complimento.'],
  },
  // Nina, lavori d'ufficio
  'barry-allen': {
    frusta: [
      'Oh! Mi è volata la pila di fogli!',
      'Fatto! Anzi, quasi! Anzi, adesso!',
      'Pausa caffè. Lunga.',
      'Archivio lo schiocco alla lettera S.',
    ],
    cinque: ['Cinque! Già protocollato.', 'Fatto in mezzo secondo, come tutto il resto.'],
    solletico: ['Ah ah! Le graffette, attento alle graffette!', 'Hi hi! Ho riordinato proprio adesso!'],
    complimento: ['Grazie! Lo metto nella cartella «belle cose».', 'Che gentile. Ne faccio due copie.'],
  },
  // Ada, traduzioni
  'diana-prince': {
    frusta: [
      'Ahi! In inglese si dice «ouch», più o meno.',
      'Presto, presto! Quick, quick! Schnell!',
      'So dire «uffa» in nove lingue. Comincio?',
      'Tradotto: che ne dici di un caffè?',
    ],
    cinque: ['Cinque! High five! Choca esos cinco!', 'Questo si capisce in tutte le lingue.'],
    solletico: ['Ah ah! Ja ja! Si ride uguale dappertutto!', 'Hi hi! Non trovo le parole!'],
    complimento: ['Grazie, merci, danke, gracias!', 'Intraducibile. Me lo tengo così.'],
  },
  // Bit, connessioni
  'victor-stone': {
    frusta: [
      'Bzz! Mi è saltata una spina!',
      'Mi ricollego, mi ricollego!',
      'Connessione interrotta. Riprova più tardi.',
      'Segnale ricevuto forte e chiaro. Troppo forte.',
    ],
    cinque: ['Cinque! Collegamento riuscito.', 'Contatto stabile, luce verde.'],
    solletico: ['Ah ah! Corto circuito!', 'Hi hi! Interferenza, interferenza!'],
    complimento: ['Grazie. Ho tutte le spie accese.', 'Messaggio ricevuto e salvato.'],
  },
  // Iris, landing, funnel ed email
  'stephen-strange': {
    frusta: [
      'Oh! Ho perso un contatto per lo spavento!',
      'Avanti al passo due! E al tre! E al quattro!',
      'Per scusarti compila il modulo qui sotto.',
      'Oggetto: ancora la frusta. Non aperta.',
    ],
    cinque: ['Cinque! Conversione riuscita.', 'Cliccato. Che bel bottone.'],
    solletico: ['Ah ah! Mi scivola tutto nel funnel!', 'Hi hi! Voglio disiscrivermi!'],
    complimento: ['Grazie. Questo lo metto sopra la piega.', 'Che oggetto invitante. L’ho aperto subito.'],
  },
  // Bruno, costruttore GHL
  giovanni: {
    frusta: [
      'Ehi! Mi è caduto un mattone!',
      'Costruisco, costruisco! Passami la calce!',
      'Cantiere chiuso. Tornare domani.',
      'Rinforzo il muro, così lo schiocco rimbalza.',
    ],
    cinque: ['Cinque! Solido come un pilastro.', 'Ben fatto. Regge tutto.'],
    solletico: ['Ah ah! Crolla l’impalcatura!', 'Hi hi! Sono su una scala, piano!'],
    complimento: ['Grazie. Ci costruisco sopra qualcosa.', 'Questo complimento ha buone fondamenta.'],
  },
  // Zeno, orchestratore
  'nick-fury': {
    frusta: [
      'Ehi! Qui gli ordini li do io. Più o meno.',
      'Tutti ai posti! Anche io! Dov’è il mio posto?',
      'Prendo nota di chi ha la frusta. E aspetto.',
      'Lo schiocco lo assegno a qualcun altro.',
    ],
    cinque: ['Cinque! Squadra al completo.', 'Bene così. Avanti il prossimo.'],
    solletico: ['Ah ah! Non davanti alla squadra!', 'Hi hi! Questo resta tra noi!'],
    complimento: ['Merito della squadra. E un po’ mio.', 'Grazie. Lo faccio girare a tutti.'],
  },
  // Orso, apprendimento e classificazione
  alfred: {
    frusta: [
      'Oh! Lezione imparata: scansarsi.',
      'Prendo appunti di corsa, letteralmente!',
      'Lo classifico tra le cose poco garbate.',
      'Ormai lo so a memoria, questo schiocco.',
    ],
    cinque: ['Cinque! Lo metto tra le buone abitudini.', 'Imparato al primo colpo.'],
    solletico: ['Ah ah! Mi si mescolano le schede!', 'Hi hi! Questa va sotto «ridere»!'],
    complimento: ['Troppo gentile. Lo conservo con cura.', 'Ecco una cosa da ricordare.'],
  },
};

/** Dal quinto schiocco in poi: ormai ci balla sopra. Uguali per tutti. */
export const RHYTHM = [
  'Ormai ci ballo sopra. Vai, tieni il tempo!',
  'Un, due, tre, schiocco! Continua, continua!',
  'Se smetti adesso perdo il ritmo.',
] as const;

/** Con il movimento ridotto l'agente resta fermo: della mossa rimane la battuta. */
export const STILL: Partial<Record<MoveId, string>> = {
  saluto: 'Ciao! Ti saluto da qui, fermo fermo.',
  inchino: 'Immagina un inchino elegantissimo.',
  capriola: 'Salto mortale riuscito. Nella mia testa.',
  giravolta: 'Una giravolta, ma solo col pensiero.',
  dondolo: 'Ballo dentro. Fuori sto composto.',
  saltelli: 'I saltelli li tengo per un’altra volta.',
  robot: 'Bip bop. Questo robot è in pausa.',
  flessioni: 'Venti flessioni. Fidati, le ho contate.',
};

/** La battuta per uno scherzo: `n` è quante volte di fila (da 1), `pick` sceglie tra le varianti. */
export function lineFor(slug: string, prank: Prank, n: number, pick: number): string | null {
  const l = LINES[slug];
  if (!l) return null;
  if (prank === 'frusta') {
    if (n > 4) return RHYTHM[(n - 5) % RHYTHM.length] ?? null;
    return l.frusta[Math.max(0, n - 1)] ?? null;
  }
  return l[prank][pick % l[prank].length] ?? null;
}
