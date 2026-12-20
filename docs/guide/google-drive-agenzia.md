# Google Drive di un'agenzia (guida per il Capo)

Ogni agenzia ha **il suo** collegamento a Google Drive. Lo prepari tu, una volta, nel Google Workspace della tua agenzia (Focusin: `focusinagency.it`, Sales Process: `salesprocess.it`); poi ogni collega lo collega dal proprio computer con due clic.

**Perché così.** Un progetto Google «Esterno» in prova fa scadere il collegamento ogni 7 giorni e, per pubblicarlo, Google chiede una verifica a pagamento. Un progetto **«Interno»**, dentro il Workspace dell'agenzia, è gratuito, non scade e non richiede nessuna verifica: possono usarlo solo le persone di quel Workspace.

Ti serve: un account Google Workspace dell'agenzia con cui puoi aprire Google Cloud (di solito l'amministratore del dominio). Costo: 0 €.

---

## 1. Crea il progetto

1. Apri <https://console.cloud.google.com/> con l'account del **Workspace dell'agenzia** (non un Gmail personale).
2. In alto, il selettore dei progetti → **Nuovo progetto**. Nome: `HQ Lab`. Organizzazione: quella dell'agenzia. **Crea**.
3. Controlla che il progetto nuovo sia quello selezionato.

## 2. Abilita la Google Drive API

1. Menu **API e servizi** → **Libreria**.
2. Cerca **Google Drive API** → **Abilita**.

## 3. Schermata di consenso: tipo «Interno»

1. Menu **API e servizi** → **Schermata consenso OAuth** (in alcune versioni: **Google Auth Platform** → **Branding** e **Pubblico**).
2. Tipo di utente: **Interno**. Se vedi solo «Esterno», il progetto non è dentro il Workspace dell'agenzia: torna al passo 1 e scegli l'organizzazione giusta.
3. Nome dell'app: `HQ Lab`. Email di assistenza e contatto: la tua. **Salva**.
4. Negli **ambiti** (scope) aggiungi `https://www.googleapis.com/auth/drive` (è quello che serve per leggere e scrivere nelle cartelle dei clienti già esistenti).

## 4. Crea il client «App desktop»

1. Menu **API e servizi** → **Credenziali** → **Crea credenziali** → **ID client OAuth**.
2. Tipo di applicazione: **App desktop**. Nome: `HQ Lab computer`. **Crea**.
3. Google mostra due valori:
   - **ID client**: finisce con `.apps.googleusercontent.com`;
   - **Client secret**: comincia con `GOCSPX-`.

   Per le app desktop Google dice che il secret non è riservato, ma trattalo con cura: non scriverlo in chat, in email o in un documento condiviso.

## 5. Incollali in HQ Lab

1. In HQ Lab scegli la tua agenzia e apri **Team e workspace** → scheda **Google Drive dell'agenzia** (la vede e la modifica solo il Capo).
2. Incolla **ID client** e **Client secret** (il secret è un campo nascosto) → **Salva il client**.
3. La scheda passa a **Configurato**. Per cambiarlo premi **Sostituisci il client**; per toglierlo, **Rimuovi**.

Dopo il salvataggio il secret non si rivede più, nemmeno tu: se lo perdi, lo ricrei da Google Cloud (Credenziali → il client → aggiungi un nuovo secret) e lo incolli di nuovo. Gli altri membri vedono solo «Configurato» e l'ID con le prime cifre.

## 6. Poi ognuno collega Drive dal proprio computer

Ogni persona che opera (Capo, Manager, Operatore; non il Viewer) collega il **proprio** account Google dell'agenzia:

- con il comando unico di **Collega Claude**: alla fine ti chiede «Collegare Google Drive per _agenzia_ adesso? (S/N)»; oppure
- in qualsiasi momento, da PowerShell nella cartella `%USERPROFILE%\hq-lab`:

  ```powershell
  pnpm hq:computer drive login --agenzia <slug-dell-agenzia>
  ```

Si apre il browser: scegli l'account Google **di quell'agenzia**. La pagina **Collega Claude** mostra, per ogni agenzia, la spia di Drive: *Collegato*, *Da collegare* (con il comando esatto) o *Il Capo non l'ha configurato*.

Se hai appena configurato o cambiato il client, chi ha già il computer acceso lo **riavvia** (il Drive di un'agenzia si lega all'avvio) e rifà `drive login`: un collegamento fatto con il vecchio client non si rinnova con il nuovo.

---

## Domande frequenti

**«Interno» non c'è.** Il progetto non è nel Workspace dell'agenzia. Crealo con l'account del dominio (`@focusinagency.it`, `@salesprocess.it`) e controlla l'organizzazione al passo 1.

**Il collegamento scade?** Con «Interno» no. Se la spia diventa gialla («Da ricollegare») rifai `drive login` per quell'agenzia.

**Un collega ha un account Google di un'altra agenzia.** Non potrà collegare: i progetti «Interni» accettano solo il proprio dominio. Deve scegliere l'account dell'agenzia giusta.

**Dove stanno i miei dati?** ID client e secret stanno nel database di HQ Lab, mai leggibili con una query diretta: li legge solo il computer di chi opera in quell'agenzia, tramite una funzione del database, e solo per la propria agenzia. I **token** di Google non vanno mai in HQ Lab: restano nel portachiavi di Windows di ciascun computer.

**Non ho il Workspace.** Senza un Workspace il progetto può essere solo «Esterno», con i limiti sopra. In quel caso chiedi a chi gestisce HQ Lab.
