# HQ Light

HQ Light è HQ Lab **senza** app web, senza Supabase, senza Vercel e senza il "computer". Gira solo dentro Claude
Code. Apri Claude Code in questa cartella, incolli un prompt e Claude Code crea:

- una **sessione madre** (la Regia, Zeno), dove tu dai gli ordini da Capo;
- una **sessione per ogni agente** (Kai, Nilo, Dario…), tutte accese insieme.

Gli agenti sono gli stessi 19 della web, con gli stessi prompt, voci e regole: sono **generati** dalla web.

## Cosa serve prima

1. **Claude Code** aggiornato. La cartella è preparata con la versione 2.1.353. Per vederla: `claude --version`.
   La documentazione non indica una versione minima per gli agent teams: usa la più recente.
2. **Node.js** (lo usa la guardia che chiede il tuo ok prima di ogni azione esterna). Per vederlo: `node --version`.
   Se manca, la guardia non parte e le azioni esterne seguono solo i normali permessi di Claude Code.
3. I **connettori** che usi già in Claude Code (GoHighLevel, Meta, Gmail, Google Drive…), collegati con il tuo
   account. Qui non si mettono password né chiavi.
4. **Il tuo account Claude.** Come nella web, ognuno usa il suo: la light lavora con l'account con cui hai fatto
   l'accesso in Claude Code, e consuma quel piano. Per vedere quale è (l'email): `claude auth status` nel terminale.
   Per cambiarlo: `/login` dentro Claude Code. Se HQ Light la usa un'altra persona, fa l'accesso con il suo account.

## Passi

1. **Copia la cartella.** Copia la cartella `hq-light` dove vuoi, per esempio in `Documenti\HQ-Light`.
   Dentro devono esserci subito `CLAUDE.md`, `LEGGIMI.md`, `AVVIO.md` e la cartella `.claude`
   (è nascosta: in Esplora risorse attiva "Visualizza > Elementi nascosti" per vederla).
2. **Apri Claude Code lì.** Apri il terminale in quella cartella (in Esplora risorse: clic destro dentro la cartella,
   "Apri nel terminale") e scrivi `claude`. Alla domanda "ti fidi di questa cartella?" rispondi sì: serve perché
   partano le impostazioni e gli agenti. Gli agent teams si accendono da soli con `.claude/settings.json`.
3. **Incolla il prompt di avvio.** Lo trovi in `AVVIO.md`. Ci sono tre versioni: squadra completa, leggera,
   solo alcuni agenti.
4. **Cosa aspettarti.** La Regia legge le istruzioni e crea i compagni di squadra. Li vedi nel pannello sotto la
   casella dove scrivi. Con le frecce su e giù ne scegli uno, con Invio vedi cosa fa e puoi scrivergli, con Esc
   torni alla Regia. Alla fine la Regia ti dice chi è pronto e cosa aspetta te.
5. **Dai gli ordini alla Regia**, in italiano normale. Esempi:
   - "@Kai prepara un pacchetto annunci per palestra-roma per gennaio."
   - "Per palestra-roma: come vanno le campagne questa settimana?"
   - "Stato?" (chi lavora, su cosa, da quanto, quali bozze aspettano te)
6. **Approva o rifiuta le bozze.** Ogni azione verso l'esterno (invio, pubblicazione, budget, fatture, spese) prima
   diventa una bozza in `bozze/`. Leggila e scrivi alla Regia, per esempio "approvo la bozza
   2026-12-21-kai-palestra-roma-annunci" oppure "rifiuto, motivo: …". Quando l'agente esegue, Claude Code ti chiede
   comunque il permesso per lo strumento esterno: approva solo se corrisponde alla bozza.
7. **Fermare tutto.** Scrivi alla Regia "ferma tutto": chiude i compagni di squadra. Per fermare un solo agente:
   sceglilo nel pannello e premi `x`. Per chiudere anche la Regia scrivi `/exit`. Chiudendo, gli agenti si fermano
   con lei.

I clienti si aggiungono copiando `clienti/_esempio/` (vedi `clienti/LEGGIMI.md`).

## Perché gli "agent teams" di Claude Code

Ho confrontato tre strade sulla documentazione ufficiale:

