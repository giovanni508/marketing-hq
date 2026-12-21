# Cosa permette il connettore GHL e cosa si fa nel browser

Fonti:
- catalogo del **server MCP ufficiale di HighLevel** (`https://services.leadconnectorhq.com/mcp/anthropic/v2`), con `search_operations` e `describe_operation` (19/12/2026);
- prove su un sotto-account di prova («Account Test»), 21/12/2026: oggetti `HQ-TEST …` creati e cancellati, nessun invio, nessun workflow pubblicato;
- documentazione ufficiale: https://marketplace.gohighlevel.com/docs/other/mcp, https://marketplace.gohighlevel.com/docs/llms/v3/workflows.md.

Il server v2 espone quattro strumenti generici: `list_locations`, `search_operations`, `describe_operation` ed `execute_operation` (con anteprima `dryRun`). Dietro ci sono centinaia di operazioni dell'API pubblica. Autenticazione OAuth con gli scope scelti al collegamento. Ogni scrittura richiede una chiave di idempotenza: nelle bozze di HQ Lab la mette il runner.

Legenda: ✅ provata sul sotto-account di prova · ⛔ errore · 🔍 solo descritta.

## 1. Matrice per azione

| Azione | Verdetto | Operazioni | Esito delle prove |
|---|---|---|---|
| `monta-email` | Connettore | `create-email-template`, `update-email-template` | create ✅ 201; update 🔍. `test-email-template` mai: invia una mail vera |
| `crea-workflow-bozza` | Connettore **solo con la beta** Workflow API; senza, browser | `create-workflow`, `update-workflow-definition` | ⛔ 403 `WORKFLOW_API_NOT_ENABLED_FOR_LOCATION` senza beta |
| `configura-crm` | Connettore; smart list nel browser | `create-pipeline`, `update-pipeline`, `create-tag`, `locations.create-custom-field`, `locations.update-custom-field`, `create-custom-value`, `update-custom-value` | create ✅ per pipeline, tag, campo, valore; update 🔍 |
| `monta-funnel` | **Solo browser**; il connettore verifica | `getFunnels`, `getPagesByFunnelId`, `getPagesCountByFunnelId` (letture) | letture ✅ |
| `form-calendari` | Calendari con il connettore; form, survey, notifiche nel browser | `create-calendar`, `update-calendar` | create ✅ 201; `create-event-notification` ⛔ non eseguibile |
| `attiva-pubblica` | Connettore con la beta; senza, browser; funnel solo browser | `update-workflow-status` | 🔍 (403 senza beta, per deduzione) |
| `report-test` (in arrivo) | Connettore in parte + browser | `create-contact`, `get-contact`, `add-contact-to-workflow`, `delete-contact-from-workflow`, `delete-contact` | create e delete del contatto ✅; `add-contact-to-workflow` raggiungibile senza beta |

## 2. Corpi utili

**`create-email-template`** (scope `emails/templates.write`): obbligatori `name`, `editorType` (`html` | `builder` | `text`); facoltativi `editorContent`, `subjectLine`, `previewText`, `fromName`, `fromEmail`, `parentFolderId`. `locationId` lo mette la sessione. Merge field in Handlebars; nel JSON del `builder` ogni nodo vuole la sua voce in `attrs`, i pulsanti `mj-button` con `redirectAction`, le immagini un `src` https pubblico.

**`create-workflow`** (scope `workflows.write`): obbligatori `name` (max 500), `source: {system}`, `triggers` (anche vuoto), `actions` (`{id, type, name?, attributes}`), `edges` (`{from, to, branch?, goto?}`); facoltativi `settings` (`allowReEntry`, `stopOnResponse`, `timezone`), `folderName` o `folderPath`. Niente `version` nella creazione. Nasce sempre in `draft`. La definizione si valida tutta prima di salvare: se è rifiutata non si crea nulla. **La chiave di idempotenza non deduplica**: due create uguali fanno due workflow.

**`update-workflow-definition`**: solo su bozze; `version` letta e rimandata uguale (vecchia → 422).

**`update-workflow-status`** (scope `workflows.publish`): path `workflowId`, body `status` (`published` | `draft`). Pubblicare valida la definizione e **attiva i trigger**: 422 se non valida, 409 se bloccato.

**`create-pipeline`** (scope `pipelines.create`): `name`, `stages[]` (`{name, position, showInFunnel?, showInPieChart?}`), `showInFunnel`, `showInPieChart`. Nomi unici per Location senza distinguere maiuscole. In `update-pipeline` gli `stages` vanno tutti, con gli id esistenti.

