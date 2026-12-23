'use client';

import {
  type Draft,
  EDITORIAL_PLAN_ACTION,
  editorialItems,
  isSocialPostPayload,
  mediaPlanOf,
  readMediaPlan,
  socialChannelNames,
  socialDateText,
} from '@hq/core/browser';
import { Balloon, Button, cn } from '@hq/ui';
import type { DraftView } from '@/data/types';
import { callsOf } from '@/lib/calls';
import { alignEdit, editProblem } from '@/lib/payload-edit';
import { PlanPreview } from '../social/plan-preview';
import { SocialPostPreview } from '../social/post-preview';
import { manualSteps, waitsForMe } from './logic';
import { MediaList } from './media-list';
import { Part, PayloadView } from './payload';
import { Variants } from './variants';

// ------------------------------------------------------------ testo modificabile
/** Una bozza che è un testo solo (una risposta, un messaggio): si legge e si corregge come tale. */
export const hasOneText = (p: unknown): p is { testo: string } =>
  p != null && typeof p === 'object' && 'testo' in p && typeof (p as { testo: unknown }).testo === 'string';
export const editableOf = (p: unknown): string => (hasOneText(p) ? p.testo : JSON.stringify(p, null, 2));
/**
 * Il contenuto da salvare dopo una modifica: `base` è la bozza com'è adesso, `text` ciò che sta scritto nell'editor. Ciò
 * che parte (chiamata, passi nel browser) segue i testi cambiati; se non può, `why` dice perché non si salva.
 */
