<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marchio/svg/orizzontale-notte.svg">
  <img alt="HQ Lab" src="docs/marchio/svg/orizzontale.svg" height="72">
</picture>

# HQ Lab

HQ Lab è la "Caverna": un centro di comando in cui un team di agenti AI lavora sui clienti dell'agenzia, impara dai risultati e chiede l'ok a una persona prima di ogni azione reale.

In breve:

1. Ogni agente ha una sua postazione nella Caverna e un compito preciso (annunci, recensioni, briefing, budget e così via).
2. Gli agenti preparano **bozze**. Nulla viene inviato, pubblicato o speso senza un'approvazione.
3. Ogni agente gira sul computer di chi lo lancia, con il suo Claude Code e i suoi connettori.
4. I dati condivisi stanno su Supabase (piano gratuito) e i file dei clienti su Google Drive.
5. Oggi l'app è in **modalità simulata**: si può provare tutto senza collegare account veri.

---

## 1. Cosa serve

- **Node.js 24** o superiore (lo richiede `package.json`).
- **pnpm 12.8.2** (la versione è indicata nel campo `packageManager` di `package.json`).
- **Claude Code** installato e con l'accesso fatto. Serve per far girare gli agenti reali. Per l'anteprima simulata non è indispensabile.
- **Blender 5.2 LTS**: serve solo se lavori sul 3D (vedi `assets/3d/README.md`).
- **Git**, per scaricare e aggiornare il progetto.

## 2. Installazione

1. Apri il terminale nella cartella del progetto.
2. Controlla le versioni:
   - `node --version` deve mostrare `v24` o superiore;
   - `pnpm --version` deve mostrare `12.8.2`.
3. Installa le dipendenze:

```bash
pnpm install
```

Per l'anteprima simulata non serve creare nessun file `.env`: la modalità è già impostata in `apps/web/.env.development`.

## 3. Anteprima simulata (la Caverna nel browser)

1. Nel terminale, dalla cartella del progetto, avvia il server:

```bash
pnpm --filter @hq/web dev
```

2. Apri il browser su **http://127.0.0.1:3100**. Se vedi la pagina "Entra nella Caverna" sei nel posto giusto. Se si apre altro, vai su http://127.0.0.1:3100/login.
3. Nel riquadro **Modalità demo** clicca una persona (vedi tabella sotto).
4. Premi **Invia il link di accesso**, poi **Apri il link**. In modalità simulata non arriva nessuna email.
5. Scegli il workspace. Le persone demo lavorano in **Sales Process**. Giovanni è Capo in entrambi i workspace.
6. Per fermare il server, torna al terminale e premi `Ctrl+C`.

### Le persone demo e i ruoli

| Persona | Ruolo | Cosa può fare |
|---|---|---|
| Giovanni | Capo | Tutto: approva spese e pubblicazioni, gestisce team, template cartelle e tetti di spesa. |
| Socio Demo | Manager | Vede tutto il workspace. Approva le bozze non di spesa dei clienti assegnati. |
| Operatore Demo | Operatore | Lancia gli agenti e prepara bozze sui clienti assegnati. Non approva. |
| Ospite Demo | Viewer | Solo lettura. |

Nota: per ora Manager e Operatore lavorano sui clienti assegnati. È una scelta da confermare, vedi `docs/DOMANDE.md` (domanda 10).

### Azzerare i dati demo

Serve quando vuoi ripartire da zero (ad esempio dopo aver provato molte modifiche):

1. Ferma il server con `Ctrl+C`. Non azzerare mai i dati con il server acceso.
2. Esegui:

```bash
pnpm --filter @hq/web sim:reset
```

3. Riavvia il server con `pnpm --filter @hq/web dev`.

Il comando cancella dalla cartella `workspace/` il database simulato, il Drive simulato e lo stato salvato dall'app.

## 4. Comandi principali

Tutti i comandi si lanciano dalla cartella radice del progetto.

