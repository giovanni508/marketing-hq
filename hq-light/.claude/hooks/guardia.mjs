// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// Guardia di HQ Light: hook PreToolUse su strumenti MCP, terminale e file delle bozze (decisioni 425, 458, 461, 462).

export const DATI = {
  "connettori": [
    {
      "id": "google-drive",
      "nome": "Google Drive",
      "server": [
        "googledrive",
        "gdrive"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": []
    },
    {
      "id": "ghl",
      "nome": "GoHighLevel",
      "server": [
        "ghl",
        "gohighlevel",
        "crm"
      ],
      "serverOspiti": [],
      "letture": [
        "list_locations",
        "search_operations",
        "describe_operation"
      ],
      "scritture": [
        "execute_operation"
      ]
    },
    {
      "id": "meta-ads",
      "nome": "Meta Ads",
      "server": [
        "metaads",
        "meta"
      ],
      "serverOspiti": [
        "claudeaihiggsfield",
        "claudeaihf"
      ],
      "letture": [
        "meta_ads_tools",
        "meta_ads_read",
        "ads_get_ad_accounts",
        "ads_get_ad_entities",
        "ads_get_ad_account_pages",
        "ads_get_ad_account_custom_audiences",
        "ads_get_custom_audience",
        "ads_get_custom_audience_adsets",
        "ads_get_ad_images",
        "ads_get_ad_videos",
        "ads_get_ad_preview",
        "ads_get_creatives",
        "ads_get_creative_ads",
        "ads_get_customconversions",
        "ads_get_datasets",
        "ads_get_dataset_details",
        "ads_get_dataset_quality",
        "ads_get_dataset_stats",
        "ads_get_errors",
        "ads_get_field_context",
        "ads_get_help_article",
        "ads_get_ig_accounts",
        "ads_get_ig_media",
        "ads_get_opportunity_score",
        "ads_get_pages_for_business",
        "ads_get_user_pages",
        "ads_get_whatsapp_accounts",
        "ads_get_async_result",
        "ads_insights_advertiser_context",
        "ads_insights_anomaly_signal",
        "ads_insights_auction_ranking_benchmarks",
        "ads_insights_industry_benchmark",
        "ads_insights_performance_trend",
        "ads_insights_performance_vs_peers",
        "ads_library_search",
        "ads_account_get_activity_logs",
        "ads_experiment_list_tests",
        "ads_experiment_abtest_get_test",
        "ads_experiment_lift_get_test",
        "ads_experiment_check_eligibility",
        "ads_pixel_event_read",
        "ads_pixel_parameter_read",
        "ads_permission_list_assigned_assets",
        "ads_permission_list_assigned_users",
        "ads_permission_list_business_users",
        "ads_catalog_list_catalogs",
        "ads_catalog_list_dpa_eligible_catalogs",
        "ads_catalog_list_guidance",
        "ads_catalog_list_image_templates",
        "ads_catalog_list_partner_integrations",
        "ads_catalog_list_product_feeds",
        "ads_catalog_list_product_sets",
        "ads_catalog_list_products",
        "ads_catalog_list_video_template_assets",
        "ads_catalog_list_video_templates",
        "ads_catalog_get_businesses",
        "ads_catalog_get_data_sources",
        "ads_catalog_get_diagnostics",
        "ads_catalog_get_dynamic_ads_health",
        "ads_catalog_get_feed_rules",
        "ads_catalog_get_product_feed_upload_sessions",
        "ads_catalog_get_suggested_filter",
        "ads_catalog_event_source_get",
        "ads_catalog_event_source_get_catalogs",
        "ads_catalog_event_source_get_health",
        "ads_catalog_event_source_get_recommendations"
      ],
      "scritture": [
        "meta_ads_write",
        "meta_ads_connect",
        "ads_create_campaign",
        "ads_create_ad_set",
        "ads_create_ads",
        "ads_create_creative",
        "ads_create_custom_audience",
        "ads_create_upload_url",
        "ads_finalize_upload",
        "ads_creative_upload_media",
        "ads_creative_create_image_variations",
        "ads_creative_update",
        "ads_creative_update_image_elements",
        "ads_creative_delete",
        "ads_update_entity",
        "ads_update_custom_audience",
        "ads_delete_custom_audience",
        "ads_activate_entity",
        "ads_duplicate_entity",
        "ads_apply_recommendation",
        "ads_boost_ig_post",
        "ads_dataset_create",
        "ads_dataset_update_automatic_matching",
        "ads_experiment_abtest_create_test",
        "ads_experiment_abtest_update_test",
        "ads_experiment_lift_create_test",
        "ads_pixel_event_create",
        "ads_pixel_event_update",
        "ads_pixel_event_delete",
        "ads_pixel_parameter_create",
        "ads_pixel_parameter_update",
        "ads_pixel_parameter_delete",
        "ads_fb_partner_permission_manager",
        "ads_ig_partnership_permission_manager",
        "ads_permission_preview_set_asset_permissions",
        "ads_catalog_create",
        "ads_catalog_create_feed_rule",
        "ads_catalog_create_product_feed",
        "ads_catalog_create_product_feed_upload_session",
        "ads_catalog_create_product_set",
        "ads_catalog_create_video_template",
        "ads_catalog_delete_product",
        "ads_catalog_delete_video_template",
        "ads_catalog_event_source_connect",
        "ads_catalog_event_source_disconnect",
        "ads_catalog_product_create",
        "ads_catalog_product_feed_delete",
        "ads_catalog_product_feed_delete_rule",
        "ads_catalog_product_set_delete",
        "ads_catalog_update_catalog",
        "ads_catalog_update_feed_rule",
        "ads_catalog_update_product",
        "ads_catalog_update_product_feed",
        "ads_catalog_update_product_set",
        "offer_report"
      ]
    },
    {
      "id": "elevenlabs",
      "nome": "ElevenLabs",
      "server": [
        "elevenlabs"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": [
        "creative_save_designed_voice",
        "agents_create",
        "agents_update",
        "agents_delete",
        "agents_publish_draft",
        "agents_create_phone_number",
        "agents_create_webhook",
        "voices_clone_in_browser"
      ]
    },
    {
      "id": "muapi",
      "nome": "MuAPI",
      "server": [
        "muapi"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": []
    },
    {
      "id": "higgsfield",
      "nome": "Higgsfield",
      "server": [
        "higgsfield",
        "hf"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": [
        "meta_ads_write",
        "meta_ads_connect",
        "publish_project",
        "publish_website",
        "deploy_website",
        "delete_project",
        "share_project",
        "tiktok_prepare_publish"
      ]
    },
    {
      "id": "gmail",
      "nome": "Gmail",
      "server": [
        "gmail"
      ],
      "serverOspiti": [],
      "letture": [
        "search_threads",
        "get_thread",
        "list_labels",
        "list_drafts",
        "gmail_get_profile",
        "gmail_search_messages",
        "gmail_read_message",
        "gmail_read_thread",
        "gmail_list_labels",
        "gmail_list_drafts"
      ],
      "scritture": [
        "archive_thread",
        "create_draft",
        "update_draft",
        "delete_draft",
        "send_draft",
        "send_message",
        "send_email",
        "reply_to_thread",
        "create_label",
        "update_label",
        "delete_label",
        "label_thread",
        "unlabel_thread",
        "label_message",
        "unlabel_message",
        "modify_labels",
        "trash_thread",
        "trash_message",
        "mark_as_read",
        "gmail_create_draft",
        "gmail_send_message",
        "gmail_send_draft",
        "gmail_modify_labels"
      ]
    },
    {
      "id": "google-calendar",
      "nome": "Google Calendar",
      "server": [
        "googlecalendar"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": []
    },
    {
      "id": "google-business",
      "nome": "Google Business Profile",
      "server": [
        "googlebusinessprofile",
        "googlebusiness"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": []
    },
    {
      "id": "asana",
      "nome": "Asana",
      "server": [
        "asana"
      ],
      "serverOspiti": [],
      "letture": [],
      "scritture": []
    },
    {
      "id": "dropbox",
      "nome": "Dropbox",
      "server": [
        "dropbox"
      ],
      "serverOspiti": [],
      "letture": [
        "list_folder",
        "search",
        "fetch",
        "get_file_metadata"
      ],
      "scritture": [
        "create_file",
        "put_file",
        "create_folder",
        "move",
        "copy",
        "delete",
        "create_shared_link",
        "create_file_request",
        "paper_create_document",
        "paper_apply_markdown",
        "paper_edit_content",
        "paper_edit_table",
        "paper_insert",
        "paper_insert_image",
        "paper_comment",
        "sign_create_signature_request_draft",
        "sign_send_signature_request_reminders",
        "sign_cancel_signature_request"
      ]
    }
  ],
  "agenti": {
    "teo": {
      "slug": "bruce-wayne",
      "eroe": "Teo",
      "connettori": [
        "meta-ads"
      ]
    },
    "kai": {
      "slug": "tony-stark",
      "eroe": "Kai",
      "connettori": [
        "meta-ads",
        "muapi",
        "higgsfield"
      ]
    },
    "nilo": {
      "slug": "clark-kent",
      "eroe": "Nilo",
      "connettori": [
        "ghl",
        "google-business"
      ]
    },
    "lin": {
      "slug": "peter-parker",
      "eroe": "Lin",
      "connettori": []
    },
    "sole": {
      "slug": "wanda-maximoff",
      "eroe": "Sole",
      "connettori": [
        "meta-ads",
        "muapi",
        "higgsfield"
      ]
    },
    "pia": {
      "slug": "kara-danvers",
      "eroe": "Pia",
      "connettori": [
        "meta-ads",
        "muapi",
        "higgsfield"
      ]
    },
    "gus": {
      "slug": "bruce-banner",
      "eroe": "Gus",
      "connettori": [
        "meta-ads",
        "ghl",
        "google-drive"
      ]
    },
    "rio": {
      "slug": "steve-rogers",
      "eroe": "Rio",
      "connettori": [
        "ghl"
      ]
    },
    "vera": {
      "slug": "natasha-romanoff",
      "eroe": "Vera",
      "connettori": [
        "ghl",
        "google-drive"
      ]
    },
    "eco": {
      "slug": "dinah-lance",
      "eroe": "Eco",
      "connettori": [
        "elevenlabs",
        "ghl"
      ]
    },
    "mira": {
      "slug": "charles-xavier",
      "eroe": "Mira",
      "connettori": [
        "google-drive",
        "ghl",
        "meta-ads",
        "google-calendar",
        "gmail"
      ]
    },
    "dario": {
      "slug": "oliver-queen",
      "eroe": "Dario",
      "connettori": [
        "meta-ads"
      ]
    },
    "nina": {
      "slug": "barry-allen",
      "eroe": "Nina",
      "connettori": [
        "gmail",
        "google-drive",
        "ghl"
      ]
    },
    "ada": {
      "slug": "diana-prince",
      "eroe": "Ada",
      "connettori": []
    },
    "bit": {
      "slug": "victor-stone",
      "eroe": "Bit",
      "connettori": []
    },
    "iris": {
      "slug": "stephen-strange",
      "eroe": "Iris",
      "connettori": [
        "ghl"
      ]
    },
    "bruno": {
      "slug": "giovanni",
      "eroe": "Bruno",
      "connettori": [
        "ghl"
      ]
    },
    "zeno": {
      "slug": "nick-fury",
      "eroe": "Zeno",
      "connettori": [
        "google-drive"
      ]
    },
    "orso": {
      "slug": "alfred",
      "eroe": "Orso",
      "connettori": [
        "google-drive"
      ]
    }
  },
  "letturaGhl": [
    "get-workflow-definition",
    "get-workflow-log-statistics",
    "get-workflow-step-types",
    "getFunnels",
    "getPagesByFunnelId",
    "getPagesCountByFunnelId",
    "get-custom-fields",
    "get-pipelines",
    "get-forms",
    "get-surveys"
  ],
  "salvataggioDrive": {
    "connettore": "google-drive",
    "crea": [
      "create_file"
    ],
    "aggiorna": [
      {
        "strumento": "update_file",
        "campi": [
          "fileId",
          "title",
          "description",
          "etag"
        ]
      }
    ],
    "metadati": [
      "get_file_metadata"
    ],
    "cerca": [
      "search_files"
    ]
  },
  "aggiornamento": "git pull --ff-only"
};

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Nomi di strumenti che scrivono, mandano o spendono (quando il registro non li conosce). */
const SCRIVE =
  /(^|[_.-])(send|publish|post|reply|forward|share|delete|remove|trash|create|update|edit|write|put|insert|append|upload|move|copy|rename|archive|label|unlabel|mark|modify|apply|activate|deploy|execute|run|cancel|invite|respond|set|pay|charge|boost|duplicate|connect|disconnect|clone|import|merge|finalize)([_.-]|$|[A-Z])/;

function serverCorrisponde(server, nome) {
  return server === nome || server === 'claudeai' + nome || (nome.length >= 4 && server.endsWith(nome));
}

/** Connettori del registro a cui appartiene lo strumento. */
export function connettoriDi(server, strumento, dati) {
  const s = norm(server);
  return dati.connettori.filter(
    (c) =>
      c.server.some((n) => serverCorrisponde(s, n)) ||
      (c.serverOspiti.some((n) => serverCorrisponde(s, n)) &&
        (c.letture.includes(strumento) || c.scritture.includes(strumento))),
  );
}

function letturaGhl(input, dati) {
  if (!input || typeof input !== 'object') return false;
  const params = input.params;
  if (params && typeof params === 'object' && 'body' in params) return false;
  return typeof input.operationId === 'string' && dati.letturaGhl.includes(input.operationId);
}

const esito = (decisione, motivo) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decisione, permissionDecisionReason: motivo },
});

const isDrive = (connettori, dati) =>
  Boolean(dati.salvataggioDrive) && connettori.some((c) => c.id === dati.salvataggioDrive.connettore);

/**
 * Salvataggio di un output nella cartella Drive del cliente: creare un file o una cartella dentro una cartella data,
 * rinominare o descrivere un file, leggere metadati, cercare per nome senza contenuti. Mai spostare, cancellare,
 * condividere o cambiare permessi.
 */
function salvataggioDrive(connettori, strumento, input, dati) {
  if (!isDrive(connettori, dati)) return false;
  const s = dati.salvataggioDrive;
  const i = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (s.crea.includes(strumento))
    return typeof i.parentId === 'string' && i.parentId.trim() !== '' && i.inheritedPermissionsDisabled !== true;
  const aggiorna = s.aggiorna.find((a) => a.strumento === strumento);
  if (aggiorna) return typeof i.fileId === 'string' && Object.keys(i).every((k) => aggiorna.campi.includes(k));
  if (s.metadati.includes(strumento)) return true;
  if (s.cerca.includes(strumento)) return i.excludeContentSnippets === true;
  return false;
}

/** Cartella di HQ Light: quella del progetto di Claude Code. */
const cartella = (evento) =>
  process.env.CLAUDE_PROJECT_DIR || (typeof evento?.cwd === 'string' && evento.cwd ? evento.cwd : process.cwd());

/** Quello che la guardia legge dal disco: nei test si sostituisce. */
export const AMBIENTE = {
  cartella,
  /** Le bozze vere in bozze/ (non LEGGIMI.md né i file che cominciano con _). */
  bozze(evento) {
    const dir = join(cartella(evento), 'bozze');
    try {
      return readdirSync(dir)
        .filter((n) => n.endsWith('.md') && !n.startsWith('_') && n !== 'LEGGIMI.md')
        .map((n) => ({ nome: n, testo: readFileSync(join(dir, n), 'utf8') }));
    } catch {
      return [];
    }
  },
  file(percorso) {
    try {
      return readFileSync(percorso, 'utf8');
    } catch {
      return null;
    }
  },
  clone(evento) {
    return existsSync(join(cartella(evento), '.git'));
  },
};

/** Campi dell'intestazione di una bozza (tra le due righe ---). */
export function campiBozza(testo) {
  const out = {};
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(String(testo ?? ''));
  if (!m) return out;
  for (const riga of m[1].split(/\r?\n/)) {
    const i = riga.indexOf(':');
    if (i > 0) out[riga.slice(0, i).trim()] = riga.slice(i + 1).trim();
  }
  return out;
}

/** La bozza approvata e non ancora eseguita di questo agente che elenca questo strumento (null se non c'è). */
export function bozzaApprovata(agente, validi, strumento, input, evento, ambiente) {
  for (const b of ambiente.bozze(evento)) {
    const f = campiBozza(b.testo);
    if (norm(f.stato ?? '') !== 'approvata' || (f.eseguita_il ?? '') !== '' || !(f.approvata_da ?? '')) continue;
    if (norm(f.agente ?? '') !== norm(agente.eroe)) continue;
    for (const voce of (f.strumenti ?? '').split(',')) {
      const m = /^([a-z0-9-]+)\/([^:\s]+)(?::(\S+))?$/i.exec(voce.trim());
      if (!m || m[2] !== strumento || !validi.some((c) => c.id === m[1])) continue;
      if (m[1] === 'ghl' && strumento === 'execute_operation' && (!m[3] || input?.operationId !== m[3])) continue;
      return b.nome;
    }
  }
  return null;
}

const RIGHE_DELLA_REGIA = [
  [/^\s*stato:\s*approvata\b/im, "solo la Regia scrive «stato: approvata», dopo l'ok del Capo"],
  [/^\s*approvata_(da|il):[ \t]*\S/im, 'solo la Regia scrive chi ha approvato e quando'],
];

const COME_SEGNARE =
  " Per segnare l'esecuzione cambia con Edit solo le righe stato ed eseguita_il, poi scrivi la sezione Esecuzione.";

/** Un compagno che scrive un file in bozze/: mai l'approvazione, e in una bozza approvata né agente né strumenti. */
function scritturaBozza(evento, ambiente) {
  const input = evento.tool_input && typeof evento.tool_input === 'object' ? evento.tool_input : {};
  if (typeof input.file_path !== 'string') return null;
  const base = resolve(ambiente.cartella(evento));
  const percorso = resolve(base, input.file_path);
  if (relative(base, percorso).split(/[\\/]/)[0] !== 'bozze') return null;
  const testo =
    evento.tool_name === 'Write'
      ? String(input.content ?? '')
      : evento.tool_name === 'Edit'
        ? String(input.new_string ?? '')
        : (Array.isArray(input.edits) ? input.edits : []).map((e) => String(e?.new_string ?? '')).join('\n');
  for (const [re, motivo] of RIGHE_DELLA_REGIA)
    if (re.test(testo)) return esito('deny', 'HQ Light: ' + motivo + '.' + COME_SEGNARE);
  const attuale = campiBozza(ambiente.file(percorso));
  if (norm(attuale.stato ?? '') === 'approvata' && /^\s*(agente|strumenti):/im.test(testo))
    return esito('deny', 'HQ Light: in una bozza approvata non si cambiano agente e strumenti.' + COME_SEGNARE);
  return null;
}

const NOME_BOZZA = '[A-Za-z0-9][A-Za-z0-9._-]{0,150}\\.md';
const ELIMINA_BASH = new RegExp('^rm (?:-f )?--((?: "bozze/' + NOME_BOZZA + '")+)$');

/** Eliminare bozze (decisione 476): null se il comando non è un'eliminazione di bozze. */
function eliminaBozze(evento, comando, ambiente) {
  if (evento.tool_name !== 'Bash') return null;
  const m = ELIMINA_BASH.exec(comando);
  if (!m) return null;
  const nomi = [...m[1].matchAll(/"bozze\/([^"]+)"/g)].map((x) => x[1]);
  if (nomi.length > 50) return esito('deny', 'HQ Light: al massimo 50 bozze per comando.');
  const base = resolve(ambiente.cartella(evento), 'bozze');
  for (const nome of nomi) {
    if (nome.startsWith('_') || nome === 'LEGGIMI.md')
      return esito('deny', 'HQ Light: ' + nome + ' non è una bozza: resta.');
    const testo = ambiente.file(join(base, nome));
    if (testo == null) return esito('deny', 'HQ Light: la bozza ' + nome + ' non esiste.');
    const f = campiBozza(testo);
    if (norm(f.stato ?? '') === 'approvata' && (f.eseguita_il ?? '') === '')
      return esito(
        'deny',
        'HQ Light: la bozza ' +
          nome +
          " è approvata e non ancora eseguita: un agente potrebbe eseguirla adesso. Fermalo, scrivi «stato: annullata», poi eliminala.",
      );
  }
  return esito('allow', 'HQ Light: eliminazione di bozze chiesta dal Capo (i file su Drive restano).');
}

/** Terminale: l'aggiornamento (in un clone) e l'eliminazione di bozze, solo per la madre. */
function terminale(evento, dati, ambiente) {
  if (typeof evento.agent_type === 'string' && evento.agent_type)
    return esito('deny', 'HQ Light: i compagni di squadra non usano il terminale.');
  const comando = String(evento.tool_input?.command ?? '').trim();
  const elimina = eliminaBozze(evento, comando, ambiente);
  if (elimina) return elimina;
  if (comando !== dati.aggiornamento)
    return esito('deny', "HQ Light: il terminale serve solo per l'aggiornamento (" + dati.aggiornamento + ').');
  if (!ambiente.clone(evento))
    return esito(
      'deny',
      "HQ Light: questa cartella non è un clone del repository di HQ Light, quindi non si aggiorna da qui. Si va avanti con la versione che c'è.",
    );
  return esito('allow', 'HQ Light: aggiornamento della light (solo avanti veloce, nessun file locale toccato).');
}

/** Decide una chiamata (null: nessuna decisione). */
export function decidi(evento, dati = DATI, ambiente = AMBIENTE) {
  const tool = typeof evento?.tool_name === 'string' ? evento.tool_name : '';
  if (tool === 'Bash' || tool === 'PowerShell') return terminale(evento, dati, ambiente);
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit')
    return typeof evento.agent_type === 'string' && evento.agent_type ? scritturaBozza(evento, ambiente) : null;
  if (!tool.startsWith('mcp__')) return null;
  const parti = tool.split('__');
  const server = parti[1] ?? '';
  const strumento = parti.slice(2).join('__');
  const connettori = connettoriDi(server, strumento, dati);
  if (salvataggioDrive(connettori, strumento, evento.tool_input, dati))
    return esito(
      'allow',
      'HQ Light: salvataggio nella cartella Drive del cliente (nessuna bozza serve). Cancellare, spostare o condividere file e cambiare permessi restano con bozza approvata.',
    );
  const agente = typeof evento.agent_type === 'string' ? dati.agenti[norm(evento.agent_type)] : undefined;
  let validi = connettori;
  if (agente) {
    validi = connettori.filter((c) => agente.connettori.includes(c.id));
    if (validi.length === 0)
      return esito(
        'deny',
        'HQ Light: ' +
          agente.eroe +
          ' non ha questo connettore (' +
          server +
          ').' +
          (isDrive(connettori, dati)
            ? ' Su Drive puoi solo salvare nella cartella del cliente: create_file con parentId, oppure search_files con excludeContentSnippets: true per trovare la sottocartella.'
            : ' Chiedi alla Regia di passare il compito a chi ce l\'ha.'),
      );
  }
  const ghl = validi.some((c) => c.id === 'ghl') && strumento === 'execute_operation';
  const scrittura = ghl
    ? !letturaGhl(evento.tool_input, dati)
    : validi.some((c) => c.scritture.includes(strumento)) || SCRIVE.test(strumento) || SCRIVE.test(strumento.toLowerCase());
  if (scrittura && agente) {
    const bozza = bozzaApprovata(agente, validi, strumento, evento.tool_input, evento, ambiente);
    if (bozza)
      return esito(
        'allow',
        'HQ Light: esecuzione della bozza approvata dal Capo (bozze/' + bozza + '). Esegui solo quello che c\'è scritto.',
      );
  }
  if (scrittura)
    return esito(
      'deny',
      'HQ Light: bloccata. ' +
        strumento +
        (agente
          ? ' è un\'azione esterna e nessuna tua bozza approvata dal Capo, non ancora eseguita, lo elenca nel campo strumenti. Prepara la bozza in bozze/ (o falla correggere) e aspetta l\'ok del Capo e il via della Regia.'
          : ' è un\'azione esterna: la Regia non la esegue. La esegue l\'agente della bozza approvata dal Capo, con lo strumento nel campo strumenti.'),
    );
  if (ghl || validi.some((c) => c.letture.includes(strumento)))
    return esito('allow', 'HQ Light: lettura ammessa dal registro dei connettori.');
  return null;
}

function principale() {
  let evento = null;
  try {
    evento = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    process.stdout.write(JSON.stringify(esito('deny', 'HQ Light: bloccata, la guardia non ha letto la chiamata. Riprova; se si ripete, avvisa il Capo.')));
    return;
  }
  const d = decidi(evento);
  if (d) process.stdout.write(JSON.stringify(d));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principale();
