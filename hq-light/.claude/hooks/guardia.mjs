// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// Guardia di HQ Light: hook PreToolUse su strumenti MCP, terminale e file (decisioni 425, 458, 461, 462, 545, 548).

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
      "serverOspiti": [],
      "letture": [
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
        "ads_duplicate_entity",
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
        "tiktok_prepare_publish",
        "meta_ads_tools",
        "meta_ads_read"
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
  "meta": {
    "connettore": "meta-ads",
    "campoScheda": "Ad account Meta",
    "campiAccount": [
      "ad_account_id",
      "adAccountId",
      "account_id",
      "accountId",
      "act_id",
      "ad_account"
    ],
    "campiId": [
      "entity_id",
      "object_id",
      "id"
    ],
    "campiTipo": [
      "entity_type"
    ],
    "spesa": [
      "ads_activate_entity",
      "ads_boost_ig_post",
      "ads_apply_recommendation"
    ],
    "maiAiCompagni": [
      "ads_get_ad_accounts"
    ],
    "campiSpesa": [
      "daily_budget",
      "lifetime_budget",
      "spend_cap",
      "daily_spend_cap",
      "lifetime_spend_cap",
      "bid_amount",
      "bid_cap",
      "budget"
    ]
  },
  "ghl": {
    "mai": [
      "test-email-template"
    ],
    "calendari": [
      "create-calendar",
      "update-calendar"
    ],
    "letturePersone": [
      "count-contacts",
      "search-contacts-advanced",
      "get-contact",
      "get-appointments-for-contact",
      "search-opportunity",
      "get-opportunity",
      "get-calendar-events",
      "list-transactions",
      "invoices.list-invoices",
      "get-invoice",
      "search-conversation",
      "get-conversation",
      "get-messages",
      "get-message",
      "get-email-by-id",
      "get-post"
    ],
    "campoScheda": "Location GoHighLevel",
    "ricercaAccount": [
      "get-location",
      "get-account",
      "search-users"
    ],
    "conteggi": [
      "count-contacts",
      "search-opportunity"
    ],
    "pianificatore": {
      "agente": "sole",
      "operazioni": [
        "upload-media-content",
        "create-post"
      ],
      "post": "create-post",
      "campi": {
        "location": "Location GoHighLevel",
        "facebook": "Pagina Facebook nel pianificatore GoHighLevel",
        "instagram": "Account Instagram nel pianificatore GoHighLevel",
        "utente": "Utente GoHighLevel che programma i post"
      }
    }
  },
  "browser": {
    "server": "hqbrowser",
    "domini": {
      "kai": [
        "adsmanager.facebook.com",
        "business.facebook.com"
      ],
      "pia": [
        "business.facebook.com"
      ],
      "dario": [
        "adsmanager.facebook.com",
        "business.facebook.com"
      ],
      "bruno": [
        "app.gohighlevel.com"
      ]
    },
    "apri": [
      "browser_navigate",
      "browser_navigate_back"
    ],
    "leggi": [
      "browser_snapshot",
      "browser_take_screenshot",
      "browser_wait_for",
      "browser_tabs",
      "browser_close",
      "browser_hover"
    ],
    "agisci": [
      "browser_click",
      "browser_type",
      "browser_fill_form",
      "browser_select_option",
      "browser_file_upload",
      "browser_handle_dialog",
      "browser_press_key"
    ],
    "sensibili": "(password|passwort|parola ?chiave|pass ?code|\\bpin\\b|otp|codice (di )?(verifica|sicurezza|conferma)|2fa|mfa|totp|cvv|cvc|carta|card ?number|numero (della )?carta|iban|(?<![a-z])bic(?![a-z])|swift|scadenza carta|codice fiscale|passaporto|passport|carta d'identit|documento|patente|ssn|captcha)"
  },
  "agenti": {
    "teo": {
      "slug": "bruce-wayne",
      "eroe": "Teo",
      "connettori": [
        "meta-ads"
      ],
      "letturePersone": []
    },
    "kai": {
      "slug": "tony-stark",
      "eroe": "Kai",
      "connettori": [
        "meta-ads",
        "muapi",
        "higgsfield"
      ],
      "letturePersone": []
    },
    "nilo": {
      "slug": "clark-kent",
      "eroe": "Nilo",
      "connettori": [
        "ghl",
        "google-business"
      ],
      "letturePersone": [
        "get-calendar-events",
        "search-conversation",
        "get-conversation",
        "get-messages",
        "get-message",
        "get-email-by-id",
        "get-contact",
        "get-appointments-for-contact"
      ]
    },
    "lin": {
      "slug": "peter-parker",
      "eroe": "Lin",
      "connettori": [],
      "letturePersone": []
    },
    "sole": {
      "slug": "wanda-maximoff",
      "eroe": "Sole",
      "connettori": [
        "meta-ads",
        "ghl",
        "muapi",
        "higgsfield"
      ],
      "letturePersone": [
        "get-post"
      ]
    },
    "pia": {
      "slug": "kara-danvers",
      "eroe": "Pia",
      "connettori": [
        "meta-ads",
        "ghl",
        "muapi",
        "higgsfield"
      ],
      "letturePersone": [
        "search-conversation",
        "get-conversation",
        "get-messages",
        "get-message",
        "get-email-by-id"
      ]
    },
    "gus": {
      "slug": "bruce-banner",
      "eroe": "Gus",
      "connettori": [
        "meta-ads",
        "ghl",
        "google-drive"
      ],
      "letturePersone": [
        "count-contacts",
        "search-contacts-advanced",
        "search-opportunity",
        "get-opportunity",
        "get-calendar-events",
        "list-transactions",
        "invoices.list-invoices",
        "get-invoice"
      ]
    },
    "rio": {
      "slug": "steve-rogers",
      "eroe": "Rio",
      "connettori": [
        "ghl"
      ],
      "letturePersone": [
        "search-conversation",
        "get-conversation",
        "get-messages",
        "get-message",
        "get-email-by-id",
        "get-contact",
        "get-appointments-for-contact"
      ]
    },
    "vera": {
      "slug": "natasha-romanoff",
      "eroe": "Vera",
      "connettori": [
        "ghl",
        "google-drive"
      ],
      "letturePersone": [
        "list-transactions",
        "invoices.list-invoices",
        "get-invoice"
      ]
    },
    "eco": {
      "slug": "dinah-lance",
      "eroe": "Eco",
      "connettori": [
        "elevenlabs",
        "ghl"
      ],
      "letturePersone": []
    },
    "mira": {
      "slug": "charles-xavier",
      "eroe": "Mira",
      "connettori": [
        "ghl",
        "meta-ads",
        "google-calendar",
        "google-drive",
        "gmail"
      ],
      "letturePersone": [
        "count-contacts",
        "search-contacts-advanced",
        "search-opportunity",
        "get-opportunity",
        "get-calendar-events",
        "list-transactions",
        "invoices.list-invoices",
        "get-invoice",
        "search-conversation",
        "get-conversation",
        "get-messages",
        "get-message",
        "get-email-by-id"
      ]
    },
    "dario": {
      "slug": "oliver-queen",
      "eroe": "Dario",
      "connettori": [
        "meta-ads"
      ],
      "letturePersone": []
    },
    "nina": {
      "slug": "barry-allen",
      "eroe": "Nina",
      "connettori": [
        "gmail",
        "google-drive",
        "ghl"
      ],
      "letturePersone": []
    },
    "ada": {
      "slug": "diana-prince",
      "eroe": "Ada",
      "connettori": [],
      "letturePersone": []
    },
    "bit": {
      "slug": "victor-stone",
      "eroe": "Bit",
      "connettori": [],
      "letturePersone": []
    },
    "iris": {
      "slug": "stephen-strange",
      "eroe": "Iris",
      "connettori": [
        "ghl"
      ],
      "letturePersone": []
    },
    "bruno": {
      "slug": "giovanni",
      "eroe": "Bruno",
      "connettori": [
        "ghl"
      ],
      "letturePersone": []
    },
    "zeno": {
      "slug": "nick-fury",
      "eroe": "Zeno",
      "connettori": [
        "google-drive"
      ],
      "letturePersone": []
    },
    "orso": {
      "slug": "alfred",
      "eroe": "Orso",
      "connettori": [
        "google-drive"
      ],
      "letturePersone": []
    }
  },
  "regia": "zeno",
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
    "get-surveys",
    "get-workflow",
    "get-location-tags",
    "list-email-templates",
    "get-email-template",
    "get-calendars"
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
  "aggiornamento": "git pull --ff-only",
  "scrittura": {
    "cartelle": [
      "bozze",
      "clienti",
      "memoria",
      "registro"
    ],
    "file": [
      "chat-squadra.md"
    ],
    "fissi": [
      "bozze/LEGGIMI.md",
      "bozze/_modello.md",
      "clienti/LEGGIMI.md",
      "clienti/_esempio/consegne/.gitkeep",
      "clienti/_esempio/memoria.md",
      "clienti/_esempio/scheda.md",
      "clienti/_esempio/stile/LEGGIMI.md",
      "clienti/_esempio/stile/_modello-guida.md",
      "memoria/LEGGIMI.md",
      "memoria/agenti/.gitkeep",
      "memoria/settori/.gitkeep",
      "registro/LEGGIMI.md"
    ]
  }
};

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// il controllo delle fonti è un di più: se ricerche.mjs manca o è rotto, la guardia resta in piedi senza
let ricerche = null;
try {
  ricerche = await import('./ricerche.mjs');
} catch {
  /* si salta solo il controllo delle fonti */
}

