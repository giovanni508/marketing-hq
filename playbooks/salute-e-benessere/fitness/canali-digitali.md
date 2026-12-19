# Concorrenza, SEO locale, social e landing nel fitness

> Note di partenza del team (dicembre 2026) per Teo (concorrenza), Lin (SEO), Sole (social) e Iris (landing ed email). Sono **ipotesi da verificare** sui dati dei clienti: i numeri stanno in `benchmark.md`, tutti "da verificare". Alfred sostituisce le ipotesi smentite.

## Cosa osservare dei competitor

| Elemento | Perché conta | Dove si legge |
|---|---|---|
| Quota d'iscrizione e vincoli (12 mesi, rinnovo automatico) | È la prima obiezione sul prezzo: "senza vincoli" vale solo se è vero | Pagina prezzi, condizioni, FAQ |
| Prova (un ingresso, una lezione, una settimana) | Leva principale per i principianti | Annunci, landing |
| Orari (prima delle 8, pausa pranzo, dopo le 21, domenica) | Decide la scelta di chi lavora | Sito, scheda Google |
| Angolo degli annunci (prezzo, comunità, risultato, accoglienza) | Gli angoli usati da tutti sono saturi | Meta Ad Library (data di inizio) |
| Temi ricorrenti delle recensioni | Punti deboli da non ripetere, spazi da occupare | Recensioni pubbliche, senza nomi |

Un annuncio attivo da molte settimane è un indizio, non una prova, che funzioni. Prezzi confrontabili solo a parità di durata e condizioni.

## SEO locale

- Le ricerche che portano iscritti sono soprattutto **locali**: "palestra + quartiere o città", "corso di pilates + zona", "personal trainer + zona", "palestra aperta la domenica + città". Le informative ("quante volte allenarsi a settimana") servono a farsi conoscere, meno a iscrivere.
- Pagine da avere: una per servizio (sala pesi, corsi con orari, personal training), contatti con mappa e orari, una pagina per la prova.
- Coerenza **NAP** (nome, indirizzo, telefono) tra sito, scheda Google e directory: un numero diverso è un problema da correggere subito.
- Dati strutturati: `ExerciseGym` (o `SportsActivityLocation`/`LocalBusiness`) con indirizzo, orari, telefono, link alla scheda.
- Stagionalità delle ricerche: picchi attesi a gennaio e settembre (come la domanda di iscrizioni, vedi `profilo.md`), da verificare con Search Console.
- **Posizioni e volumi solo da una fonte** (export di Search Console o di uno strumento): una ricerca fatta a mano dipende da luogo, dispositivo e cronologia.

## Social

- Rubriche che di solito reggono un mese (ipotesi): dietro le quinte della sala, lo staff si presenta (con consenso), primo giorno spiegato, consigli pratici in carosello, orari e corsi della settimana, risposte alle obiezioni, storie degli iscritti (solo con consenso scritto e senza dati di salute).
- Foto e video **reali** del cliente battono le immagini generate per fiducia, soprattutto con i principianti.
- Offerte al massimo in un'uscita su tre: un profilo che vende sempre smette di essere letto.
- Persone riconoscibili solo con il consenso registrato; mai minori senza il consenso dei genitori; mai riferimenti al corpo di chi guarda.
- Instagram organico non è esposto dal connettore Meta: i dati arrivano solo da un export del team.

## Landing ed email

- Landing della prova: promessa con un fatto vero (orari, istruttore al primo ingresso), come funziona in 3 passi, obiezioni (tempo, prezzo, giudizio), offerta con condizioni chiare, form corto (nome e telefono), FAQ.
- Consensi: uno obbligatorio per essere ricontattati, uno **separato e facoltativo** per il marketing, mai preselezionati, link all'informativa.
- Sequenza dopo la richiesta di prova (ipotesi di partenza): email subito con cosa portare e dove trovarci, promemoria il giorno prima, email dopo la prima settimana con l'offerta del listino. Uscita dalla sequenza appena prenota o si iscrive.
- Email: merge field di GHL in Handlebars con valore di riserva, link di disiscrizione e indirizzo del mittente sempre.
