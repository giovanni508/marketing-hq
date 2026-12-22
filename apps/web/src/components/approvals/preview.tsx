'use client';

import type { Draft } from '@hq/core/browser';
import { Balloon, Button } from '@hq/ui';
import type { DraftView } from '@/data/types';

// ------------------------------------------------------------ testo modificabile
export const editableOf = (p: unknown): string => {
  if (p && typeof p === 'object' && 'testo' in p && typeof (p as { testo: unknown }).testo === 'string')
    return (p as { testo: string }).testo;
  return JSON.stringify(p, null, 2);
};
/** Se la bozza porta una chiamata SMS (`mcp.params.body.message`), il testo modificato va anche lì: devono coincidere. */
function withMcpMessage(payload: Record<string, unknown>, text: string): Record<string, unknown> {
  const mcp = payload.mcp as { params?: { body?: Record<string, unknown> } } | undefined;
  if (!mcp?.params?.body || typeof mcp.params.body.message !== 'string') return payload;
  return {
    ...payload,
    mcp: { ...mcp, params: { ...mcp.params, body: { ...mcp.params.body, message: text } } },
  };
}
export const payloadFrom = (orig: unknown, text: string): unknown => {
  if (
    orig &&
    typeof orig === 'object' &&
    'testo' in orig &&
    typeof (orig as { testo: unknown }).testo === 'string'
  )
    return withMcpMessage({ ...(orig as object), testo: text }, text);
  return JSON.parse(text);
};

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** La chiamata `mcp` approvata, in forma leggibile; il JSON completo si apre sotto. */
export function McpCall({ draft }: { draft: Draft }) {
  const p = draft.payload as Record<string, unknown> | null;
  const mcp = p?.mcp as Record<string, unknown> | undefined;
  if (!mcp || typeof mcp !== 'object') return null;
  const rows: [string, string][] = [];
  if (str(mcp.operationId)) {
    const body = ((mcp.params as Record<string, unknown> | undefined)?.body ?? {}) as Record<string, unknown>;
    rows.push(['Servizio', 'GoHighLevel (execute_operation)'], ['Operazione', String(mcp.operationId)]);
    if (str(body.type)) rows.push(['Tipo', String(body.type)]);
    const to = [str(p?.nome_contatto), str(body.contactId)].filter(Boolean).join(', ');
    if (to) rows.push(['Destinatario', to]);
    if (str(body.message)) rows.push(['Testo che parte', String(body.message)]);
    if (str(mcp.locationId)) rows.push(['Location', String(mcp.locationId)]);
  } else if (str(mcp.card)) {
    rows.push(['Servizio', 'Meta Ads'], ['Operazione', `${mcp.card}.${mcp.action}`]);
    for (const [k, v] of Object.entries((mcp.args ?? {}) as Record<string, unknown>))
      rows.push([k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  }
  const state =
    draft.status === 'executed'
      ? 'Eseguita'
      : draft.status === 'failed'
        ? 'Esecuzione fallita: si può ritentare'
        : draft.status === 'approved' || draft.status === 'edited'
          ? 'Approvata: parte alla prossima esecuzione'
          : draft.status === 'rejected'
            ? 'Non parte: bozza rifiutata'
            : 'Parte solo dopo l’approvazione, una volta sola';
  rows.push(['Stato', state]);
  return (
    <section
      aria-label="Chiamata che partirà"
      className="mt-4 rounded-card border border-line bg-cave-deep/60 p-4"
    >
      <h4 className="mb-2.5 text-sm font-semibold">Cosa partirà esattamente</h4>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-faint">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-2.5 text-xs">
        <summary className="cursor-pointer select-none font-semibold text-text-dim">
          Chiamata completa (JSON)
        </summary>
        <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-surface-2 p-2.5 font-mono text-[11px] text-text-dim">
          {JSON.stringify(mcp, null, 2)}
        </pre>
      </details>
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
      className="mt-4 rounded-card border border-line bg-surface-3/25 p-4"
    >
      <h4 className="text-sm font-semibold">Da eseguire a mano</h4>
      <p className="mt-0.5 text-[13px] text-text-dim">
        Nessuno strumento può farlo da solo: dopo l&rsquo;ok si fa così.
      </p>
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

export function Preview({ draft, color }: { draft: Draft; color: string }) {
  const p = draft.payload as Record<string, unknown> | null;
  // il piano nel browser ha la sua sezione (BrowserPlanSection): niente JSON grezzo qui
  if (p && typeof p.browser === 'object' && p.browser !== null) return null;
  if (p && Array.isArray(p.varianti))
    return (
      <ol className="grid gap-3 @2xl:grid-cols-3" aria-label="Varianti">
        {(p.varianti as { hook: string; copy: string; cta: string }[]).map((v, i) => (
          <li key={v.hook} className="flex flex-col rounded-card border border-line bg-surface-3/30 p-4">
            <p className="text-xs font-semibold text-text-faint">Variante {i + 1}</p>
            <p className="mt-1.5 font-display text-lg leading-snug" style={{ color }}>
              {v.hook}
            </p>
            <p className="mt-1.5 flex-1 text-sm text-text-dim">{v.copy}</p>
            <span className="mt-3.5 self-start rounded-[10px] border border-line-strong px-2.5 py-1 text-xs font-semibold text-text">
              {v.cta}
            </span>
          </li>
        ))}
      </ol>
    );
  if (p && typeof p.testo === 'string')
    return (
      <div>
        <Balloon accent={color} tail={false} className="max-w-2xl px-4 py-3.5 text-[15px] leading-relaxed">
          <span className="whitespace-pre-wrap">{p.testo}</span>
        </Balloon>
        {typeof p.reviewId === 'string' ? (
          <p className="mt-2.5 text-[13px] text-text-dim">
            {(str(p.autore) ?? str(p.nome_contatto))
              ? `È la risposta alla recensione di ${(str(p.autore) ?? str(p.nome_contatto))?.replace(/\.$/, '')}.`
              : 'È la risposta a una recensione.'}
          </p>
        ) : null}
      </div>
    );
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-card border border-line bg-cave-deep/60 p-4 text-sm">
      {p && typeof p === 'object'
        ? Object.entries(p).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-text-faint">{k.replaceAll('_', ' ')}</dt>
              <dd className="num min-w-0 whitespace-pre-wrap break-words text-text">
                {typeof v === 'object' ? JSON.stringify(v, null, 1) : String(v)}
              </dd>
            </div>
          ))
        : null}
    </dl>
  );
}
