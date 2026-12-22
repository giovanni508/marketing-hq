# Passa a Claude Code: la squadra in una finestra sul tuo computer

Il bottone **Passa a Claude Code** di HQ Lab apre sul tuo computer una sessione di Claude Code per ognuno dei 19 agenti. Scrivi direttamente a chi vuoi, nella finestra che si apre. Quello che scrivi e le risposte compaiono anche in HQ Lab.

Le sessioni usano il **tuo** Claude Code, il tuo piano e i tuoi connettori. Un agente fermo non consuma niente del piano finché non gli scrivi.

---

## Cosa serve

1. Un computer con **Windows**.
2. Il computer di HQ Lab installato con il **comando** della pagina «Collega Claude» (`docs/guide/avvio-produzione.md`, §5), e acceso. Con l'app installata dal file `.exe` il bottone per ora non funziona.
3. Claude Code aggiornato: in PowerShell scrivi `claude update`. Le prove sono fatte con la versione 2.1.355.
4. Memoria libera: circa **9 GB** per tutti i 19 agenti. Con meno ne apre quanti ci stanno.

Se il computer HQ c'era già, **aggiornalo** prima: apri «Collega Claude», premi **Copia il comando** e incollalo di nuovo in PowerShell.

---

## La prima volta

1. In HQ Lab premi **Passa a Claude Code** (il bottone è in alto; dal telefono è in «Altro», ma la finestra si apre sempre sul computer). Si apre la chat, alla voce **Claude Code**.
2. Leggi l'avviso: quello che scrivi agli agenti in quella finestra lo vedete tu e il Capo, in HQ Lab. Se sei d'accordo premi **Passa a Claude Code** lì sotto. Le volte dopo basta il bottone in alto. La conversazione e gli altri pulsanti stanno nella chat, alla voce **Claude Code**.
3. Sul tuo computer si apre una finestra intitolata «HQ Lab - Claude Code». Può volerci qualche secondo.
4. Claude Code chiede se **ti fidi della cartella**. Leggi il percorso: deve contenere `HQ-Lab-Claude`. Se è così, rispondi tu di sì. Lo chiede una volta per ogni agenzia. Nessuno può rispondere al posto tuo, nemmeno HQ Lab, e finché non rispondi gli agenti non partono.
5. La finestra apre gli agenti uno alla volta, prima Zeno. Aspetta: con 19 ci vuole un po'.
6. Alla fine compare il **pannello** con l'elenco degli agenti.

### I permessi

Se non hai mai accettato la modalità senza autorizzazioni, la finestra lo scrive: gli agenti possono modificare i file della cartella e **ti chiedono conferma** prima di alcune altre azioni. Va benissimo così: non devi fare niente.

Se invece vuoi che lavorino senza chiedere conferma:

1. In HQ Lab premi **Chiudi la sessione**.
2. Apri PowerShell e vai nella cartella: `cd $HOME\HQ-Lab-Claude\<agenzia>` (al posto di `<agenzia>` il nome breve, per esempio `sales-process`; il percorso giusto è quello della finestra).
3. Scrivi `claude --dangerously-skip-permissions`.
4. **Leggi l'avviso.** Accettalo solo se sei d'accordo: è una scelta tua e vale per tutto il Claude Code del tuo utente Windows, non solo per HQ Lab.
5. Scrivi `/exit`, poi in HQ Lab premi di nuovo **Passa a Claude Code**.

In ogni caso pubblicazioni, invii e spese passano da una bozza approvata.

---

## Di tutti i giorni

**Parlare con un agente**

1. Nel pannello scegli l'agente con le frecce.
2. Premi **Invio**.
3. Scrivi la richiesta.
4. Premi la **freccia a sinistra** per tornare al pannello.

Il campo in basso del pannello non parla con l'agente scelto: apre una sessione **nuova**, in più.

**La cartella di lavoro** è `HQ-Lab-Claude\<agenzia>`, nella tua cartella utente. Se il tuo nome utente ha degli spazi è `C:\HQ-Lab-Claude-<utente>\<agenzia>`. È la versione light di HQ Lab:

- ha i suoi clienti, le sue bozze, il suo registro e la sua memoria;
- non vede i clienti salvati in HQ Lab, e le sue bozze **non** compaiono in Approvazioni;
- le bozze le approvi nella sessione di **Zeno**, poi dici all'agente di eseguirle.

