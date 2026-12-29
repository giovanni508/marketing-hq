# Catalogo automazioni di HQ Lab

76 automazioni divise tra 19 agenti. Livelli: Lettura (libera), Bozza (va in Approvazioni), Azione reale (solo dopo approvazione), Spesa (approvazione + importo + tetto). In Fase 1 si implementano quelle segnate con ★.

## Bruce Wayne · Analisi concorrenza

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 1 | Report concorrenti | Lunedì 8:00 | Web, Meta Ad Library | Bozza |
| 2 | Monitor nuovi annunci dei competitor | Ogni giorno | Meta Ad Library | Lettura |
| 3 | Radar offerte e prezzi | Settimanale | Web | Bozza |
| 4 | Analisi gap e opportunità per un cliente | Su richiesta | Web, Meta Ad Library | Bozza |

## Tony Stark · Annunci e creatività

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 5 | Pacchetto annunci: angoli, hook, copy, CTA ★ | Su richiesta | Memoria, playbook | Bozza |
| 6 | Creatività statiche nei formati Meta ★ | Dopo l'ok al pacchetto annunci: prepara i prompt e il costo. Le immagini si generano dopo l'ok alla spesa | MuAPI | Spesa |
| 7 | Script e video ads ★ | Su richiesta. Le clip si generano dopo l'ok alla spesa | MuAPI | Spesa |
| 8 | Refresh delle creatività in calo ★ | Quando CTR o frequenza peggiorano | Meta Ads | Bozza |
| 9 | Caricamento campagna in pausa ★ | Quando le immagini approvate sono pronte | Meta Ads | Azione reale |

## Oliver Queen · Budget annunci

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 10 | Controllo performance campagne | Ogni giorno 9:00 | Meta Ads | Lettura |
| 11 | Proposta di ribilanciamento budget | Ogni giorno | Meta Ads | Spesa |
| 12 | Alert anomalie (CPA fuori soglia, spesa ferma) | Ogni giorno alle 11, alle 15 e alle 19 | Meta Ads | Lettura |
| 13 | Pausa degli annunci sotto soglia | Dopo approvazione | Meta Ads | Azione reale |

## Bruce Banner · KPI e redditività

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 14 | Report mensile KPI del cliente su Drive | 1° del mese | Meta, GHL, Drive | Bozza |
| 15 | Redditività per cliente e servizio | Settimanale | GHL, Meta | Bozza |
| 16 | CAC, LTV e ROAS reale incrociando GHL e Meta | Mensile | GHL, Meta | Lettura |
| 17 | Alert cali dei KPI | Ogni giorno | Meta, GHL | Lettura |

## Stephen Strange · Landing, funnel ed email

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 18 | Struttura e copy di una landing page | Su richiesta | Web, playbook | Bozza |
| 19 | Funnel completo: pagine, thank you, sequenze | Su richiesta | Playbook, memoria | Bozza |
| 20 | Email e sequenze: copy e design grafico pronto per GHL | Su richiesta | Playbook, brand | Bozza |
| 21 | Audit di conversione di una pagina esistente | Su richiesta | Web | Bozza |

## Peter Parker · Sito e SEO

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 22 | Audit SEO tecnico | Mensile | Web | Bozza |
| 23 | Piano articoli da ricerca keyword | Mensile | Web | Bozza |
| 24 | Post per Google Business Profile | Settimanale | Google | Azione reale |
| 25 | Monitor posizionamento keyword | Settimanale | Web | Lettura |

## Wanda Maximoff · Social media e piano editoriale

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 26 | Piano editoriale testuale: date, formati, temi, testi | Da sola, per ogni cliente che non ha il piano: il mese in corso o, dal giorno 20, quello dopo (decisione 585) | Memoria, playbook | Bozza |
| 27 | Visual e caption definitivi, solo a piano approvato | Quando il cliente approva il piano | Higgsfield, MuAPI | Spesa |
| 28 | Pubblicazione diretta su Facebook e Instagram | Quando i file sono pronti; esce alle date del piano (i post li prepara HQ) | GoHighLevel (pianificatore social) | Azione reale |
| 29 | Report social | Lunedì | Meta | Bozza |

Passata la data, il computer HQ controlla da solo che ogni post programmato sia uscito davvero (decisione 569): sola lettura in GoHighLevel, nessun lavoro in coda. Un post non uscito diventa un avviso in chat e si riprogramma dalla scheda «Social» del cliente.

## Kara Danvers · Community e reel

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 30 | Risposta ai commenti su Facebook e Instagram | Ogni due ore, dalle 9 alle 19 | Meta (MCP) | Azione reale |
| 31 | Gestione dei messaggi diretti | Ogni due ore, dalle 9 alle 19 | Meta (MCP) | Bozza |
| 32 | Moderazione di spam e commenti offensivi | Ogni due ore, dalle 9 alle 19 | Meta (MCP) | Azione reale |
| 33 | Trend e concept dei reel per il piano | Settimanale | Web, Meta | Bozza |
| 34 | Script, shot list e montaggio dei reel approvati | Quando il cliente approva il piano | Higgsfield, MuAPI | Spesa |
| 35 | Report community: sentiment e domande ricorrenti | Settimanale | Meta, memoria | Bozza |

