<!-- File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md). -->

# Connettori

Dal registro della versione web (`packages/connectors/registry.json`). La guardia (`.claude/hooks/guardia.mjs`)
lascia passare le letture conosciute e blocca un agente che usa un connettore che non è suo. Una scrittura passa da
sola solo se è di un agente che ha una bozza approvata dal Capo e non ancora eseguita con quello strumento nel campo
`strumenti:` (`connettore/strumento`; per GoHighLevel `ghl/execute_operation:<operationId>`); ogni altra scrittura è
bloccata, anche per la Regia. Uno strumento che il registro non elenca è trattato come scrittura se il nome lo dice
(send, publish, create, update, delete…); gli altri passano, tranne quelli di GoHighLevel.

| Connettore | Strumenti di lettura | Strumenti di scrittura | Chi lo usa |
|---|---|---|---|
| Google Drive (`google-drive`) | 0 | 0 | Gus, Vera, Mira, Nina, Zeno, Orso |
| GoHighLevel (`ghl`) | 3 | 1 | Nilo, Sole, Pia, Gus, Rio, Vera, Eco, Mira, Nina, Iris, Bruno |
| Meta Ads (`meta-ads`) | 64 | 50 | Teo, Kai, Sole, Pia, Gus, Mira, Dario |
| ElevenLabs (`elevenlabs`) | 0 | 8 | Eco |
| MuAPI (`muapi`) | 0 | 0 | Kai, Sole, Pia |
| Higgsfield (`higgsfield`) | 0 | 10 | Kai, Sole, Pia |
| Gmail (`gmail`) | 10 | 23 | Mira, Nina |
| Google Calendar (`google-calendar`) | 0 | 0 | Mira |
| Google Business Profile (`google-business`) | 0 | 0 | Nilo |
| Asana (`asana`) | 0 | 0 | nessuno |
| Dropbox (`dropbox`) | 4 | 18 | nessuno |

Post di Facebook e Instagram: li programma solo Sole, con `upload-media-content` e `create-post`. La guardia legge testo, file, data e canali dalla
bozza approvata, gli account dalla scheda del cliente, e scrive lei la chiamata. Gli id degli account li cerca solo la Regia
(`get-location`, `get-account`, `search-users`), senza email né telefoni.

Letture GoHighLevel ammesse con `execute_operation`: `get-workflow-definition`, `get-workflow-log-statistics`, `get-workflow-step-types`, `getFunnels`, `getPagesByFunnelId`, `getPagesCountByFunnelId`, `get-custom-fields`, `get-pipelines`, `get-forms`, `get-surveys`, `get-workflow`, `get-location-tags`, `list-email-templates`, `get-email-template`, `get-calendars`.
In più alcuni agenti leggono dati di persone, solo sulla Location scritta nella scheda di un cliente (riga
«Location GoHighLevel», con l'id):

| Dati di persone | Operazioni | Chi li legge |
|---|---|---|
| elenco dei contatti | `count-contacts`, `search-contacts-advanced` | Gus (senza nomi), Mira |
| trattative | `search-opportunity`, `get-opportunity` | Gus (senza nomi), Mira |
| appuntamenti | `get-calendar-events` | Nilo, Gus (senza nomi), Mira |
| incassi e fatture | `list-transactions`, `invoices.list-invoices`, `get-invoice` | Gus (senza nomi), Vera, Mira |
| conversazioni | `search-conversation`, `get-conversation`, `get-messages`, `get-message`, `get-email-by-id` | Nilo, Pia, Rio, Mira |
| scheda di un contatto | `get-contact`, `get-appointments-for-contact` | Nilo, Rio |
| esito dei post programmati | `get-post` | Sole (senza nomi) |

Prima che arrivi a Claude, `.claude/hooks/letture-ghl.mjs` toglie da queste risposte telefoni, email, indirizzi e dati
delle carte. Ogni altra operazione GHL è una scrittura.

Google Drive: ogni agente, anche chi non ha il connettore, può salvare gli output nella cartella del cliente
(`CLAUDE.md`, "Dove vanno gli output"). La guardia lascia passare senza chiedere: `create_file` con `parentId` (senza cambiare i permessi), `update_file` solo con `fileId`, `title`, `description`, `etag`, `get_file_metadata` e `search_files` con `excludeContentSnippets: true`. Cancellare, spostare, condividere o cambiare permessi resta
una scrittura: passa solo con una bozza approvata dal Capo.
