/**
 * Prova dal vivo di UNA risposta in chat (decisione 129): Kai risponde a un messaggio d'esempio di Nilo con il CLI
 * locale e Haiku, senza strumenti. Consuma una chiamata leggera dell'abbonamento: usarla solo per verificare formato e
 * strumenti negati.
 *
 *   HQ_CLAUDE_BIN=C:/Users/<utente>/.local/bin/claude.exe node packages/runtime/scripts/prova-risposta-chat.ts
 *
 * `HQ_TEE_SCRIPT`: facoltativo, uno script Node che fa da tramite al CLI (es. per salvare lo stream grezzo).
 */
import { ChatMessage, generateChatReply, LocalCliExecutor } from '@hq/core';

const bin = process.env.HQ_CLAUDE_BIN ?? 'claude';
const tee = process.env.HQ_TEE_SCRIPT;
const executor = new LocalCliExecutor(
  tee ? { command: process.execPath, commandArgs: [tee, bin] } : { command: bin },
);
const message = ChatMessage.parse({
  id: crypto.randomUUID(),
  workspaceId: crypto.randomUUID(),
  channel: 'squadra',
  clientId: null,
  author: { type: 'agent', agentSlug: 'clark-kent' },
  authorName: 'Nilo',
  kind: 'handoff',
  text: '@Kai tre recensioni questa settimana dicono che la sala pesi la sera è troppo affollata: potrebbe servire un annuncio sui corsi del mattino?',
  mentions: [{ type: 'agent', agentSlug: 'tony-stark', label: '@Kai' }],
  proposals: [],
  runId: null,
  draftId: null,
  replyTo: null,
  dedupeKey: null,
  createdAt: new Date().toISOString(),
});
const t0 = Date.now();
const out = await generateChatReply({
  executor,
  agentSlug: 'tony-stark',
  agentName: 'Tony Stark',
  role: 'Annunci e creatività',
  model: 'haiku',
  message,
});
console.log(
  JSON.stringify(
    {
      risposta: out.reply,
      consumo: out.usage,
      millisecondi: Date.now() - t0,
      guardia: out.guardLog,
      strumentiConcessi: out.request.allowedTools,
      nessunoStrumento: out.request.noTools,
    },
    null,
    2,
  ),
);