// i post di Facebook e Instagram: senza questo pezzo non se ne programma nessuno
let postSocial = null;
try {
  postSocial = await import('./post-social.mjs');
} catch {
  /* lo dice postProgrammato */
}

// le regole della web sulle letture GoHighLevel: se mancano, quelle con dati di persone restano ferme
let regoleGhl = null;
try {
  regoleGhl = await import('./ghl-reads.mjs');
} catch {
  /* lo dice letturaPersone */
}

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
  /** Sessione aperta da avvia-squadra.mjs: il segno sta nelle impostazioni del solo coordinatore (.claude/sessioni/). */
  separata() {
    return process.env.HQ_LIGHT_SESSIONE === 'separata';
  },
  /** Il ruolo di chi ha aperto la squadra da HQ Lab ('' se non si legge), o null se la light non è aperta da lì. */
  ruolo(evento) {
    const file = join(cartella(evento), '.claude', 'hq-lab.json');
    if (!existsSync(file)) return null;
    try {
      return String(JSON.parse(readFileSync(file, 'utf8')).role ?? '');
    } catch {
      return '';
    }
  },
  /** Le ricerche sul web di oggi (registro/ricerche-AAAA-MM-GG.md), '' se non ce ne sono. */
  ricerche(evento) {
    return ricerche?.registroDiOggi(cartella(evento));
  },
  /** La scheda del cliente (clienti/<cliente>/scheda.md), o null. */
  scheda(evento, cliente) {
    if (!/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(String(cliente))) return null;
    try {
      return readFileSync(join(cartella(evento), 'clienti', cliente, 'scheda.md'), 'utf8');
    } catch {
      return null;
    }
  },
  /** Le schede di tutti i clienti (non l'esempio). */
  schede(evento) {
    const dir = join(cartella(evento), 'clienti');
    try {
      return readdirSync(dir)
        .filter((nome) => !nome.startsWith('_'))
        .map((nome) => AMBIENTE.file(join(dir, nome, 'scheda.md')));
    } catch {
      return [];
    }
  },
  /** Data e ora italiane di adesso: «2026-12-23 10:17». */
  adesso() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  },
  /** L'hook che riduce le risposte di GoHighLevel c'è, anche nelle impostazioni con cui è partita la sessione. */
  riduce() {
    return process.argv.includes('--riduce-ghl') && existsSync(new URL('./letture-ghl.mjs', import.meta.url));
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

/**
 * Le bozze approvate e non ancora eseguite di questo agente che elencano questo strumento: { nome, testo, campi }.
 */
export function bozzeApprovate(agente, validi, strumento, input, evento, ambiente) {
  return ambiente.bozze(evento).flatMap((b) => {
    const f = campiBozza(b.testo);
    if (norm(f.stato ?? '') !== 'approvata' || (f.eseguita_il ?? '') !== '' || !(f.approvata_da ?? '')) return [];
    if (norm(f.agente ?? '') !== norm(agente.eroe)) return [];
    const elencato = (f.strumenti ?? '').split(',').some((voce) => {
      const m = /^([a-z0-9-]+)\/([^:\s]+)(?::(\S+))?$/i.exec(voce.trim());
      if (!m || m[2] !== strumento || !validi.some((c) => c.id === m[1])) return false;
      return !(m[1] === 'ghl' && strumento === 'execute_operation' && (!m[3] || input?.operationId !== m[3]));
    });
    return elencato ? [{ nome: b.nome, testo: b.testo, campi: f }] : [];
  });
}

/** La prima di quelle bozze, o null. */
export const bozzaApprovata = (...chiamata) => bozzeApprovate(...chiamata)[0] ?? null;

const WINDOWS = process.platform === 'win32';
/** Windows e macOS non distinguono maiuscole e minuscole nei nomi dei file. */
const nomeFile = (s) => (WINDOWS || process.platform === 'darwin' ? s.toLowerCase() : s);

/**
 * Il file che il disco apre davvero per questo percorso: collegamenti risolti e, su Windows, nomi senza punti e spazi in
 * fondo. null se è scritto in un modo che può nascondere un altro file (prefissi di sistema, «file:flusso»).
 */
export function percorsoVero(base, grezzo) {
  let p = String(grezzo ?? '').trim();
  if (!p || p.includes('\0')) return null;
  if (p === '~' || /^~[\\/]/.test(p)) p = homedir() + p.slice(1);
  if (WINDOWS) {
    if (/^[\\/]{2}[?.]/.test(p)) return null;
    // /c/Users: come lo scrive Git Bash
    p = p.replace(/^[\\/]([a-z])(?=[\\/]|$)/i, '$1:\\');
  }
  p = resolve(base, p);
  if (WINDOWS) {
    const { root } = parse(p);
    const pezzi = p.slice(root.length).split('\\');
    if (pezzi.some((x) => x.includes(':'))) return null;
    p = root + pezzi.map((x) => x.replace(/[. ]+$/, '')).filter(Boolean).join('\\');
  }
  // i collegamenti si risolvono nella parte che esiste già
  const resto = [];
  for (let su = p; ; su = dirname(su)) {
    try {
      return join(realpathSync.native(su), ...resto);
    } catch {
      if (dirname(su) === su) return p;
      resto.unshift(basename(su));
    }
  }
}

/** Il file di una chiamata che scrive. "dentro": la posizione nella cartella della light, con /, o null se è fuori. */
function bersaglio(evento, ambiente) {
  const input = oggetto(evento.tool_input) ?? {};
  const grezzo = String(input.file_path ?? input.notebook_path ?? '');
  const base = percorsoVero(process.cwd(), ambiente.cartella(evento));
  const percorso = base && percorsoVero(base, grezzo);
  if (!percorso) return null;
  const rel = relative(nomeFile(base), nomeFile(percorso));
  const fuori = rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel);
  return { grezzo, base, percorso, dentro: fuori ? null : rel.split(sep).join('/') };
}