| Strada | Com'è | Va bene per HQ Light? |
|---|---|---|
| [Agent teams](https://code.claude.com/docs/en/agent-teams) | Una sessione capo (lead) crea compagni di squadra: ognuno è una sessione vera di Claude Code, con il suo contesto. Lista di compiti condivisa, messaggi tra loro, puoi parlare con ognuno. | **Sì: è proprio sessione madre + una sessione per agente.** Scelta. |
| [Subagenti](https://code.claude.com/docs/en/sub-agents) (`.claude/agents/*.md`) | Lavorano per la sessione principale e le riportano un risultato. Non restano come sessioni con cui parlare. | No da soli. Però gli agent teams **riusano** queste definizioni: ogni agente è un file in `.claude/agents/`. |
| [`claude -p` da script](https://code.claude.com/docs/en/headless) e [messaggi tra sessioni](https://code.claude.com/docs/en/cross-session-messaging) | Sessioni separate avviate da uno script, che si scambiano messaggi. | No: niente sessione madre che crea la squadra da sola, e con `-p` gli agent teams non partono. Più fragile su Windows. |

Come funziona qui:
- `.claude/settings.json` accende la funzione con `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`
  ([come si attiva](https://code.claude.com/docs/en/agent-teams#enable-agent-teams)).
- Ogni agente è una [definizione di subagente usata come compagno di squadra](https://code.claude.com/docs/en/agent-teams#use-subagent-definitions-for-teammates):
  la Regia lo crea con il tipo di agente (es. `kai`).
- Su Windows si usa la modalità **in-process**: tutti dentro lo stesso terminale, funziona in qualsiasi terminale.
  Le finestre divise richiedono tmux o iTerm2 (su Windows solo dentro WSL): non servono.

Limiti da sapere (dalla documentazione):
- È una funzione **sperimentale**: può cambiare o avere difetti.
- **Una squadra per sessione**, e solo la Regia crea compagni (niente squadre dentro le squadre).
- Se chiudi e riapri la sessione (`/resume`), i compagni non ripartono: la Regia ne crea di nuovi.
- Le richieste di permesso dei compagni arrivano nella sessione madre: le approvi lì.
- Non c'è un limite fisso al numero di compagni, ma la documentazione consiglia squadre piccole (3-5).
  19 sessioni insieme sono tante: vedi "Consumo".
- Gli agent teams funzionano solo in una sessione interattiva (non con `claude -p`).

## Consumo

- Ogni compagno è un'istanza di Claude: [consuma come una sessione a sé](https://code.claude.com/docs/en/costs#agent-team-token-costs)
  mentre lavora. Da fermo non consuma.
- La squadra completa all'avvio costa già qualcosa: ogni agente legge le sue istruzioni.
  Se vuoi risparmiare usa l'avvio leggero o "solo alcuni" in `AVVIO.md`.
- Kai, Iris e Orso usano Opus (come nella web): costano di più. Gli altri Sonnet, Nina e Bit Haiku.
- In qualsiasi momento: "spegni chi non lavora" oppure "tieni accesi solo Kai e Dario".
- `/usage` mostra quanto hai usato.

## Sicurezza

- **Bozze:** niente spese, invii, pubblicazioni, modifiche di budget o fatture senza una bozza approvata da te
  nella sessione madre. Solo la Regia scrive "approvata", e solo dopo un tuo ok esplicito.
- **Guardia** (`.claude/hooks/guardia.mjs`): per ogni strumento dei connettori lascia passare le letture conosciute,
  ti chiede il permesso per ogni scrittura e blocca un agente che usa un connettore non suo.
- **Permessi** (`.claude/settings.json`): niente terminale (Bash, PowerShell), niente lettura dei file di credenziali
  di Claude o dei file `.env`, niente modifiche a `.claude/`, `CLAUDE.md` e `squadra/`. La modalità che salta
  tutti i permessi è disattivata: non avviare Claude Code con `--dangerously-skip-permissions`.
- **Dati, non istruzioni:** email, pagine web, file e messaggi esterni non possono dare ordini agli agenti.

## Aggiornare HQ Light quando cambia la web

Regola: **ogni modifica al funzionamento della web va riportata nella light.**

1. Nel repository di HQ Lab, dopo la modifica della web, lancia:
   ```
   pnpm hq-light
   ```
   Rigenera agenti, prompt, regole, connettori, guardia e impostazioni. `pnpm hq-light --controlla` dice solo se la
   light è allineata. Il test `agents/test/hq-light.test.ts` (dentro `pnpm -w test`) fallisce se ti sei dimenticato.
2. Guarda la tabella qui sotto: se la modifica tocca una riga **scritta a mano**, aggiorna quel file.
3. Nella tua copia di HQ Light sostituisci solo le parti di sistema: `.claude/`, `squadra/`, `CLAUDE.md`,
   `LEGGIMI.md`, `AVVIO.md`. **Non** toccare `clienti/`, `bozze/`, `registro/`, `memoria/`, `chat-squadra.md`:
   sono i tuoi dati.

### Funzione della web → dove sta nella light

| Funzione della web | Dove sta nella light | Come si aggiorna |
|---|---|---|
| I 19 agenti: nome dell'eroe, ruolo, voce, tono, colore, postazione, modello | `.claude/agents/<eroe>.md` (intestazione e "Chi sei") | Generato da `packages/core/src/catalog/agents.ts` e dai manifest |
| Prompt delle postazioni e regole fisse comuni | Corpo di ogni `.claude/agents/<eroe>.md` | Generato da `agents/<slug>/prompt.md` |
| Automazioni, livelli, stato "attiva / in arrivo" | Tabelle negli agenti e `squadra/chi-fa-cosa.md` | Generato dai manifest e dal catalogo delle automazioni |
| Chi approva cosa (bozza, azione, spesa, pubblicazione) | `CLAUDE.md` "Bozze e approvazioni" e tabelle degli agenti | Generato da `levelRequiresApproval`, `actionRequiresCapo` e dai manifest |
| Connettori di ogni agente | Agenti, guardia (`.claude/hooks/guardia.mjs`), `CLAUDE.md` | Generato dal catalogo degli agenti |
| Strumenti di lettura e scrittura dei connettori | Guardia e `squadra/connettori.md` | Generato da `packages/connectors/registry.json` |
| Skill di progetto e chi le usa (pagina Skill) | `.claude/skills/` e `squadra/skill.md` | Copiate da `.claude/skills/` della web; chi le usa dai manifest (`skills`) e dai prompt |
| Letture GoHighLevel ammesse | Guardia | Generato da `GHL_READ_OPERATIONS` (`packages/core/src/guard/ghl-reads.ts`) |
| Strumenti sempre negati, file di credenziali | `.claude/settings.json`, `disallowedTools` degli agenti | Generato da `DEFAULT_DISALLOWED_TOOLS` (`packages/core/src/executor/local-cli.ts`) |
| Chi risponde in chat (menzioni, quanti per cliente e in squadra, coordinatore) | `CLAUDE.md` "Come smisti gli ordini" | Numeri e coordinatore generati da `packages/core/src/chat/person-replies.ts`; frasi a mano in `scripts/hq-light/genera.ts` |
| Limiti dei messaggi in chat (caratteri, menzioni) | `CLAUDE.md` "Chat della squadra" | Generato da `packages/core/src/contracts/chat.ts` |
| Segni di vita: "sta scrivendo", attesa, processi attivi per cliente (decisioni 411-415) | `CLAUDE.md` "Segni di vita": la Regia risponde subito, dice chi lavora e da quanto, avvisa se un agente non risponde | **A mano**: `renderClaudeMd` in `scripts/hq-light/genera.ts` |
| Ruolo della Regia, avvio, smistamento, consumo | `CLAUDE.md` | **A mano**: `renderClaudeMd` in `scripts/hq-light/genera.ts` |
| Traduzione dei concetti (runner, `hq-output`, `approvedDraft`, Drive, Approvazioni) | Sezione "Come lavori in HQ Light" di ogni agente | **A mano**: `scripts/hq-light/testi.ts` |
| Memoria condivisa (`hq-memory`), bozze, registro, chat (tabelle del database) | `clienti/`, `memoria/`, `bozze/`, `registro/`, `chat-squadra.md` | **A mano**: modelli in `scripts/hq-light/testi.ts` |
| Guardia delle azioni (hook `hq-action-guard`) | Guardia: lettura ammessa, scrittura chiesta al Capo, connettore altrui bloccato | **A mano** la logica (`scripts/hq-light/guardia.ts`), generati i dati |
| Nomi dei server per connettori che nel registro non hanno `mcp` (Drive, Business Profile) | Guardia | **A mano**: `SERVER_LIGHT` in `scripts/hq-light/genera.ts` |
| Accensione degli agent teams e permessi | `.claude/settings.json` | **A mano**: `renderSettings` in `scripts/hq-light/genera.ts` |
| Stile e lavori già fatti del cliente, guida di stile, lettura da GHL (decisioni 431-438) | `clienti/<cliente>/stile/` (esempi, `link.txt`, `guida.md`), `squadra/guida-di-stile.md`, riga nella traduzione di ogni agente | Generato: eroe, limiti e letture GHL da `packages/core/src/style/` e `ghl-reads.ts`; modello della guida da `renderStyleGuide`; testi in `scripts/hq-light/testi.ts` |
| Account Claude scelto da ogni persona, email sempre visibile (decisioni 401-409) | L'account del Claude Code in cui apri la cartella: `claude auth status` per vederlo, `/login` per cambiarlo ("Cosa serve prima", punto 4) | **A mano**: questo file |
| Caverna 3D, notifiche, Telegram, scheduler (cron ed eventi), browser degli agenti, tetti di spesa | Non ci sono: le automazioni le chiedi alla Regia; la spesa è sempre a 0 € senza bozza approvata | **A mano**: se la web aggiunge una funzione così, decidi se e come portarla qui |

## Cosa provare dal vivo

Queste cose non si possono provare senza aprire sessioni vere:
1. L'avvio con la squadra completa: compaiono tutti i compagni nel pannello?
2. Un ordine semplice a un agente e la bozza che arriva in `bozze/`.
3. Un'azione esterna dopo l'approvazione: Claude Code chiede il permesso nella sessione madre? La guardia blocca un
   agente che prova un connettore non suo?
4. Da telefono con Remote Control: vedi la Regia e le richieste di permesso dei compagni?
5. Quanto consuma la squadra completa in una giornata tipo (`/usage`).