**`create-tag`** (scope `locations/tags.write`): `name`. **Salvato in minuscolo.**

**`locations.create-custom-field`** (scope `locations/customFields.write`): `name`, `dataType` (TEXT, LARGE_TEXT, NUMERICAL, PHONE, MONETORY, CHECKBOX, SINGLE_OPTIONS, MULTIPLE_OPTIONS, FLOAT, DATE, TEXTBOX_LIST, FILE_UPLOAD, SIGNATURE, RADIO), `model` (`contact` | `opportunity`), `placeholder`, `position`, opzioni per tipo (nome del campo da `describe_operation`).

**`create-custom-value`** (scope `locations/customValues.write`): `name`, `value`. Chiave risultante `{{ custom_values.<nome> }}`.

**`create-calendar`** (scope `calendars.write`): `name`; `calendarType` (`event`, `round_robin`, `personal`, `collective`, `class_booking`, `service_booking`: tutti tranne `event` vogliono `teamMembers[]` con `userId`, `personal` esattamente uno); `isActive` (false = spento), `slug`, `slotDuration`, `slotInterval`, `slotBuffer`, `preBuffer`, `autoConfirm`, `allowReschedule`, `allowCancellation`, `formId`, **`googleInvitationEmails: false` sempre esplicito** (senza, GHL lo salva a `true`). `openHours` e `availabilities` sono deprecati.

## 3. Letture ammesse (solo GET, `path` e `query`)

| Operazione | Note |
|---|---|
| `get-workflow` | Elenco con id, nome, stato, date, `uiUrl`. **Funziona senza la beta** |
| `get-workflow-definition`, `get-workflow-log-statistics`, `get-workflow-step-types` | Beta dei workflow; le statistiche vogliono `workflowId` |
| `getFunnels` | `query.type` obbligatorio (`funnel` o `website`) |
| `getPagesByFunnelId` | `query` obbligatori `funnelId`, `limit`, `offset` |
| `getPagesCountByFunnelId` | — |
| `get-custom-fields`, `get-pipelines`, `get-forms`, `get-surveys`, `get-calendars` | — |
| `get-location-tags` | Tag in minuscolo |
| `list-email-templates` | Massimo 20 per pagina (`limit`, `offset`) |
| `get-email-template` | Contenuto: link di disiscrizione, mittente |

Non ammesse: `search-workflows`, `validate-workflow-definition`, `search-contacts-advanced` (POST con corpo; la ricerca contatti restituisce sempre almeno un contatto completo, cioè dati personali), log per contatto, invii di form e survey.

## 4. Procedure del browser (tutte **da verificare nel browser**)

Etichette e menu cambiano spesso e possono essere in italiano se l'interfaccia è localizzata. Nel piano vanno ruolo e nome letti con `browser_snapshot`. Dominio `app.gohighlevel.com`; URL `/v2/location/<locationId>/…`.

**Workflow in bozza (senza beta)**
1. Apri `https://app.gohighlevel.com/v2/location/<locationId>/automation/workflows`.
2. Entra nella cartella `HQ Lab` (se manca, «Create Folder» → `HQ Lab` → Save).
3. «+ Create Workflow» → «Start from Scratch».
4. Clic sul nome in alto → `[HQ] <nome>` → invio.
5. «Add New Trigger» → tipo (es. «Contact Tag», «Form Submitted») → «Add filters» → «Save Trigger».
6. «+» sotto il trigger → azione («Add Contact Tag», «Wait», «Send Email», «If/Else») → pannello di destra → «Save Action». Un «+» per ramo negli If/Else.
7. Scheda «Settings»: Allow re-entry, Stop on response, finestra oraria. «Save».
8. **Interruttore su Draft. Mai «Test Workflow».** «Save».
9. Verifica: `get-workflow` mostra `status: "draft"`.

**Pubblicare un workflow (solo con `attiva-pubblica` approvata)**: apri il workflow (`uiUrl`) → interruttore da «Draft» a «Publish» → «Save». Verifica con `get-workflow` (`published`).

**Smart list**: Contacts → Smart Lists → «More Filters» / «Add filter» (campo, operatore, valore per ogni filtro) → «Save as Smart List» → `[HQ] …` → Save.