const DOCUMENTO = /\.(md|txt|csv|tsv|html?|css|svg|srt|vtt|ics|eml|rtf)$/i;
/** Le istruzioni di altri progetti di Claude Code e simili: non sono documenti. */
const ISTRUZIONI = /^(claude(\.local)?|agents|gemini)\.md$/i;
const DI_SISTEMA = WINDOWS
  ? /^(windows|program files( \(x86\))?|programdata|recovery|\$.*)$/
  : /^(etc|usr|bin|sbin|var|opt|dev|proc|sys|boot|system|library|private)$/;
const DEI_PROGRAMMI = WINDOWS ? /^(\..*|appdata)$/ : /^(\..*|library)$/;

/** Fuori dalla cartella della light la Regia salva solo documenti: il motivo del rifiuto, o null. */
function fuoriVietato({ grezzo, percorso }) {
  const nome = basename(percorso);
  if (!DOCUMENTO.test(nome) || ISTRUZIONI.test(nome))
    return 'fuori dalla cartella di HQ Light si salvano solo documenti (testi, tabelle csv, pagine html)';
  const pezzi = percorso.slice(parse(percorso).root.length).toLowerCase().split(sep).slice(0, -1);
  if (/^\s*[\\/]{2}/.test(grezzo) || DI_SISTEMA.test(pezzi[0] ?? '') || pezzi.some((x) => DEI_PROGRAMMI.test(x)))
    return 'lì ci sono i file del computer e dei programmi. Salva per esempio in Documenti o sul Desktop';
  return null;
}

/** Edit cerca il testo con gli a capo semplici e con le virgolette curve uguali a quelle dritte. */
const semplice = (s) => String(s ?? '').replace(/\r\n/g, '\n');
const dritte = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');

/**
 * La bozza come sarebbe dopo la chiamata, o null se non si può dire (il testo da cambiare non c'è). Quando cancella una
 * riga Edit può togliere anche il suo a capo: si guardano tutti e due i casi.
 */
function testiDopo(evento, prima) {
  const input = oggetto(evento.tool_input) ?? {};
  if (evento.tool_name === 'Write') return [semplice(input.content)];
  const modifiche = evento.tool_name === 'Edit' ? [input] : evento.tool_name === 'MultiEdit' ? input.edits : null;
  if (!Array.isArray(modifiche)) return null;
  let testi = [semplice(prima)];
  for (const m of modifiche) {
    const cerca = semplice(m?.old_string);
    const nuovo = semplice(m?.new_string);
    const dopo = new Set();
    for (const t of testi) {
      if (cerca === '') {
        if (t.trim() === '') dopo.add(nuovo);
        continue;
      }
      const dove = t.includes(cerca) ? t.indexOf(cerca) : dritte(t).indexOf(dritte(cerca));
      if (dove < 0) continue;
      const trovato = t.slice(dove, dove + cerca.length);
      const cambia = (da) => (m.replace_all ? t.split(da).join(nuovo) : t.replace(da, () => nuovo));
      dopo.add(cambia(trovato));
      if (nuovo === '' && t.includes(trovato + '\n')) dopo.add(cambia(trovato + '\n'));
    }
    if (dopo.size === 0 || dopo.size > 64) return null;
    testi = [...dopo];
  }
  return testi;
}

const statoDi = (campi) => norm(campi.stato ?? '');