## Dinah Lance · Voce

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 36 | Voiceover per ads e video | Su richiesta | ElevenLabs | Spesa |
| 37 | Messaggi vocali personalizzati per i lead | Su richiesta | ElevenLabs, GHL | Spesa |
| 38 | Configurazione di un agente vocale | Su richiesta | ElevenLabs | Bozza |

## Diana Prince · Traduzioni

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 39 | Traduzione di campagne e landing | Su richiesta | Glossario | Bozza |
| 40 | Localizzazione di un sito multilingua | Su richiesta | Glossario | Bozza |
| 41 | Aggiornamento del glossario del cliente | Dopo ogni approvazione | Memoria | Lettura |

## Clark Kent · Recensioni

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 42 | Risposta alle nuove recensioni ★ | Ogni giorno | GHL | Azione reale |
| 43 | Alert recensione negativa ★ | Ogni giorno alle 11, alle 15 e alle 19 | GHL | Lettura |
| 44 | Richiesta recensioni ai clienti soddisfatti ★ | Dopo vendita o appuntamento | GHL | Azione reale |
| 45 | Report reputazione ★ | Mensile | GHL, Drive | Bozza |

## Steve Rogers · Assistenza clienti

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 46 | Bozze di risposta su email e WhatsApp | Giorni feriali, ogni due ore dalle 9 alle 17 | GHL Conversations | Bozza |
| 47 | Classificazione e priorità delle conversazioni | Giorni feriali alle 8:30 | GHL Conversations | Lettura |
| 48 | Follow-up dei lead senza risposta | Ogni giorno | GHL | Azione reale |
| 49 | Passaggio a un umano con riepilogo | Quando serve | GHL | Lettura |

## Natasha Romanoff · Preventivi e fatture

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 50 | Preventivo dal listino | Su richiesta | GHL, Drive | Bozza |
| 51 | Bozza di fattura | Su richiesta o fine mese | GHL Payments | Azione reale |
| 52 | Solleciti per gli insoluti | Settimanale | GHL Payments | Azione reale |
| 53 | Riepilogo incassi e scadenze | Settimanale | GHL Payments | Lettura |

## Charles Xavier · Briefing

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 54 | Briefing del mattino per ogni persona ★ | Giorni feriali, all’orario del briefing scelto in Team | HQ, GHL, Meta, Calendar, Drive | Lettura |
| 55 | Riepilogo settimanale per il capo ★ | Venerdì 17:00 | HQ, GHL, Meta, Drive | Bozza |
| 56 | Avviso nuovi materiali su Drive ★ | Giorni feriali alle 12 e alle 17 (spento di base) | HQ, Drive | Lettura |

## Barry Allen · Lavori d'ufficio

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 57 | Triage dell'inbox | Ogni mattina | Gmail | Bozza |
| 58 | Ordinamento e rinomina dei file su Drive | Ogni giorno | Drive | Azione reale |
| 59 | Aggiornamento pipeline GHL dopo call ed email | Ogni giorno | GHL, Gmail | Azione reale |
| 60 | Verbale di riunione con task | Su richiesta | Drive | Bozza |

## Giovanni · Costruttore GHL

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 61 | Montaggio di email e template nel builder GHL | Dopo approvazione di testi e design | GHL | Azione reale |
| 62 | Workflow e automazioni, create in stato bozza | Su richiesta o da catena | GHL | Azione reale |
| 63 | Pipeline, stage, tag, campi personalizzati, smart list | Su richiesta o all'onboarding | GHL | Azione reale |
| 64 | Montaggio di funnel e pagine dai design approvati | Dopo approvazione del design | GHL | Azione reale |
| 65 | Form, survey e calendari con notifiche | Su richiesta | GHL | Azione reale |
| 66 | Test end-to-end con contatto di prova | Dopo ogni montaggio | GHL | Bozza |
| 67 | Attivazione e pubblicazione di workflow e funnel | Dopo approvazione | GHL | Azione reale |
| 68 | Audit dell'account: workflow rotti, duplicati, campi inutili | Mensile | GHL | Lettura |

## Nick Fury · Orchestratore

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 69 | Catena di agenti da un obiettivo | Su richiesta | Tutti gli agenti | Bozza |
| 70 | Onboarding nuovo cliente: Drive, settore, prime analisi | Alla creazione del cliente | Drive, tutti | Bozza |

## Victor Stone · Connessioni

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 71 | Health-check dei connettori ★ | Avvio, ogni 15 min, prima di ogni run | Tutti gli MCP | Lettura |
| 72 | Report connessioni e limiti gratuiti | Settimanale | Supabase, MCP | Lettura |

## Alfred · Apprendimento

| # | Automazione | Quando | Strumenti | Livello |
| --- | --- | --- | --- | --- |
| 73 | Valutazione e punteggio di ogni run ★ | Dopo ogni run | Feedback, KPI | Lettura |
| 74 | Lezioni da approvazioni, modifiche e KPI | Ogni notte | Memoria | Bozza |
| 75 | Classificazione del cliente per settore ★ | Alla creazione del cliente | Web, Drive | Bozza |
| 76 | Nuove versioni dei prompt e test A/B | Settimanale | Prompt, evals | Bozza |
