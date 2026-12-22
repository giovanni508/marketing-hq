'use client';

import type { Draft } from '@hq/core/browser';
import { Balloon, Button } from '@hq/ui';
import type { DraftView } from '@/data/types';
import { Part, PayloadView } from './payload';
import { Variants } from './variants';

// ------------------------------------------------------------ testo modificabile
/** Una bozza che è un testo solo (una risposta, un messaggio): si legge e si corregge come tale. */
export const hasOneText = (p: unknown): p is { testo: string } =>
  p != null && typeof p === 'object' && 'testo' in p && typeof (p as { testo: unknown }).testo === 'string';
export const editableOf = (p: unknown): string => (hasOneText(p) ? p.testo : JSON.stringify(p, null, 2));
/** Se la bozza porta una chiamata SMS (`mcp.params.body.message`), il testo modificato va anche lì: devono coincidere. */
function withMcpMessage(payload: Record<string, unknown>, text: string): Record<string, unknown> {
  const mcp = payload.mcp as { params?: { body?: Record<string, unknown> } } | undefined;
  if (!mcp?.params?.body || typeof mcp.params.body.message !== 'string') return payload;
  return {
    ...payload,
    mcp: { ...mcp, params: { ...mcp.params, body: { ...mcp.params.body, message: text } } },
  };
}
export const payloadFrom = (orig: unknown, text: string): unknown =>
  hasOneText(orig) ? withMcpMessage({ ...orig, testo: text }, text) : JSON.parse(text);

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** La chiamata `mcp` approvata, in forma leggibile; il JSON completo si apre sotto. */
export function McpCall({ draft }: { draft: Draft }) {
  const p = draft.payload as Record<string, unknown> | null;
  const mcp = p?.mcp as Record<string, unknown> | undefined;
  if (!mcp || typeof mcp !== 'object') return null;
  const rows: [string, string][] = [];
  if (str(mcp.operationId)) {
    const body = ((mcp.params as Record<string, unknown> | undefined)?.body ?? {}) as Record<string, unknown>;
    rows.push(['Con', 'GoHighLevel, dal tuo computer']);
    if (str(body.type)) rows.push(['Cosa', String(body.type)]);
    const to = str(p?.nome_contatto) ?? str(body.contactId);
    if (to) rows.push(['A chi', to]);
    // il testo è già nel fumetto qui sopra: si ripete solo se fosse diverso
    if (str(body.message) && body.message !== p?.testo) rows.push(['Testo', String(body.message)]);
  } else if (str(mcp.card)) rows.push(['Con', 'Meta Ads, dal tuo computer']);
  const state =
    draft.status === 'executed'
      ? 'Eseguita'
      : draft.status === 'failed'
        ? 'Non riuscita: si può ritentare'
        : draft.status === 'approved' || draft.status === 'edited'
          ? 'Approvata, parte appena il computer è libero'
          : draft.status === 'rejected'
            ? 'Non parte: bozza rifiutata'
            : 'Dopo il tuo ok, una volta sola';
  rows.push(['Quando', state]);
  return (
    <section aria-label="Chiamata che partirà" className="mt-5">
      <h3 className="mb-2 text-sm font-semibold text-text-dim">Cosa parte con il tuo ok</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-dim">{k}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 [&>details]:border-t-0">
        <Part label="La richiesta completa, com’è scritta">
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-cave-deep/60 p-3 font-mono text-[11.5px] text-text-dim">
            {JSON.stringify(mcp, null, 2)}
          </pre>
        </Part>
      </div>
    </section>
  );
}

/** Azione manuale (`mcpOperations: []`): istruzioni dal payload e, a bozza approvata, "Segna come fatto". */
export function ManualSteps({ v, onDone, busy }: { v: DraftView; onDone: () => void; busy: boolean }) {
  const p = v.draft.payload as Record<string, unknown> | null;
  const steps = Array.isArray(p?.istruzioni_operatore)
    ? ((p?.istruzioni_operatore ?? []) as unknown[]).map(String)
    : [];
  const risks = Array.isArray(p?.rischi) ? ((p?.rischi ?? []) as unknown[]).map(String) : [];
  const decided = v.draft.status === 'approved' || v.draft.status === 'edited';
  return (
    <section
      aria-label="Da eseguire a mano"
      className="mt-5 rounded-card border border-line bg-surface-3/25 p-4"
    >
      <h3 className="text-sm font-semibold">Da fare a mano, dopo l&rsquo;ok</h3>
      <p className="mt-0.5 text-[13px] text-text-dim">Nessuno strumento può farlo da solo. Si fa così:</p>
      {steps.length ? (
        <ol className="mt-2.5 flex flex-col gap-1.5 text-sm">
          {steps.map((x, i) => (
            <li key={x} className="flex gap-2.5">
              <span className="num w-4 shrink-0 text-right text-text-faint">{i + 1}</span>
              <span className="min-w-0">{x}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm text-text-dim">L&rsquo;agente non ha scritto i passi.</p>
      )}
      {risks.length ? (
        <ul className="mt-2.5 list-disc pl-5 text-[13px] text-bad-text">
          {risks.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {v.draft.status === 'executed' ? (
        <p className="mt-2.5 text-[13px] text-ok">Segnata come fatta.</p>
      ) : v.canMarkDone ? (
        <Button variant="primary" className="mt-3 max-md:h-11" onClick={onDone} disabled={busy} busy={busy}>
          {busy ? 'Salvo…' : 'Segna come fatto'}
        </Button>
      ) : decided ? (
        <p className="mt-2.5 text-[13px] text-text-faint">
          Solo chi può approvare questa bozza la segna come fatta.
        </p>
      ) : null}
    </section>
  );
}

/** Mostrati altrove nella scheda: la richiesta che parte, i passi nel browser, le istruzioni a mano. */
const ELSEWHERE = ['mcp', 'browser', 'istruzioni_operatore', 'rischi'];

/** Il contenuto della bozza, nella forma in cui verrà visto. `below`: sopra ci sono già i file consegnati. */
export function Preview({ draft, color, below = false }: { draft: Draft; color: string; below?: boolean }) {
  const p = draft.payload as Record<string, unknown> | null;
  if (p && Array.isArray(p.varianti) && p.varianti.length > 0)
    return (
      <div className="flex flex-col gap-5">
        <Variants items={p.varianti} color={color} />
        <PayloadView payload={p} skip={[...ELSEWHERE, 'varianti']} open={false} />
      </div>
    );
  if (hasOneText(p)) {
    const reply = p as Record<string, unknown>;
    const who = str(reply.autore) ?? str(reply.nome_contatto);
    const review = typeof reply.reviewId === 'string';
    const named = review || (reply.mcp != null && typeof reply.mcp === 'object');
    return (
      <div className="flex flex-col gap-4">
        <div>
          <Balloon accent={color} tail={false} className="max-w-2xl px-4 py-3.5 text-[15px] leading-relaxed">
            <span className="whitespace-pre-wrap">{p.testo}</span>
          </Balloon>
          {review ? (
            <p className="mt-2.5 text-[13px] text-text-dim">
              {who
                ? `È la risposta alla recensione di ${who.replace(/\.$/, '')}.`
                : 'È la risposta a una recensione.'}
            </p>
          ) : null}
        </div>
        <PayloadView
          payload={p}
          skip={[...ELSEWHERE, 'testo', ...(named ? ['autore', 'nome_contatto'] : [])]}
          open={false}
        />
      </div>
    );
  }
  return <PayloadView payload={p} skip={ELSEWHERE} open={!below} />;
}