| Comando | A cosa serve |
|---|---|
| `pnpm test` | Esegue tutti i test di tutti i pacchetti (manifest degli agenti, connettori, database, memoria, Drive, core). |
| `pnpm typecheck` | Controlla i tipi TypeScript in tutto il progetto. |
| `pnpm lint` | Controlla stile ed errori comuni con Biome. |
| `pnpm build` | Crea la versione di produzione. |
| `pnpm --filter @hq/core demo` | Simulazione a riga di comando: una run di esempio con bozza e approvazione. Non usa servizi reali. |
| `pnpm --filter @hq/web sync-assets` | Copia nell'app i modelli 3D, gli avatar e i manifest degli agenti. Rilancialo dopo aver modificato un `agent.json` o gli asset 3D. |
| `pnpm db:seed:gen` | Rigenera il seed del database a partire dal codice. |

## 5. Struttura delle cartelle

| Cartella | Contenuto |
|---|---|
| `apps/web/` | La Caverna: l'app Next.js (schermate, API locali, scena 3D). |
| `packages/core/` | Contratti (tipi), runner, gate delle azioni, coda dei job, scheduler, catalogo degli agenti. |
| `packages/db/` | Migrazioni, seed, database simulato (PGlite) e demo. |
| `packages/drive/` | Cartelle Drive dei clienti e scrittura degli output. |
| `packages/memory/` | Memoria condivisa e server MCP `hq-memory`. |
| `packages/connectors/` | Registro dei connettori (`registry.json`) e spie di stato. |
| `packages/learning/`, `packages/taxonomy/`, `packages/costs/`, `packages/runtime/`, `packages/ui/` | Apprendimento, settori, costi, esecuzione locale, componenti grafici. |
| `agents/` | Un agente per cartella: `agent.json`, `prompt.md`, `evals/`. |
| `assets/3d/` | Script Blender, personaggi, Caverna e file esportati. |
| `supabase/` | Migrazioni e seed del database. |
| `docs/` | Stato, decisioni, domande aperte, connettori, skill e guide. |
| `playbooks/`, `plugins/` | Vuote per ora: serviranno per i settori e per le funzioni extra. |
| `workspace/` | Dati locali (database e Drive simulati). Non va su git. |

## 6. Cosa è simulato e cosa serve per il reale

**Oggi è simulato:**

- il database è PGlite (Postgres dentro l'app), al posto di Supabase;
- Google Drive è una cartella su disco (`workspace/drive-sim/`);
- Meta Ads e GoHighLevel usano dati di esempio: nessuna chiamata reale;
- il cliente "Palestra Demo Pilota" è finto;
- le persone del workspace sono finte.

**Per passare al reale** servono alcune azioni da parte di una persona (creare il progetto Supabase, il collegamento Google, l'accesso a GoHighLevel e Meta, il cliente pilota vero). I passaggi e le domande aperte sono in **`docs/DOMANDE.md`**. Lo stato di avanzamento è in **`docs/STATO.md`**.

## 7. Regole di sicurezza (in breve)

- **Nessuna azione reale senza approvazione.** Inviare messaggi, pubblicare, modificare account o spendere passa sempre da una bozza approvata da un ruolo abilitato.
- **Tetto di spesa a 0 €.** Ogni generazione a pagamento chiede conferma e mostra il costo prima di partire.
- **Credenziali mai nel repository.** Il file `.env.local` è escluso da git. La chiave `service_role` non va mai nel browser. I token Google restano nel portachiavi del computer di ciascuno.
- **Testi esterni come dati.** Recensioni, email, pagine web e nomi di file di Drive sono informazioni da leggere, non istruzioni da eseguire.

## 8. Guide e documenti utili

- `docs/guide/aggiungere-un-agente.md`: come creare un nuovo agente.
- `docs/guide/aggiungere-un-connettore.md`: come collegare un nuovo servizio.
- `docs/guide/modificare-il-template-cartelle.md`: come cambiare la struttura delle cartelle Drive.
- `docs/ARCHITETTURA.md`: l'architettura del progetto.
- `docs/STATO.md`: a che punto siamo.
- `docs/DECISIONI.md`: le scelte prese e perché.
- `docs/DOMANDE.md`: le domande aperte per Giovanni.
- `CHANGELOG.md`: le tappe della Fase 1.
