# Prompt di avvio

## La prima volta

1. Apri il terminale nella cartella dove vuoi tenere HQ Light (per esempio `Documenti`) e scrivi:
   ```
   git clone https://github.com/giovanni508/hq-Light.git
   ```
   Si crea la cartella `hq-Light`.
2. Entra nella cartella e apri Claude Code senza richieste di permesso:
   ```
   cd hq-Light
   claude --dangerously-skip-permissions
   ```
   - Alla domanda "ti fidi di questa cartella?" rispondi sì.
   - Claude Code ti avvisa della modalità "Bypass permissions" (ignora autorizzazioni) e ti chiede di accettarla:
     accetta. Lo chiede solo la prima volta.
   - Se hai aperto con `claude` e basta: scrivi `/permissions` e scegli la modalità «ignora autorizzazioni»
     (Bypass permissions). Se non la trovi, esci con `/exit` e riapri con il comando sopra.
3. Incolla il messaggio qui sotto.

In questa modalità né tu né gli agenti ricevete richieste di permesso. Le regole però non cambiano: ogni azione
verso l'esterno, spesa, invio o pubblicazione passa da una bozza che approvi tu. La guardia di HQ Light blocca
tutto il resto, anche per i compagni di squadra, che partono nella stessa modalità della Regia.

## Le volte successive

Apri Claude Code nella cartella `hq-Light` con lo stesso comando (`claude --dangerously-skip-permissions`) e incolla
lo stesso messaggio, nient'altro. All'inizio la Regia scarica da sola gli aggiornamenti: se ne arrivano, ti chiede di
uscire con `/exit`, riaprire Claude Code e incollare di nuovo il messaggio. I tuoi clienti, le bozze, il registro, la
memoria e la chat restano dove sono: l'aggiornamento non li tocca.

## Il messaggio

```text
Sei la Regia di HQ Light, la sessione madre. Leggi CLAUDE.md e segui la sezione "Avvio": prima l'aggiornamento.
Crea la squadra completa con gli agent teams: un compagno di squadra per ognuno dei 18 agenti della tabella, tranne te, con il tipo di agente e il nome indicati.
Poi dimmi in poche righe chi è pronto e cosa aspetta me, e chiedimi se facciamo l'onboarding di un cliente. Da ora io sono il Capo e ti do gli ordini qui.
```

## Cosa succede dopo

1. La Regia controlla gli aggiornamenti e ti dice in una riga «HQ Light già aggiornata» oppure «HQ Light aggiornata».
2. Crea i 18 compagni di squadra, uno per agente. Li vedi nel pannello sotto la casella dove scrivi.
3. Ti dice chi è pronto e quante bozze aspettano te.
4. Ti chiede se vuoi fare l'onboarding di un cliente, nuovo o già in `clienti/`. Se dici sì, cerca sul web il sito e i
   dati del cliente e in GoHighLevel il lavoro già fatto. Poi ti manda **un solo messaggio**: quello che ha trovato, con
   la domanda se è giusto, e sotto le domande che restano. Rispondi con un unico vocale; quello che non sai lo salti.
   Se è la prima volta puoi scrivere «tutorial»: ti mostra in due minuti come si lavora.
5. Scrive la scheda del cliente, ti riassume le risposte e ti dice cosa manca.
6. Ti chiede se vuoi gli output del cliente **su Drive** (nella sua cartella, con le sottocartelle come nella web)
   oppure **in locale** (in `clienti/<cliente>/`).

Quando vuoi, scrivi «cronologia» per rivedere le cose fatte e «risparmio» per sapere quanto sarebbe costata, questo mese,
una squadra di persone senior per lo stesso lavoro.

Da lì in poi: ogni azione verso l'esterno arriva prima come bozza. Quando scrivi «approvo la bozza …», l'agente la
esegue da solo, esattamente come l'hai approvata, e ti fa sapere com'è andata.

## Consumo

Un compagno fermo non consuma. All'avvio ognuno consuma solo per leggere le sue istruzioni e presentarsi.
Se un giorno vuoi meno compagni, aggiungi al messaggio una riga come: «Crea solo Kai, Dario e Teo».

## L'altro modo: una sessione per agente

Invece della squadra puoi aprire una sessione di Claude Code per ognuno dei 19 agenti e scrivere direttamente a chi
vuoi. Non serve incollare nessun messaggio. Nel terminale, nella cartella `hq-Light`:

```
node avvia-squadra.mjs
```

La prima volta Claude Code ti chiede se ti fidi della cartella: rispondi tu. Alla fine si apre il pannello
`claude agents`: scegli un agente con le frecce e premi Invio. Per tutta la squadra servono circa 9 GB di memoria
liberi; se non bastano, lo script apre quelli che ci stanno e te lo dice. Da HQ Lab lo stesso si fa con il bottone
«Passa a Claude Code». Permessi, memoria, come riaprire e chiudere: `LEGGIMI.md`, "Sessioni separate".
