// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// Riduce le risposte di GoHighLevel con dati di persone prima che arrivino a Claude (decisione 548).

const CON_NOMI = ["nilo","pia","rio","vera","mira"];
const BREVI = ["getFunnels","get-workflow","get-forms","get-surveys","get-calendars","get-pipelines","list-email-templates","get-custom-fields","get-location-tags","count-contacts","search-opportunity"];

import { readFileSync } from 'node:fs';

// se l'hook fallisce Claude legge la risposta intera: si parte dall'avviso e si esce sempre senza errori
let testo =
  "HQ Light: non ho potuto controllare questa risposta e l'ho tolta. Non ripetere la chiamata: dillo alla Regia.";
try {
  const { reduceGhlResponse } = await import('./ghl-reduce.mjs');
  const evento = JSON.parse(readFileSync(0, 'utf8'));
  const agente = String(evento.agent_type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  testo = reduceGhlResponse(evento.tool_input.operationId, evento.tool_response, {
    names: CON_NOMI.includes(agente),
    locationIds: [evento.tool_input.locationId],
    // la Regia guarda solo quanto lavoro c'è già (decisione 582): nomi, stato e totali
    brief: !evento.agent_type && BREVI.includes(evento.tool_input.operationId),
  });
} catch {
  /* resta l'avviso */
}
// null: l'operazione non ha dati di persone, la risposta resta com'è
if (testo !== null)
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PostToolUse', updatedMCPToolOutput: [{ type: 'text', text: testo }] },
    }),
  );
