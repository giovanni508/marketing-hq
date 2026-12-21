// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// Guardia di HQ Light: hook PreToolUse sugli strumenti MCP (decisione 425).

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
  ]
};

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

/** Decide una chiamata (null: nessuna decisione). */
export function decidi(evento, dati = DATI) {
  const tool = typeof evento?.tool_name === 'string' ? evento.tool_name : '';
  if (!tool.startsWith('mcp__')) return null;
  const parti = tool.split('__');
  const server = parti[1] ?? '';
  const strumento = parti.slice(2).join('__');
  const connettori = connettoriDi(server, strumento, dati);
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
          '). Chiedi alla Regia di passare il compito a chi ce l\'ha.',
      );
  }
  const ghl = validi.some((c) => c.id === 'ghl') && strumento === 'execute_operation';
  const scrittura = ghl
    ? !letturaGhl(evento.tool_input, dati)
    : validi.some((c) => c.scritture.includes(strumento)) || SCRIVE.test(strumento) || SCRIVE.test(strumento.toLowerCase());
  if (scrittura)
    return esito(
      'ask',
      'HQ Light: azione esterna (' +
        strumento +
        '). Approva solo se il Capo ha già approvato la bozza in bozze/ per questa azione.',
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
    process.stdout.write(JSON.stringify(esito('ask', 'HQ Light: la guardia non ha letto la chiamata. Controlla prima di approvare.')));
    return;
  }
  const d = decidi(evento);
  if (d) process.stdout.write(JSON.stringify(d));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principale();
