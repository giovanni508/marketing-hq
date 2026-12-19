# Changelog

Tappe della Fase 1 ("Fondamenta": team e Drive a costo zero), in ordine di data.
Le scelte complete sono in `docs/DECISIONI.md`, lo stato in `docs/STATO.md`.

## 2026-12-18

- **Fondamenta.** Monorepo pnpm con contratti tipizzati, schema del database con sicurezza per workspace (RLS), coda dei job con presa in carico atomica, seed generato dal codice.
- **Modalità simulata.** Database PGlite al posto di Supabase, e adattatori finti per Claude, Drive, Meta e GoHighLevel: si lavora e si testa senza credenziali e senza account veri.
- **Versioni fissate.** Node 24, pnpm 12, TypeScript 7 nel monorepo, Biome per lint e formattazione.
- **Dati demo.** Cliente pilota finto ("Palestra Demo Pilota") e tetto di spesa a 0 € per entrambi i workspace.
- **Caverna (frontend).** Next.js con la Caverna in tema scuro, livello di accesso ai dati su dati finti, scena 3D con passaggio automatico alla versione 2D.
- **3D, prima versione.** Personaggio originale per la postazione annunci (Kai), prodotto in Blender con script riproducibili.
- **Template Drive.** Aggiunte le sottocartelle "Piani editoriali" e "Briefing".
- **Repository.** Per ora solo locale.

## 2026-12-19

- **Spesa e tetti.** Una sola regola di spesa per tutta l'app. Tetto del workspace (0 € di default) e sotto-tetto facoltativo per cliente.
- **Formato di consegna.** Un solo formato per gli agenti (`hq-output/1`), una bozza per ogni voce. Autocritica obbligatoria prima della revisione.
- **Output su Drive.** Solo tramite una porta dedicata: cartelle mensili e nomi `AAAA-MM-GG_<agente>_<titolo>`.
- **Bozze approvate.** Esecuzione con presa in carico atomica e tentativi limitati. Le porte protette controllano che il payload corrisponda a quello approvato.
- **Schemi chiusi.** Lo schema JSON di ogni azione deve essere completo: campi sconosciuti o schema mancante fanno fallire la bozza.
- **Lancio in coda.** Lanciare un agente crea un job; la run nasce quando un computer con i connettori lo prende.
- **Guardia delle azioni.** Hook `hq-action-guard`: una scrittura passa solo se identica alla chiamata approvata, una volta sola. Ogni strumento non elencato è negato. Un'esecuzione conta come riuscita solo con una prova nel log.
- **Isolamento delle run.** Plugin e hook personali non entrano nelle run. Controllo della versione minima di Claude Code prima di ogni lancio.
- **Pubblicazione programmata.** Post Facebook programmati dal piano approvato. Se l'esito è incerto la bozza va in "da verificare", e solo il Capo la chiude.
- **Controlli sulle spese.** Costo ricalcolato dal listino, tetto per azione, pacchetto collegato alle creatività.
- **Stile 3D.** Approvato lo stile "più anime" (Kai v2). Poi la nuova direzione: personaggi chibi in tuta da supereroe originali e Caverna realistica, approvata da Giovanni. Avviata la produzione di Nilo, Mira e Orso e dei 15 ritratti degli altri agenti.
- **Connettori.** Registro con strumenti di lettura, scrittura e spesa. Meta Ads e GoHighLevel verificati e documentati in `docs/CONNETTORI.md`.
- **Agenti.** 19 manifest con prompt, rubriche ed evals. Skill `ghl-builder` per Giovanni. Agenti di sistema Alfred e Victor Stone.
- **Frontend.** Adeguamento ai contratti 1.1 (lancio in coda) e collegamento al backend simulato (BackendDataSource, RPC e SSE protetti), revisionato e unito su `main`.
- **Verifiche.** Al momento dell'ultimo aggiornamento di `docs/STATO.md`, `main` è verde: test, typecheck, lint e build.
- **Documentazione.** README della radice e guide per aggiungere un agente, un connettore o modificare il template delle cartelle.

## Ancora aperto

- Revisione e unione di `feat/backend-2` e `feat/frontend-backend`.
- Step 9: evals dei tre agenti pilota, giro end-to-end simulato, controllo a larghezza telefono.
- Collegamenti reali (Supabase, Google, GoHighLevel, Meta, cliente pilota): vedi `docs/DOMANDE.md`.