**Chi approva le bozze** è lo stesso di HQ Lab: il **Capo** tutte, un **Manager** quelle che non sono spese o pubblicazioni, un **Operatore** nessuna. Chi non può approvare le prepara e le fa vedere al Capo. Dopo l'ok il testo della bozza non cambia più: se serve una modifica, torna da approvare.

**Dove scrivono gli agenti:** solo nei dati della cartella (clienti, bozze, memoria, registro e chat della squadra). Zeno, se glielo chiedi, salva un documento anche altrove, per esempio sul Desktop.

**Chiudere la finestra** non ferma gli agenti: restano aperti.

**Riaprire la finestra:** in HQ Lab premi **Riapri la finestra**. Gli agenti già aperti non si raddoppiano; quelli fermi riprendono con la loro conversazione.

**Chiudere tutto:** in HQ Lab premi **Chiudi la sessione** e conferma. Ferma gli agenti aperti da HQ Lab e li toglie dal pannello. Le tue altre sessioni di Claude Code non vengono toccate. Le sessioni che hai aperto tu dal campo in basso restano: nel pannello `Ctrl+X` ferma quella scelta, `Ctrl+X` due volte la toglie. Le conversazioni restano sul computer e le ritrovi con `claude --resume`.

**Se spegni il computer**, gli agenti si fermano. Quando lo riaccendi HQ Lab dice che sono fermi: premi **Riapri la finestra**.

**Se un agente sta fermo più di un'ora**, Claude Code ne libera la memoria da solo. Resta nel pannello e riparte quando gli scrivi.

---

## Aprirne solo alcuni

Il bottone li apre tutti, finché la memoria basta. Per aprirne solo alcuni:

1. Apri PowerShell.
2. Scrivi `cd $HOME\HQ-Lab-Claude\<agenzia>` (la cartella c'è dopo il primo clic sul bottone).
3. Scrivi `node avvia-squadra.mjs --solo=zeno,kai,teo`, con i nomi che ti servono.

Se intanto la sessione è aperta in HQ Lab, anche queste conversazioni compaiono lì.

---

## Cosa arriva in HQ Lab

**Arriva:**

- quello che scrivi agli agenti;
- la risposta finale di ogni agente;
- cosa sta facendo, in breve («Sta leggendo un file»);
- lo stato di ognuno: pronto, al lavoro, aspetta te, chiuso.

**Non arriva:**

- il contenuto dei file e ciò che gli strumenti leggono o scrivono;
- i passaggi intermedi di una risposta;
- le tue altre sessioni di Claude Code, in altre cartelle.

**Chi lo vede:** tu e il Capo. I messaggi restano 30 giorni, le righe su cosa sta facendo 2.

**Attenzione:** vale per **qualsiasi** sessione di Claude Code aperta in quella cartella mentre la sessione è aperta in HQ Lab. Chiavi e password riconoscibili vengono nascoste prima di partire, ma non è una garanzia: **non scrivere password o codici**.

---

## Se qualcosa non va

| Cosa vedi | Cosa fare |
|---|---|
| «nessun computer tuo è collegato a questa agenzia» | Installa il computer HQ con il comando di «Collega Claude» |
| «il tuo computer HQ è spento» | Accendilo dall'icona vicino all'orologio e riprova |
| «si sta accendendo» | Aspetta un minuto e riprova |
| «Claude Code non è collegato sul tuo computer» | Apri «Collega Claude» e segui i passi |
| «non sa ancora aprire Claude Code» | Aggiorna il computer HQ (incolla di nuovo il comando) |
| «La versione light non c'è» | Come sopra: aggiorna il computer HQ |
| «Il computer non ha risposto» | Controlla che sia acceso e non in sospensione, poi riprova |
| «la memoria libera del computer non basta» | Chiudi qualche programma, poi **Riapri la finestra** |
| «Non riesco a leggere le sessioni di Claude Code» | In PowerShell scrivi `claude update`, poi riprova |
| La finestra non si apre, o si apre ma nessun agente parte | Leggi il messaggio nella finestra. Poi apri PowerShell nella cartella, scrivi `claude`, rispondi alla domanda sulla fiducia, scrivi `/exit` e premi **Riapri la finestra** |

Se non basta, apri il registro del computer (icona vicino all'orologio, **Apri il registro**): le righe utili contengono «Claude Code».

**Dopo un aggiornamento** di HQ Lab chiudi la sessione e riaprila: una conversazione già iniziata tiene le istruzioni di prima.
