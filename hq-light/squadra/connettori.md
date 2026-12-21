<!-- File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md). -->

# Connettori

Dal registro della versione web (`packages/connectors/registry.json`). La guardia (`.claude/hooks/guardia.mjs`)
lascia passare le letture conosciute, chiede il permesso al Capo per ogni scrittura e blocca un agente che usa un
connettore che non è suo. Gli strumenti di un connettore che il registro non elenca seguono i normali permessi.

| Connettore | Strumenti di lettura | Strumenti di scrittura | Chi lo usa |
|---|---|---|---|
| Google Drive (`google-drive`) | 0 | 0 | Gus, Vera, Mira, Nina, Zeno, Orso |
| GoHighLevel (`ghl`) | 3 | 1 | Nilo, Gus, Rio, Vera, Eco, Mira, Nina, Iris, Bruno |
| Meta Ads (`meta-ads`) | 66 | 55 | Teo, Kai, Sole, Pia, Gus, Mira, Dario |
| ElevenLabs (`elevenlabs`) | 0 | 8 | Eco |
| MuAPI (`muapi`) | 0 | 0 | Kai, Sole, Pia |
| Higgsfield (`higgsfield`) | 0 | 8 | Kai, Sole, Pia |
| Gmail (`gmail`) | 10 | 23 | Mira, Nina |
| Google Calendar (`google-calendar`) | 0 | 0 | Mira |
| Google Business Profile (`google-business`) | 0 | 0 | Nilo |
| Asana (`asana`) | 0 | 0 | nessuno |
| Dropbox (`dropbox`) | 4 | 18 | nessuno |

Letture GoHighLevel ammesse con `execute_operation`: `get-workflow-definition`, `get-workflow-log-statistics`, `get-workflow-step-types`, `getFunnels`, `getPagesByFunnelId`, `getPagesCountByFunnelId`, `get-custom-fields`, `get-pipelines`, `get-forms`, `get-surveys`.
Ogni altra operazione GHL è una scrittura.