export function editedPayload(
  base: unknown,
  text: string,
): { ok: true; payload: unknown } | { ok: false; why: string; unreadable?: true } {
  let next: unknown;
  try {
    next = hasOneText(base) ? { ...base, testo: text } : JSON.parse(text);
  } catch {
    const why = 'I dati completi non sono leggibili: manca una virgola o una virgoletta.';
    return { ok: false, why, unreadable: true };
  }
  const r = alignEdit(base, next);
  const why = editProblem(r);
  return why ? { ok: false, why } : { ok: true, payload: r.payload };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Ciò che parte con l'ok, in forma leggibile; la richiesta com'è scritta si apre sotto. */
export function McpCall({ draft }: { draft: Draft }) {
  const p = draft.payload as Record<string, unknown> | null;
  const mcp = p?.mcp;
  if (!mcp || typeof mcp !== 'object') return null;
  const { service, calls } = callsOf(mcp);
  const rows: [string, string][] = [];
  if (service) rows.push(['Con', `${service}, dal tuo computer`]);
  const only = calls.length === 1 ? calls[0] : undefined;
  if (str(only?.content.type)) rows.push(['Cosa', String(only?.content.type)]);
  const contact = (mcp as { params?: { body?: { contactId?: unknown } } }).params?.body?.contactId;
  const to = str(contact) ? (str(p?.nome_contatto) ?? str(contact)) : null;
  if (to) rows.push(['A chi', to]);
  // dopo l'ok il punto in cui è lo dice il riquadro sotto
  if (draft.status === 'pending') rows.push(['Quando', 'Dopo il tuo ok, una volta sola']);
  if (draft.status === 'rejected') rows.push(['Quando', 'Non parte: bozza rifiutata']);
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
      {calls.map((c, i) => {
        // un messaggio è già tutto qui sopra: il canale tra le righe, il testo nel fumetto
        const said = Object.entries(c.content).flatMap(([k, v]) =>
          k === 'type' || v === p?.testo ? [k] : [],
        );
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: le chiamate non hanno un codice e l'ordine è fisso
          <div key={i} className="mt-3">
            <p className="mb-1.5 text-sm font-semibold">
              {calls.length > 1 ? <span className="num mr-2 text-text-faint">{i + 1}</span> : null}
              {c.what}
            </p>
            <PayloadView payload={c.content} skip={said} open={false} />
          </div>
        );
      })}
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

/** Perché HQ non genera da solo questi file, e cosa fare al suo posto. */
function spendByHand(d: Draft): string {
  const issue = readMediaPlan(d.actionId, d.payload)?.issues[0];
  const how =
    'Genera i file con il servizio e il modello scritti nella bozza, poi caricali nella cartella Drive del cliente.';
  return issue
    ? `HQ non può generarla da solo (${issue}). ${how}`
    : `HQ non usa ancora questo servizio da solo. ${how}`;
}

/** Azione manuale (`mcpOperations: []`): istruzioni dal payload e, a bozza approvata, "Segna come fatto". */
export function ManualSteps({
  v,
  onDone,
  busy,
  error,
}: {
  v: DraftView;
  onDone: () => void;
  busy: boolean;
  error: string | null;
}) {
  const p = v.draft.payload as Record<string, unknown> | null;
  const steps = manualSteps(v.draft);
  const risks = Array.isArray(p?.rischi) ? ((p?.rischi ?? []) as unknown[]).map(String) : [];
  const decided = v.draft.status === 'approved' || v.draft.status === 'edited';
  const mine = waitsForMe(v);
  return (
    <section
      aria-label="Da eseguire a mano"
      className={cn(
        'mt-5 rounded-card border p-4',
        mine ? 'border-signal/60 bg-signal/5' : 'border-line bg-surface-3/25',
      )}
    >
      <h3 className="text-sm font-semibold">
        {v.draft.status === 'executed'
          ? 'Fatta a mano'
          : mine
            ? 'Adesso tocca a te: va fatta a mano'
            : 'Da fare a mano, dopo l’ok'}
      </h3>
      {steps.length ? (
        <p className="mt-0.5 text-[13px] text-text-dim">Nessuno strumento può farlo da solo. Si fa così:</p>
      ) : null}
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
        <p className="mt-1 text-sm text-text-dim">
          {v.draft.level === 'spend' ? spendByHand(v.draft) : 'L’agente non ha scritto i passi.'}
        </p>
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
      {error ? (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** Mostrati altrove nella scheda: la richiesta che parte, i passi nel browser, le istruzioni a mano. */
const ELSEWHERE = ['mcp', 'browser', 'istruzioni_operatore', 'rischi'];
/** Già dentro l'elenco delle generazioni. */
const IN_POST = ['formato', 'canali', 'scheduledAt', 'caption', 'media', 'account'];
const IN_MEDIA = ['generazioni', 'idVarianti', 'formati', 'immagini', 'servizio', 'modello', 'fonte_prezzi'];

/** Le uscite di un piano dei social, se si leggono tutte: una che non torna resta nei dati completi. */
function planItems(d: Pick<Draft, 'actionId' | 'payload'>) {
  if (d.actionId !== EDITORIAL_PLAN_ACTION) return null;
  const plan = editorialItems(d.payload);
  return plan.items.length > 0 && plan.issues.length === 0 ? plan.items : null;
}

/** Piano e post dei social: l'anteprima dice già tutto ciò che dice il loro documento. */
export const isReadable = (d: Pick<Draft, 'actionId' | 'payload'>): boolean =>
  isSocialPostPayload(d.payload) || planItems(d) !== null;

/** Il contenuto della bozza, nella forma in cui verrà visto. `below`: sopra ci sono già i file consegnati. */
export function Preview({ draft, color, below = false }: { draft: Draft; color: string; below?: boolean }) {
  const p = draft.payload as Record<string, unknown> | null;
  if (isSocialPostPayload(p))
    return (
      <div className="flex flex-col gap-5">
        <SocialPostPreview
          kind={`${p.formato.charAt(0).toUpperCase()}${p.formato.slice(1)} su ${socialChannelNames(p.canali)}`}
          when={socialDateText(p.scheduledAt)}
          caption={p.caption ?? ''}
          files={p.media}
          accounts={p.account?.map((a) => a.nome) ?? []}
        />
        <PayloadView payload={p} skip={[...ELSEWHERE, ...IN_POST]} open={false} />
      </div>
    );
  const plan = planItems(draft);
  if (plan)
    return (
      <div className="flex flex-col gap-5">
        <PlanPreview items={plan} />
        <PayloadView payload={p} skip={[...ELSEWHERE, 'uscite', 'mese']} open={false} />
      </div>
    );
  const media = mediaPlanOf(draft.actionId, draft.payload);
  if (media && media.items.length > 0)
    return (
      <div className="flex flex-col gap-5">
        <MediaList items={media.items} done={draft.status === 'executed'} />
        <PayloadView payload={p} skip={[...ELSEWHERE, ...IN_MEDIA]} open={false} />
      </div>
    );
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