/** Ciò che il Capo ha approvato: il testo della bozza fino alla sezione Esecuzione, la sola che scrive l'agente. */
const testoApprovato = (testo) =>
  semplice(testo)
    .replace(/^\uFEFF?---\n[\s\S]*?\n---/, '')
    .split(/^##[ \t]+Esecuzione\b/im)[0]
    .replace(/\s+/g, ' ')
    .trim();

/** Perché un compagno non può cambiare così una bozza, o null. */
function cambioVietato(prima, dopo) {
  const a = campiBozza(prima);
  const b = campiBozza(dopo);
  const cambia = (campo) => (a[campo] ?? '') !== (b[campo] ?? '');
  if (statoDi(b) === 'approvata' && statoDi(a) !== 'approvata')
    return "solo la Regia scrive «stato: approvata», dopo l'ok del Capo";
  // una bozza rifatta torna da approvare: l'approvazione di prima si può togliere, mai scrivere
  const rifatta = statoDi(b) === 'daapprovare';
  if (['approvata_da', 'approvata_il'].some((campo) => cambia(campo) && !(rifatta && !b[campo])))
    return 'solo la Regia scrive chi ha approvato e quando';
  if (['riprova_il', 'risposta_cliente'].some((campo) => cambia(campo) && b[campo]))
    return 'riprova_il e risposta_cliente li scrive solo la Regia, con le parole del Capo';
  if (a.eseguita_il && cambia('eseguita_il')) return 'la data di esecuzione già scritta non si cambia';
  if (statoDi(a) !== 'approvata' || rifatta) return null;
  if (['agente', 'cliente', 'strumenti'].some(cambia))
    return 'in una bozza approvata non si cambiano agente, cliente e strumenti';
  if (testoApprovato(prima) !== testoApprovato(dopo))
    return 'in una bozza approvata il testo approvato dal Capo non si cambia. Se serve una modifica, fermati e dillo alla Regia';
  return null;
}

const COME_SEGNARE =
  " Per segnare l'esecuzione cambia con Edit solo le righe stato ed eseguita_il, poi scrivi la sezione Esecuzione.";
const nonTrovato = (dove) =>
  esito('deny', 'HQ Light: ' + dove + ' non trovo il testo da cambiare. Rileggila e riprova con il testo esatto.');

/** Un compagno che scrive un file in bozze/. */
function scritturaBozza(evento, file, ambiente) {
  const prima = ambiente.file(file.percorso) ?? '';
  const testi = testiDopo(evento, prima);
  if (!testi) return nonTrovato('nella bozza');
  for (const dopo of testi) {
    const motivo = cambioVietato(prima, dopo);
    if (motivo) return esito('deny', 'HQ Light: ' + motivo + '.' + COME_SEGNARE);
  }
  let senzaFonti = null;
  try {
    const chiamata = { ...evento, tool_input: { ...evento.tool_input, file_path: file.percorso } };
    senzaFonti = ricerche?.fontiMancanti(chiamata, file.base, ambiente.ricerche?.(evento) ?? '');
  } catch {
    /* un errore del controllo delle fonti non ferma una scrittura */
  }
  return senzaFonti ? esito('deny', 'HQ Light: ' + senzaFonti) : null;
}

/** La Regia che scrive in bozze/: con «Passa a Claude Code» approva solo ciò che la persona può approvare nella web. */
function approvazione(evento, file, dati, ambiente) {
  const ruolo = ambiente.ruolo?.(evento) ?? null;
  if (ruolo === null || ruolo === 'capo') return null;
  const testi = testiDopo(evento, ambiente.file(file.percorso));
  if (!testi) return nonTrovato('nella bozza');
  const pubblica = (f) => (f.strumenti ?? '').includes(dati.ghl?.pianificatore?.post ?? 'create-post');
  const sua = (f) =>
    ruolo === 'manager' &&
    norm(f.serve_capo ?? '') === 'no' &&
    !pubblica(f) &&
    Number(String(f.costo_stimato_eur ?? '').replace(',', '.')) === 0;
  if (!testi.map(campiBozza).some((f) => statoDi(f) === 'approvata' && !sua(f))) return null;
  return esito(
    'deny',
    'HQ Light: ' +
      (ruolo === 'manager'
        ? "questa bozza la approva solo il Capo dell'agenzia: è una spesa o una pubblicazione (serve_capo, costo_stimato_eur)"
        : 'in questa agenzia le bozze le approvano il Capo e i Manager') +
      '. Lasciala da approvare e dillo a chi te lo chiede.',
  );
}

/** Un compagno che scrive nella scheda di un cliente: Location e account dei post restano quelli scritti dalla Regia. */
function scritturaScheda(evento, file, dati, ambiente) {
  const prima = ambiente.file(file.percorso) ?? '';
  const testi = testiDopo(evento, prima);
  if (!testi) return nonTrovato('nella scheda');
  const riga = (testo, campo) => valoriScheda(testo, campo).join('\n');
  const { facebook, instagram, utente } = dati.ghl.pianificatore?.campi ?? {};
  const cambiata = [dati.ghl.campoScheda, facebook, instagram, utente].find(
    (campo) => campo && testi.some((dopo) => riga(dopo, campo) !== riga(prima, campo)),
  );
  if (!cambiata) return null;
  return esito(
    'deny',
    'HQ Light: la riga «' +
      cambiata +
      '» della scheda la cambia solo la Regia, perché dice ' +
      (cambiata === dati.ghl.campoScheda ? 'di quale cliente si leggono i dati' : 'dove escono i post') +
      '. Chiedi a lei.',
  );
}

/** Dove si scrivono i file (decisione 545): null se va bene. */
function scritturaFile(evento, dati, ambiente) {
  const regia = !compagno(evento, dati, ambiente);
  const file = bersaglio(evento, ambiente);
  if (!file)
    return esito('deny', 'HQ Light: percorso non valido. Scrivilo in modo normale, per esempio bozze/<nome>.md.');
  if (file.dentro === null) {
    const motivo = regia
      ? fuoriVietato(file)
      : 'gli agenti scrivono solo nella cartella di HQ Light. Le consegne vanno in clienti/<cliente>/consegne/';
    return motivo ? esito('deny', 'HQ Light: ' + motivo + '.') : null;
  }
  const { cartelle, file: singoli, fissi } = dati.scrittura;
  const [cima, ...resto] = file.dentro.split('/');
  if (!singoli.includes(file.dentro) && !(resto.length > 0 && cartelle.includes(cima)))
    return esito(
      'deny',
      'HQ Light: qui si scrive solo in ' + [...cartelle.map((c) => c + '/'), ...singoli].join(', ') + '. Il resto è di HQ Light.',
    );
  if (fissi.some((f) => nomeFile(f) === file.dentro) || /^registro\/(ricerche-|post-social\.)/.test(file.dentro))
    return esito('deny', 'HQ Light: ' + file.dentro + ' lo scrive HQ Light da solo: non si modifica.');
  if (cima === 'clienti' && resto[1] === 'scheda.md' && !regia) return scritturaScheda(evento, file, dati, ambiente);
  if (cima !== 'bozze') return null;
  return regia ? approvazione(evento, file, dati, ambiente) : scritturaBozza(evento, file, ambiente);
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

// l'ora: date da solo o con un formato fra virgolette (date "+%Y-%m-%d %H:%M"), mai altre opzioni o altri comandi
const ORA = /^date(?: (["'])\+[%A-Za-z0-9 :_.,/-]+\1)?$/;
const SCARICA = new RegExp('^node scarica\\.mjs "bozze/' + NOME_BOZZA + '"$');
const RISPARMIO = /^node risparmio\.mjs(?: 20\d{2}-(?:0[1-9]|1[0-2]))?$/;

const oggetto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** Valori dei campi indicati, a qualsiasi profondità dell'input. */
function valoriCampi(input, campi, out = [], profondita = 0) {
  if (profondita > 8 || input === null || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input)) {
    if (campi.includes(k)) out.push(v);
    if (v && typeof v === 'object') valoriCampi(v, campi, out, profondita + 1);
  }
  return out;
}

const normAct = (s) => String(s).trim().toLowerCase().replace(/^act_/, '');

/** Cosa c'è scritto nelle righe «- Campo: valore» della scheda cliente con quel campo. */
function valoriScheda(testo, campo) {
  const out = [];
  for (const riga of String(testo ?? '').split(/\r?\n/)) {
    const m = /^\s*[-*]\s*([^:]+):(.*)$/.exec(riga);
    if (m && m[1].trim().toLowerCase() === String(campo).toLowerCase()) out.push(m[2].trim());
  }
  return out;
}

/** Ad account (act_…) scritti nella riga della scheda cliente, normalizzati. */
export function accountScheda(testo, campo) {
  return valoriScheda(testo, campo).flatMap((v) => (v.match(/act_[A-Za-z0-9_]+/g) ?? []).map(normAct));
}

/** Scrittura Meta con bozza approvata: il motivo del rifiuto, o null se va bene. */
function controlloMeta(strumento, input, bozza, evento, dati, ambiente) {
  const m = dati.meta;
  const i = oggetto(input) ?? {};
  const cliente = String(bozza.campi.cliente ?? '').trim();
  if (!cliente) return 'la bozza non indica il cliente (cliente:), quindi non si sa quale ad account usare';
  const ammessi = accountScheda(ambiente.scheda(evento, cliente), m.campoScheda);
  if (ammessi.length === 0)
    return 'nella scheda di ' + cliente + ' manca l\'ad account Meta (riga «' + m.campoScheda + '», act_…)';
  const valori = valoriCampi(i, m.campiAccount);
  if (valori.length === 0) return 'manca l\'ad account nella chiamata (ad_account_id = act_…)';
  for (const v of valori)
    if (typeof v !== 'string' || !ammessi.includes(normAct(v)))
      return 'l\'ad account ' + String(v) + ' non è quello della scheda di ' + cliente;
  if (valoriCampi(i, m.campiSpesa).length > 0)
    return 'niente budget o spesa via connettore: l\'unità non è verificata. Il budget si cambia con il browser (campo in euro)';
  for (const st of valoriCampi(i, ['status', 'configured_status']))
    if (st !== 'PAUSED') return 'via connettore si crea o si mette solo in pausa (status: PAUSED): attivare è del Capo';
  if (strumento === 'ads_update_entity') {
    const chiavi = Object.keys(i);
    const id = chiavi.filter((k) => m.campiId.includes(k));
    const resto = chiavi.filter((k) => !m.campiAccount.includes(k) && !m.campiId.includes(k) && !m.campiTipo.includes(k));
    if (id.length !== 1) return 'ads_update_entity: serve l\'id di un solo oggetto';
    if (resto.length !== 1 || resto[0] !== 'status' || i.status !== 'PAUSED')
      return 'ads_update_entity: solo status PAUSED, nient\'altro (il budget si cambia con il browser)';
  }
  if (strumento === 'ads_create_campaign' && i.status !== 'PAUSED')
    return 'la campagna nasce solo in pausa (status: PAUSED)';
  return null;
}

/** Un SMS parte tra le 9 e le 20, ora italiana, e mai prima dell'ora scritta nella bozza (decisione 577). */
function troppoPresto(testo, adesso) {
  const dalle = /invio[_ ]dalle\W+(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/i.exec(String(testo ?? '').split(/^##[ \t]+Esecuzione\b/im)[0]);
  const ora = adesso.slice(11);
  const riprova = '. Non è un errore: la bozza resta approvata e si esegue a quell\'ora';
  if (dalle && !Number.isNaN(Date.parse(dalle[1] + 'T' + dalle[2] + ':00Z')) && adesso < dalle[1] + ' ' + dalle[2])
    return 'questo SMS parte dal ' + dalle[1] + ' alle ' + dalle[2] + ', adesso sono le ' + ora + riprova;
  if (ora < '09:00' || ora >= '20:00')
    return 'gli SMS si mandano tra le 9 e le 20, adesso sono le ' + ora + riprova;
  return null;
}

/** Scrittura GoHighLevel con bozza approvata: il motivo del rifiuto, o null. */
function controlloGhl(input, dati, bozza, ambiente) {
  const i = oggetto(input) ?? {};
  if (i.operationId === 'send-a-new-message' && norm(oggetto(oggetto(i.params)?.body)?.type) === 'sms')
    return troppoPresto(bozza.testo, ambiente.adesso());
  if (dati.ghl.calendari.includes(i.operationId)) {
    const body = oggetto(oggetto(i.params)?.body);
    if (!body || body.googleInvitationEmails !== false)
      return i.operationId + ': serve googleInvitationEmails: false nel body (niente inviti Google ai clienti)';
  }
  return null;
}

/**
 * Un post da programmare (decisione 570): la guardia lo legge dalla bozza approvata e scrive lei la chiamata. L'agente dice
 * solo quale bozza e quale file.
 */
function postProgrammato(evento, agente, validi, dati, ambiente) {
  const input = oggetto(evento.tool_input) ?? {};
  const params = oggetto(input.params) ?? {};
  const no = (motivo) => esito('deny', 'HQ Light: bloccata. ' + motivo + '.');
  if (!postSocial)
    return no('Per ora i post non si programmano, perché manca post-social.mjs. Il Capo deve aggiornare HQ Light: dillo alla Regia');
  const pronte = bozzeApprovate(agente, validi, 'execute_operation', input, evento, ambiente);
  const nomi = pronte.map((b) => b.nome).join(', ');
  if (pronte.length === 0)
    return no(
      input.operationId +
        " è un'azione esterna e nessuna tua bozza approvata dal Capo, non ancora eseguita, la elenca nel campo strumenti",
    );
  const nome = String(params.bozza ?? '').trim().replace(/^bozze[\\/]/, '');
  const bozza = nome ? pronte.find((b) => b.nome === nome) : pronte.length === 1 ? pronte[0] : null;
  if (!bozza)
    return no(
      (nome ? '«' + nome + '» non è una tua bozza approvata e da eseguire' : 'Di\' quale post, in params.bozza') +
        '. Pronte: ' +
        nomi,
    );
  const cliente = String(bozza.campi.cliente ?? '').trim();
  const scheda = ambiente.scheda(evento, cliente);
  if (scheda === null) return no('Non trovo la scheda del cliente della bozza (clienti/' + cliente + '/scheda.md)');
  const p = postSocial.preparaChiamata({
    operationId: input.operationId,
    params,
    bozza: { ...bozza, campi: { ...bozza.campi, cliente } },
    scheda,
    campi: dati.ghl.pianificatore.campi,
    cartella: ambiente.cartella(evento),
    chiamata: evento.tool_use_id,
  });
  if (p.motivo !== null) return no('bozze/' + bozza.nome + ': ' + p.motivo);
  const ok = esito('allow', 'HQ Light: ' + p.detto + ' della bozza approvata dal Capo (bozze/' + bozza.nome + ').');
  ok.hookSpecificOutput.updatedInput = p.input;
  return ok;
}

/** Gli id della scheda di una chiamata su GoHighLevel: nella riga c'è l'id, da solo o accanto al nome. */
const locationClienti = (evento, dati, ambiente) =>
  (ambiente.schede?.(evento) ?? []).flatMap((testo) =>
    valoriScheda(testo, dati.ghl.campoScheda).flatMap((v) => v.match(/[\w-]+/g) ?? []),
  );

const MANCA_RIDUCE =
  'per ora i dati di persone di GoHighLevel non si leggono, perché manca il pezzo che toglie telefoni ed email dalle risposte. Il Capo deve chiudere e riaprire Claude Code: dillo alla Regia.';

/**
 * Account social e utenti di una Location (nella web li cerca HQ, decisione 563): solo la Regia, per scrivere gli id nella
 * scheda. La risposta arriva senza recapiti e con i soli utenti di quella Location.
 */
function ricercaAccount(evento, agente, dati, ambiente) {
  const no = (motivo) => esito('deny', 'HQ Light: ' + motivo);
  if (agente) return no("gli id degli account social li cerca la Regia e li scrive nella scheda del cliente. Chiedi a lei.");
  if (!regoleGhl || !ambiente.riduce?.()) return no(MANCA_RIDUCE);
  const input = evento.tool_input;
  const azienda = input.params?.query?.companyId;
  const motivo = regoleGhl.ghlReadMismatch(
    {
      operationIds: dati.ghl.ricercaAccount,
      locationIds: locationClienti(evento, dati, ambiente),
      companyIds: typeof azienda === 'string' && azienda ? [azienda] : [],
    },
    input,
  );
  return motivo
    ? no('lettura non ammessa, ' + motivo + '.')
    : esito('allow', 'HQ Light: ricerca degli account social di questo cliente. Email e telefoni non arrivano.');
}

/**
 * Quanti contatti e quante trattative ha un cliente (ricerca attiva della web, decisione 582): la Regia può contarli. Le
 * arriva solo il totale, nessuna persona.
 */
function conteggio(evento, dati, ambiente) {
  const no = (motivo) => esito('deny', 'HQ Light: ' + motivo);
  if (!regoleGhl || !ambiente.riduce?.()) return no(MANCA_RIDUCE);
  const motivo = regoleGhl.ghlReadMismatch(
    { operationIds: dati.ghl.conteggi, locationIds: locationClienti(evento, dati, ambiente) },
    evento.tool_input,
  );
  return motivo
    ? no('lettura non ammessa, ' + motivo + '.')
    : esito('allow', 'HQ Light: quanti sono, e basta. Nomi, telefoni ed email non arrivano.');
}

/**
 * Una lettura di GoHighLevel con dati di persone (decisione 548): solo chi la dichiara nel manifest, solo sulla Location di
 * un cliente della light, con le regole della web sui parametri.
 */
function letturaPersone(evento, agente, dati, ambiente) {
  const input = evento.tool_input;
  const op = input.operationId;
  const no = (motivo) => esito('deny', 'HQ Light: ' + motivo);
  if (!agente?.letturePersone.includes(op)) {
    const chi = Object.values(dati.agenti).filter((a) => a.letturePersone.includes(op)).map((a) => a.eroe);
    return no(
      op +
        ' legge dati di persone e ' +
        (agente?.eroe ?? 'la Regia') +
        ' non può farlo. Chi può: ' +
        chi.join(', ') +
        (agente ? '. Chiedi alla Regia di passare a loro il compito.' : '. Passa a loro il compito.'),
    );
  }
  if (!regoleGhl || !ambiente.riduce?.()) return no(MANCA_RIDUCE);
  const campo = dati.ghl.campoScheda;
  const location = locationClienti(evento, dati, ambiente);
  if (input.locationId && !location.includes(input.locationId))
    return no(
      'questa Location non è nella scheda di nessun cliente. Usa l\'id scritto nella riga «' +
        campo +
        '» di clienti/<cliente>/scheda.md. Se manca, chiedilo alla Regia.',
    );
  const motivo = regoleGhl.ghlReadMismatch({ operationIds: agente.letturePersone, locationIds: location }, input);
  if (motivo) return no('lettura non ammessa, ' + motivo + '.');
  return esito('allow', 'HQ Light: lettura ammessa, solo per questo cliente. Telefoni, email e indirizzi non arrivano.');
}

function hostDi(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

const hostAmmesso = (host, domini) =>
  domini.some((d) => (d.startsWith('*.') ? host.endsWith(d.slice(1)) && host.length > d.length - 1 : host === d));

/** Etichette dei campi toccati da una chiamata del browser (per i campi sensibili). */
function etichette(input) {
  const out = [];
  if (typeof input.element === 'string') out.push(input.element);
  if (typeof input.name === 'string') out.push(input.name);
  if (Array.isArray(input.fields))
    for (const f of input.fields) if (f && typeof f.name === 'string') out.push(f.name);
  return out;
}

/** Browser della light (Playwright MCP, profilo persistente): domini dei manifest, azioni solo con bozza. */
function browser(evento, strumento, dati, ambiente) {
  const b = dati.browser;
  const tipo = typeof evento.agent_type === 'string' && evento.agent_type ? norm(evento.agent_type) : '';
  const agente = tipo ? dati.agenti[tipo] : undefined;
  const domini = tipo ? (b.domini[tipo] ?? []) : [...new Set(Object.values(b.domini).flat())];
  const input = oggetto(evento.tool_input) ?? {};
  if (domini.length === 0)
    return esito('deny', 'HQ Light: ' + (agente?.eroe ?? 'questo agente') + ' non usa il browser. Chiedi alla Regia.');
  if (b.apri.includes(strumento)) {
    if (strumento === 'browser_navigate') {
      const host = hostDi(input.url);
      if (!host || !hostAmmesso(host, domini))
        return esito('deny', 'HQ Light: nel browser solo pagine https di ' + domini.join(', ') + '.');
    }
    return esito('allow', 'HQ Light: pagina di un dominio ammesso.');
  }
  // con "filename" una lettura diventa un file sul disco: solo gli screenshot, con un nome semplice (come nella web)
  if (
    input.filename !== undefined &&
    !(strumento === 'browser_take_screenshot' && /^[a-z0-9][a-z0-9 _-]{0,80}\.(png|jpe?g)$/i.test(String(input.filename)))
  )
    return esito('deny', 'HQ Light: togli filename, il risultato arriva comunque.');
  if (b.leggi.includes(strumento)) return esito('allow', 'HQ Light: lettura della pagina.');
  if (!b.agisci.includes(strumento))
    return esito('deny', 'HQ Light: ' + strumento + ' non si usa (niente JavaScript, rete, console o installazioni).');
  if (!agente)
    return esito(
      'deny',
      'HQ Light: la Regia nel browser apre e legge soltanto. Le azioni le fa l\'agente della bozza approvata.',
    );
  const sensibile = new RegExp(b.sensibili, 'i');
  const file = Array.isArray(input.paths) ? input.paths.map(String) : [];
  if (etichette(input).some((t) => sensibile.test(t)) || file.some((p) => sensibile.test(p)))
    return esito(
      'deny',
      'HQ Light: password, codici, pagamenti e documenti li scrive solo la persona, nella finestra del browser. Fermati e chiedi al Capo di farlo.',
    );
  if (strumento === 'browser_handle_dialog' && (input.accept !== true || input.promptText !== undefined))
    return esito('deny', 'HQ Light: nei dialoghi si accetta soltanto, senza testo.');
  for (const host of domini) {
    if (host.startsWith('*.')) continue;
    const bozza = bozzaApprovata(agente, [{ id: 'browser' }], host, input, evento, ambiente);
    if (bozza)
      return esito(
        'allow',
        'HQ Light: passo del piano della bozza approvata (bozze/' + bozza.nome + '). Esegui solo i passi scritti lì, nell\'ordine.',
      );
  }
  return esito(
    'deny',
    'HQ Light: bloccata. Nel browser clicchi, scrivi o carichi file solo con una tua bozza approvata dal Capo che elenca browser/<dominio> in strumenti (' +
      domini.join(', ') +
      ').',
  );
}

/** Terminale, solo per la madre: aggiornamento (in un clone), eliminazione di bozze, file da scaricare, data e ora. */
function terminale(evento, dati, ambiente) {
  if (typeof evento.agent_type === 'string' && evento.agent_type)
    return esito('deny', 'HQ Light: i compagni di squadra non usano il terminale.');
  const comando = String(evento.tool_input?.command ?? '').trim();
  const elimina = eliminaBozze(evento, comando, ambiente);
  if (elimina) return elimina;
  if (ORA.test(comando)) return esito('allow', 'HQ Light: data e ora.');
  if (SCARICA.test(comando))
    return esito('allow', 'HQ Light: scarico i file di questa bozza nella cartella del cliente.');
  if (RISPARMIO.test(comando)) return esito('allow', 'HQ Light: il risparmio del mese, letto dal registro.');
  if (comando !== dati.aggiornamento)
    return esito(
      'deny',
      "HQ Light: il terminale serve solo per l'aggiornamento (" +
        dati.aggiornamento +
        '), per l\'ora (date), per scaricare i file di una bozza (node scarica.mjs "bozze/<nome>.md"), per il risparmio del mese (node risparmio.mjs AAAA-MM) e per eliminare bozze.',
    );
  if (!ambiente.clone(evento))
    return esito(
      'deny',
      "HQ Light: questa cartella non è un clone del repository di HQ Light, quindi non si aggiorna da qui. Si va avanti con la versione che c'è.",
    );
  return esito('allow', 'HQ Light: aggiornamento della light (solo avanti veloce, nessun file locale toccato).');
}

/**
 * Chi non può approvare una bozza: ogni agente, tranne il coordinatore in una sessione separata (decisione 516). Un
 * sottoagente ha 'agent_id'; un compagno di squadra può non averlo (riquadri tmux o iTerm2), ma non ha il segno.
 */
function compagno(evento, dati, ambiente) {
  if (typeof evento.agent_type !== 'string' || !evento.agent_type) return false;
  if (!dati.regia || norm(evento.agent_type) !== dati.regia || evento.agent_id) return true;
  return ambiente.separata?.() !== true;
}

/** Come si chiama la sessione madre per chi le scrive. */
const REGIA = ['main', 'teamlead', 'lead', 'leader', 'regia'];

/**
 * A chi si può scrivere: la squadra e la Regia (decisione 572). Claude Code fa vedere anche le altre sessioni aperte sul
 * computer, di altri progetti: un messaggio sbagliato porterebbe lì i dati di un cliente, o un lavoro da fare.
 */
function messaggio(evento, dati) {
  const squadra = Object.entries(dati.agenti).flatMap(([tipo, x]) => [norm(tipo), norm(x.eroe)]);
  const dentro = (a) => {
    if (typeof a !== 'string') return false;
    // un compagno può avere un numero («kai-2»), la squadra dopo la chiocciola o il riferimento tra parentesi quadre
    const nome = norm(a.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/@[\w-]+$/, '').replace(/-\d+$/, ''));
    // l'ultimo caso è il codice di un proprio aiutante: vive in questa sessione
    return REGIA.includes(nome) || nome === dati.regia || squadra.includes(nome) || /^a[0-9a-f]{12,}$/.test(a);
  };
  // Claude Code scrive il destinatario in due campi: devono andare bene tutti e due
  const a = [evento.tool_input?.to, evento.tool_input?.recipient].filter((x) => x !== undefined && x !== null);
  if (a.length > 0 && a.every(dentro)) return null;
  return esito(
    'deny',
    'HQ Light: si scrive solo alla squadra (' +
      Object.keys(dati.agenti).join(', ') +
      ') e alla Regia. Le altre sessioni aperte su questo computer sono di altri progetti. Se la Regia non risponde, finisci qui con la sintesi.',
  );
}

/** Decide una chiamata (null: nessuna decisione). */
export function decidi(evento, dati = DATI, ambiente = AMBIENTE) {
  const tool = typeof evento?.tool_name === 'string' ? evento.tool_name : '';
  if (tool === 'Bash' || tool === 'PowerShell') return terminale(evento, dati, ambiente);
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return scritturaFile(evento, dati, ambiente);
  if (tool === 'SendMessage') return messaggio(evento, dati);
  if (!tool.startsWith('mcp__')) return null;
  const parti = tool.split('__');
  const server = parti[1] ?? '';
  const strumento = parti.slice(2).join('__');
  if (dati.browser && norm(server) === dati.browser.server) return browser(evento, strumento, dati, ambiente);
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
            ? ' Su Drive puoi solo salvare nella cartella del cliente: create_file con parentId, oppure search_files con excludeContentSnippets: true per trovare la sottocartella. I materiali del cliente li leggi in clienti/<cliente>/materiali.md: se manca qualcosa, dillo alla Regia.'
            : ' Chiedi alla Regia di passare il compito a chi ce l\'ha.'),
      );
  }
  const meta = Boolean(dati.meta) && validi.some((c) => c.id === dati.meta.connettore);
  if (meta && dati.meta.spesa.includes(strumento))
    return esito(
      'deny',
      'HQ Light: ' + strumento + ' è una spesa (attiva o promuove): non si esegue mai da qui. Lo fa il Capo in Gestione inserzioni.',
    );
  if (meta && agente && dati.meta.maiAiCompagni.includes(strumento))
    return esito('deny', 'HQ Light: ' + strumento + ' non serve: usa l\'ad account scritto nella scheda del cliente.');
  const suGhl = validi.some((c) => c.id === 'ghl');
  const ghl = suGhl && strumento === 'execute_operation';
  if (ghl && dati.ghl && dati.ghl.mai.includes(evento.tool_input?.operationId))
    return esito('deny', 'HQ Light: ' + evento.tool_input.operationId + ' non si usa mai (manda email vere).');
  if (ghl && !evento.agent_type && dati.ghl.conteggi?.includes(evento.tool_input?.operationId))
    return conteggio(evento, dati, ambiente);
  if (ghl && dati.ghl.letturePersone.includes(evento.tool_input?.operationId))
    return letturaPersone(evento, agente, dati, ambiente);
  if (ghl && dati.ghl.ricercaAccount?.includes(evento.tool_input?.operationId))
    return ricercaAccount(evento, agente, dati, ambiente);
  const pianificatore = ghl && agente ? dati.ghl.pianificatore : null;
  if (pianificatore) {
    const op = evento.tool_input?.operationId;
    const suo = norm(evento.agent_type) === pianificatore.agente;
    if (suo && pianificatore.operazioni.includes(op)) return postProgrammato(evento, agente, validi, dati, ambiente);
    if (suo && !letturaGhl(evento.tool_input, dati))
      return esito(
        'deny',
        'HQ Light: in GoHighLevel ' + agente.eroe + ' programma solo i post (' + pianificatore.operazioni.join(', ') + ').',
      );
    if (!suo && op === pianificatore.post)
      return esito(
        'deny',
        'HQ Light: i post li programma solo ' +
          (dati.agenti[pianificatore.agente]?.eroe ?? pianificatore.agente) +
          '. Chiedi alla Regia di passare a chi li fa.',
      );
  }
  const scrittura = ghl
    ? !letturaGhl(evento.tool_input, dati)
    : validi.some((c) => c.scritture.includes(strumento)) || SCRIVE.test(strumento) || SCRIVE.test(strumento.toLowerCase());
  if (scrittura && agente) {
    const tutte = bozzeApprovate(agente, validi, strumento, evento.tool_input, evento, ambiente);
    // con più messaggi approvati conta la bozza di quella persona
    const contatto = oggetto(oggetto(evento.tool_input?.params)?.body)?.contactId;
    const bozza =
      (typeof contatto === 'string' && contatto && tutte.find((b) => b.testo.includes(contatto))) || tutte[0] || null;
    if (bozza) {
      const motivo = meta
        ? controlloMeta(strumento, evento.tool_input, bozza, evento, dati, ambiente)
        : ghl
          ? controlloGhl(evento.tool_input, dati, bozza, ambiente)
          : null;
      if (motivo) return esito('deny', 'HQ Light: bloccata. ' + motivo + '. La bozza resta da eseguire: dillo alla Regia.');
      return esito(
        'allow',
        'HQ Light: esecuzione della bozza approvata dal Capo (bozze/' + bozza.nome + '). Esegui solo quello che c\'è scritto.',
      );
    }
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
  if (suGhl)
    return esito(
      'deny',
      'HQ Light: ' + strumento + ' non è tra gli strumenti di GoHighLevel di HQ Light. Le letture si fanno con execute_operation.',
    );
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
