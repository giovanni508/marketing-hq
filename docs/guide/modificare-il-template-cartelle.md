# Come modificare il template delle cartelle

Ogni cliente ha una cartella condivisa su Google Drive. Dentro quella cartella l'app crea delle **sottocartelle standard**: materiali, brand, marketing, social, report e così via. Questo elenco di sottocartelle si chiama **template**.

Questa guida spiega:

1. dov'è il template predefinito;
2. come cambiarlo per il tuo workspace dalla schermata Team;
3. come l'app crea le cartelle senza duplicarle;
4. come si chiamano i file che gli agenti salvano.

---

## 1. Il template predefinito (nel codice)

Il template di partenza è nel file `packages/core/src/defaults/folder-template.ts` (costante `DEFAULT_FOLDER_TEMPLATE`). Oggi contiene:

```
<Cliente>/
├── 01_Materiali cliente/
├── 02_Brand/
├── 03_Marketing/
│   ├── Strategie/
│   ├── Ads Meta/
│   └── Analisi concorrenza/
├── 04_Social/
│   └── Piani editoriali/
├── 05_Sito e SEO/
├── 06_Report/
│   └── Briefing/
├── 07_Preventivi e fatture/
├── 08_Audio e voce/
└── 99_Archivio/
```

Cambia il file del codice **solo** se vuoi cambiare il punto di partenza per tutti i workspace nuovi. Per gli aggiustamenti di tutti i giorni usa la schermata Team (sezione 2).

Se modifichi il file del codice:

1. rigenera il seed del database con `pnpm db:seed:gen`;
2. controlla che i test passino con `pnpm test`. Se `supabase/seed.sql` non è aggiornato, un test lo segnala;
3. ricordati che le cartelle usate dagli agenti (campo `output.folder` dei manifest e `outputFolder` delle automazioni) devono esistere nel template. Vedi la sezione 5.

## 2. Modificare il template per il tuo workspace (dalla UI)

Questa è la strada consigliata. Il template cambia solo per il workspace in cui lavori.

**Chi può farlo:** solo il Capo. Gli altri vedono il pannello in sola lettura.

**Dove:** nel menu, apri **Team**. Scorri fino al pannello **Template cartelle Drive**.

**Cosa puoi fare:**

1. **Rinominare** una cartella: modifica il testo nel campo accanto al nome.
2. **Aggiungere una sottocartella**: premi il simbolo **+** accanto a una cartella principale. Il template supporta **due livelli**: una cartella principale e le sue sottocartelle. Le sottocartelle non possono avere a loro volta figli.
3. **Eliminare** una cartella dal template: premi il cestino accanto al nome. Attenzione: elimina solo dal template, non da Drive.
4. **Aggiungere una cartella principale**: premi **Aggiungi una cartella** in fondo all'elenco.
5. **Salvare**: premi **Salva il template**. Se una cartella non ha un nome, il salvataggio si ferma con il messaggio "Ogni cartella deve avere un nome".
6. **Annullare**: se hai cambiato qualcosa e vuoi tornare indietro, premi **Annulla le modifiche** prima di salvare.

**Dopo il salvataggio:**

- il numero di **versione** del template sale di uno (lo vedi accanto al titolo del pannello);
- il template si applica ai **clienti nuovi**;
- per i clienti già esistenti, apri la **scheda del cliente** (menu **Clienti**) e premi **Crea le cartelle mancanti**.

## 3. Come l'app crea le cartelle senza duplicarle

L'app non tocca mai le cartelle che esistono già. Il template aggiunge **solo quelle che mancano**. In pratica:

- se trova una cartella con lo stesso nome, la usa. Il confronto ignora maiuscole, accenti, spazi doppi e spazi finali (vedi `packages/drive/src/names.ts`);
- se il nome non c'è, la crea;
- se ci sono già più cartelle con lo stesso nome, l'app usa la più vecchia e non ne crea altre (vedi `packages/drive/src/template.ts` e `packages/drive/src/google.ts`).

**Attenzione: rinominare una cartella nel template fa creare quella nuova.** La cartella con il vecchio nome resta su Drive e non viene spostata né cancellata. Non ho ancora provato questo comportamento su un Drive vero: prima di cambiare nomi a un cliente reale, fai una prova su un cliente di test.

## 4. Come si chiamano i file che gli agenti salvano

Ogni output di un agente va nella cartella dichiarata dal suo manifest, con questo nome:

```
AAAA-MM-GG_<agente>_<titolo>.md
```

- la data è quella di oggi nel fuso di Roma;
- `<agente>` è lo slug dell'agente (es. `clark-kent`);
- `<titolo>` descrive il contenuto;
- l'estensione di default è `.md`. Un agente può usarne altre (per esempio `.csv` o `.pdf`).

Esempio indicativo: `2026-12-19_clark-kent_<titolo>.md`.

Alcune cartelle hanno una **sottocartella per mese**, nel formato `AAAA-MM`. Sono queste:

- `06_Report`;
- `06_Report/Briefing`;
- `04_Social/Piani editoriali`.

Quindi un report di dicembre 2026 finisce in `06_Report/2026-12/`.

Due casi particolari:

- **Briefing su più clienti** (senza un cliente preciso) non va in una cartella cliente: va nella cartella Drive del **workspace**, che è impostata nelle impostazioni del workspace.
- **Senza cartella di output** il file non va su Drive: resta solo in HQ, e la run registra un evento che lo segnala.

## 5. Regole per non rompere gli agenti

- **Non rinominare o eliminare una cartella usata dagli agenti** senza aggiornare i loro manifest. Se la cartella non esiste più nel template, l'agente scriverebbe in un percorso che non c'è. Il test dei manifest (`pnpm --filter @hq/agents test`) controlla che le cartelle di output dichiarate dagli agenti esistano nel template.
- Le cartelle di output sono dichiarate nei manifest, nel campo `output.folder` (per esempio `06_Report` per Clark Kent). Prima di cambiare una cartella, cerca nei manifest in `agents/` dove viene usata.
- Dopo aver cambiato il template, verifica con `pnpm test` che tutto passi.

## 6. Verifica

1. Salva il template dalla schermata **Team**.
2. Apri la scheda di un cliente di prova e premi **Crea le cartelle mancanti**.
3. Controlla su Drive (o nella cartella simulata `workspace/drive-sim/`, in modalità simulata) che compaiano solo le cartelle nuove e che quelle esistenti non siano duplicate.
4. Esegui:

```bash
pnpm test
```

---

## Punti da confermare

- Il comportamento sulle cartelle rinominate (sezione 3) è dedotto dal codice, non ancora provato su Drive vero.
- Il template è pensato per due livelli: non so se l'interfaccia lo impedisce in ogni caso (per esempio con un'importazione). La regola di due livelli è quella mostrata dalla schermata Team.
