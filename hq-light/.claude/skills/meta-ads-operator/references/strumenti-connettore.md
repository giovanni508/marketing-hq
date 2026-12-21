# Connettore Meta ufficiale: strumenti, campi da verificare, errori

Fonte: documentazione pubblica di Meta sull'Ads MCP Server, letta il 21/12/2026. Meta pubblica nomi e descrizioni degli strumenti, **non i parametri**. Tutto ciò che dipende dallo schema reale è segnato **DA VERIFICARE**. Lo schema si legge sul computer della squadra con `ToolSearch` (caricare lo schema non chiama Meta) e poi si scrive qui.

## Cos'è

- Server MCP ospitato da Meta: `https://mcp.facebook.com/ads`. In claude.ai si chiama «META». In Claude Code gli strumenti si chiamano `mcp__claude_ai_META__ads_…`.
- Accesso: OAuth della persona (Facebook Login for Business). Permessi minimi: `ads_mcp_management` più `ads_read`; per scrivere serve `ads_management`.
- La persona vede tutti gli account a cui ha accesso (in agenzia: tutti i clienti). Per questo la guardia controlla l'account **in ogni chiamata**: deve essere quello agganciato al cliente.
- Meta rilascia gli strumenti agli account "gradualmente": un account può non avere ancora `ads_update_entity`. È uno dei casi del ripiego nel browser.
- Gli strumenti `meta_ads_*` (connettore di Higgsfield) **non sono di Dario**: lavorano su un collegamento unico e non sull'account del cliente.

## Strumenti

| Strumento | Tipo | Per chi | Note |
|---|---|---|---|
| `ads_get_field_context` | lettura | sì, senza account | Metadati dei campi: tipo, filtrabilità, valori ammessi, livelli. Meta consiglia di chiamarlo prima di `ads_get_ad_entities` |
| `ads_get_help_article` | lettura | sì, senza account | Articoli di aiuto di Meta |
| `ads_get_ad_entities` | lettura | sì | Campagne, gruppi e annunci con metriche, filtri, breakdown, date. Strumento principale di reportistica |
| `ads_insights_performance_trend` | lettura | sì | Andamento di CPC, CPM, costo per risultato, ROAS, CTR |
| `ads_insights_anomaly_signal` | lettura | sì | Anomalie: base degli alert orari |
| `ads_account_get_activity_logs` | lettura | sì | Cronologia delle modifiche dell'account (come «Cronologia» di Gestione inserzioni), filtrabile per oggetto e finestra |
| `ads_insights_industry_benchmark`, `ads_get_opportunity_score` | lettura | facoltativi | Confronti di settore: solo come "benchmark da verificare" |
| `ads_get_ad_accounts` | lettura | **mai** | Elenca gli account di tutti i clienti. Lo usa solo il rilevamento degli account, mai una run |
| `ads_update_entity` | scrittura | sì, solo dopo l'ok | Aggiorna i campi di campagna, gruppo o annuncio. Per Dario: `status: "PAUSED"` su un annuncio. Il budget per ora è negato dalla guardia |
| `ads_activate_entity` | spesa | **mai** | Passa un oggetto da pausa ad attivo: inizia a spendere |
| `ads_create_campaign` | scrittura | Tony, solo dopo l'ok | Solo la campagna, `status: "PAUSED"`, senza budget né date (forma sotto). Gruppi e annunci: piano del browser |
| altri `ads_create_*`, `ads_duplicate_entity`, `ads_apply_recommendation`, `ads_boost_ig_post` | scrittura o spesa | **mai** | Creano o spendono |

## Forma della pausa (quella che la guardia ammette)

```json
{ "tool": "ads_update_entity", "args": { "ad_account_id": "act_1234567890", "entity_id": "120210000000000412", "status": "PAUSED" } }
```

Nessun altro campo. La guardia confronta `ad_account_id` con l'account del cliente e con `adAccountId` della bozza, `entity_id` con `annuncio.id`.

## Forma della creazione della campagna (Tony)

```json
{ "tool": "ads_create_campaign", "args": { "ad_account_id": "act_1234567890", "name": "[HQ] Palestra Demo Pilota · Trimestrale · 2027-01", "objective": "OUTCOME_LEADS", "status": "PAUSED", "special_ad_categories": [], "buying_type": "AUCTION", "is_adset_budget_sharing_enabled": false } }
```

Campi ammessi dalla guardia: solo questi (`META_CAMPAIGN_FIELDS`). Un solo ad account, agganciato al cliente; `status` solo `PAUSED`; `name` identico a `nome_campagna` e con il prefisso `[HQ]`; `objective` `OUTCOME_…`; budget condiviso solo `false`. DA VERIFICARE sullo schema: nomi dei campi, formato di `special_ad_categories` (lista vuota o `["NONE"]`), cosa restituisce (id della campagna).

## Campi DA VERIFICARE sullo schema reale

1. `ads_update_entity`: nome del campo dell'account (`ad_account_id`? con o senza `act_`?), nome del campo dell'id (`entity_id`?), presenza di un campo tipo (`entity_type: campaign | adset | ad`).
2. Forma dei campi da aggiornare: chiavi in alto (`status`, `daily_budget`) o un oggetto (`fields`, `updates`).
3. **Unità del budget**: la Graph API usa le unità minori della valuta (centesimi per EUR). Il connettore potrebbe usare euro. Un errore moltiplica o divide il budget per 100: per questo la scrittura del budget dal connettore resta negata finché non è verificata.
4. Valori di `status` ammessi in scrittura. Se lo schema lascia passare `ACTIVE`, lo nega comunque la guardia.
5. Cosa restituisce una scrittura (oggetto aggiornato, `success: true`).
6. Se il server chiede conferma (elicitation) anche per `ads_update_entity`: in una run senza persona potrebbe bloccare.
7. `ads_get_ad_entities`: nome del parametro dell'account, filtro per id, campi `daily_budget`, `lifetime_budget`, `effective_status`, `learning_stage_info`.

## Errori Graph noti

| Codice | Significato | Cosa fa Dario |
|---|---|---|
| `#10` | Permesso negato o funzione non abilitata (anche: regole MCP non disponibili per il business) | `blocked` con il motivo; nel caso di una scrittura, ripiego nel browser alla prossima bozza |
| `#200` | Permessi insufficienti sull'oggetto o sull'account (manca `ads_management` o l'account non è tra quelli della persona) | `blocked`: "l'ad account del cliente non è tra quelli che il Meta collegato vede" |
| `#17` | Limite di richieste dell'utente raggiunto | Niente nuovi tentativi nella stessa run: limite nel report, si riprova alla run successiva |
| `#341` | Limite dell'applicazione raggiunto | Come `#17` |

Ogni errore va nei `limiti` o nel motivo del `blocked`, mai coperto con dati stimati.

## Regole MCP di Meta (difesa in più, impostate a mano dal Capo)

Meta permette di limitare ciò che un agente AI può fare su un ad account («Ads MCP server rules», endpoint `.../accounts/act_<id>/ads_mcp_rules`). Azioni: `edit_budget` (variazione percentuale massima, variazione assoluta, tetto), `edit_status`, `edit_targeting`, `edit_creative`, `create_*`, `all`. Proposta per gli account dei clienti, fuori dalle run:

- `edit_budget` con `percentage_change` uguale alla variazione massima del cliente (20%) e un tetto giornaliero;
- `edit_targeting` ed `edit_creative` negati;
- **non** `edit_status`: bloccherebbe anche la pausa.

Se una regola blocca una scrittura, Meta risponde con un errore: Dario lo riporta e la volta successiva prepara il piano del browser.