**Funnel e pagine**
1. Sites → Funnels → «+ New Funnel» → «From Blank» → `[HQ] <nome>` → Create.
2. «+ Add New Step» → nome e percorso → «Create Funnel Step».
3. «Edit» sullo step (builder): «+ Add Section» → «+ Add Row» → «+ Add Element» (Headline, Paragraph, Button, Image, Form, «Custom JS/HTML»).
4. Se il design non si rifà con il builder: elemento «Custom JS/HTML» con l'HTML approvato per intero (al massimo 5.000 caratteri per passo `fill`; oltre, la bozza resta manuale).
5. «Save» e «Preview». Mai collegare domini o pubblicare finché il Capo non approva: con un dominio collegato una pagina salvata può essere già raggiungibile (da verificare se il builder separa «Save» e «Publish»).
6. Verifica: `getFunnels` (`type=funnel`) per l'id, poi `getPagesByFunnelId` (`funnelId`, `limit=20`, `offset=0`).

**Form**: Sites → Forms → Builder → «+ Add Form» → «Start from scratch» → `[HQ] …`; trascina i campi (Full Name, Email, Phone, personalizzati, «Terms & Conditions» non preselezionata); per ogni campo etichetta, placeholder, «Required»; scheda «Options»: azione dopo l'invio; «Save». Verifica con `get-forms`.

**Survey**: Sites → Surveys → Builder → «+ Add Survey»; come i form, con le slide («+ Add Slide») e la logica condizionale. Verifica con `get-surveys`.

**Notifiche del calendario**: Calendars → Calendar Settings → «⋮» sul calendario → Edit → «Notifications» → per ogni tipo (Booked, Confirmation, Cancellation, Reminder, Follow-up) destinatario, canale, template o testo → Save.

## 5. Accesso al browser

- Email, password e codice OTP che GHL manda per email al primo accesso da un nuovo dispositivo: li inserisce solo la persona, nel profilo del browser dell'agenzia. Se la pagina li chiede, la run si ferma con `needs_input`.
- Prima di cliccare si prende uno snapshot e si cercano gli elementi per testo visibile, non per posizione.

## 6. Altre aree del connettore (per gli altri agenti che usano GHL)

| Area | Cosa si può fare via connettore | Operazioni (id) | Cosa manca | Alternativa |
|---|---|---|---|---|
| **Contatti di prova** | Creare, aggiornare ed eliminare contatti, toglierli da workflow e campagne | `delete-contact`, `delete-contact-from-workflow`, `remove-contact-from-every-campaign` (creazione e aggiornamento con le operazioni dei contatti) | — | — |
| **Conversazioni** | Inviare messaggi (SMS, email, WhatsApp), creare e aggiornare conversazioni | `send-a-new-message`, `create-conversation`, `update-conversation` | — | Ogni invio è un'azione reale: solo dopo approvazione. In `send-a-new-message` il canale è `body.type`; per le email il corpo va in `html` con `subject` (pagina "Send a new message" del marketplace). Da una run HQ Lab invia solo SMS (`docs/CONNETTORI.md` §6) |
| **Social Planner** | Creare e modificare post, code, commenti e risposte | `create-post`, `edit-post`, `createQueueItem`, `create-comment` (da verificare sui post non pubblicati da GHL) | — | Alternativa per Instagram quando il connettore Meta non pubblica su IG. `accountIds` devono essere account collegati alla Location; per Instagram il media è obbligatorio e servono account Business o Creator (documentazione "Create post" del marketplace, help 48001213003) |
| **Recensioni (Reputation)** | Nel connettore: niente. Esistono solo le recensioni dei prodotti dell'e-commerce (`get-product-reviews`), che sono un'altra cosa | — | Leggere le recensioni Google e Facebook, rispondere, inviare richieste di recensione | API pubblica **v3** di sola lettura per le recensioni (annunciata il 16/12/2026, scope `reputation/reviews.readonly`, non ancora nel connettore); risposte e invio delle richieste via API sono nella sezione "What's Coming Next" dello stesso annuncio, senza data. Risposte manuali da Reputation → Recensioni oppure API Google Business Profile (`updateReply`). Richieste di recensione con un workflow e l'azione "Review Request" (nome predefinito "Send Review Request", help 155000003291), oppure con `send-a-new-message` più il link |

## Note

- Scope utili al collegamento: `workflows.readonly`, `workflows.write`, `workflows.publish` (solo chi può attivare), `emails/templates.write`, `calendars.write`, `locations/customFields.write`, `locations/customValues.write`, `locations/tags.write`, `pipelines.create`, `contacts.write`.
- Quando un'operazione ha `requiresApproval: true` nello schema, in HQ Lab corrisponde a una bozza da far approvare prima dell'esecuzione.
