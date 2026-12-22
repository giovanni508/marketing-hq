'use client';

import { cn, Textarea } from '@hq/ui';
import { diffWords } from 'diff';
import { useMemo, useState } from 'react';
import { type DraftField, draftFields, fieldGroups, textAt, withField } from '@/lib/payload-view';
import { Part } from './payload';
import { hasOneText } from './preview';

const parse = (s: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
};

/**
 * Correggere una bozza prima dell'ok. Se è un testo solo si scrive lì; altrimenti ogni testo ha il suo campo, con il
 * suo nome. I dati completi restano in fondo, per chi li vuole toccare tutti.
 */
export function DraftEditor({
  original,
  text,
  onText,
  files,
}: {
  /** Il contenuto scritto dall'agente. */
  original: unknown;
  /** Il testo, o il contenuto completo in JSON: è ciò che si salva. */
  text: string;
  onText: (next: string) => void;
  /** I nomi dei file consegnati: non cambiano da qui. */
  files: readonly string[];
}) {
  const single = hasOneText(original);
  return (
    <div className="flex flex-col gap-3">
      {files.length ? (
        <p className="rounded-ctl border border-line bg-cave-deep/60 px-3.5 py-2.5 text-[13px] text-text-dim">
          Qui cambi i dati della consegna.{' '}
          {files.length === 1 ? `Il file «${files[0]}» resta com’è` : 'I file restano come sono'}: per
          cambiarli scegli «Rifiuta» e scrivi cosa vuoi diverso.
        </p>
      ) : null}
      {single ? (
        <>
          <label htmlFor="editor" className="text-sm font-semibold text-text-dim">
            Modifica il testo
          </label>
          <Textarea
            id="editor"
            value={text}
            onChange={(e) => onText(e.target.value)}
            className="min-h-44 text-[15px]"
          />
          <Changes list={[{ label: null, before: original.testo, after: text }]} />
        </>
      ) : (
        <Fields original={original} text={text} onText={onText} />
      )}
    </div>
  );
}

function Fields({
  original,
  text,
  onText,
}: {
  original: unknown;
  text: string;
  onText: (next: string) => void;
}) {
  const now = useMemo(() => parse(text), [text]);
  // i campi sono quelli della bozza di partenza: svuotarne uno non lo fa sparire mentre si scrive
  const groups = useMemo(() => fieldGroups(draftFields(original)), [original]);
  const [raw, setRaw] = useState(false);
  const value = now.ok ? now.value : null;
  const changed = now.ok
    ? groups.flatMap((g) =>
        g.fields.flatMap((f) => {
          const after = textAt(value, f.path) ?? '';
          return after === f.value
            ? []
            : [{ label: [g.title, f.label].filter(Boolean).join(', '), before: f.value, after }];
        }),
      )
    : [];
  const json = (
    <Textarea
      id={groups.length ? undefined : 'editor'}
      aria-label="Dati completi in JSON"
      aria-invalid={!now.ok}
      value={text}
      spellCheck={false}
      onChange={(e) => onText(e.target.value)}
      className="min-h-64 font-mono text-[12.5px] max-md:text-base"
    />
  );
  if (groups.length === 0)
    return (
      <>
        <p className="text-sm text-text-dim">
          Questa bozza non ha testi da correggere: solo numeri e dati, qui sotto.
        </p>
        {json}
      </>
    );
  return (
    <>
      {now.ok ? (
        <div className="flex flex-col">
          {groups.map((g, i) =>
            g.title ? (
              <Part key={g.title} label={g.title} open={i < 2}>
                <FieldList fields={g.fields} value={value} onText={onText} first={i === 0} />
              </Part>
            ) : (
              <div key="testa" className="pb-4">
                <FieldList fields={g.fields} value={value} onText={onText} first={i === 0} />
              </div>
            ),
          )}
        </div>
      ) : (
        <p role="alert" className="text-sm text-bad">
          I dati completi non sono più leggibili: manca una virgola o una virgoletta. Correggili qui sotto e i
          campi tornano.
        </p>
      )}
      <Changes list={changed} />
      <details open={raw || !now.ok} onToggle={(e) => setRaw(e.currentTarget.open)} className="text-sm">
        <summary className="min-h-9 cursor-pointer select-none py-1.5 text-[13px] text-text-dim max-md:min-h-11">
          Dati completi, per chi conosce il formato JSON
        </summary>
        <div className="mt-1.5">{json}</div>
      </details>
    </>
  );
}

function FieldList({
  fields,
  value,
  onText,
  first,
}: {
  fields: readonly DraftField[];
  value: unknown;
  onText: (next: string) => void;
  first: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      {fields.map((f, i) => {
        const id = first && i === 0 ? 'editor' : `campo-${f.path.join('-')}`;
        const now = textAt(value, f.path) ?? '';
        return (
          <div key={id}>
            <label htmlFor={id} className="mb-1 block text-[13px] text-text-dim">
              {f.label}
              {now !== f.value ? <span className="text-signal"> (modificato)</span> : null}
            </label>
            <Textarea
              id={id}
              value={now}
              rows={1}
              onChange={(e) => onText(JSON.stringify(withField(value, f.path, e.target.value), null, 2))}
              className={cn(
                'max-h-80 text-[14.5px] [field-sizing:content]',
                f.long ? 'min-h-24' : 'min-h-11 resize-none',
              )}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Che cosa è cambiato rispetto a ciò che ha scritto l'agente. */
function Changes({ list }: { list: ReadonlyArray<{ label: string | null; before: string; after: string }> }) {
  const real = list.filter((c) => c.before !== c.after);
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-text-dim">Differenze rispetto all&rsquo;originale</p>
      <div
        className="flex max-h-52 flex-col gap-2.5 overflow-auto rounded-ctl border border-line bg-cave-deep/60 p-3 text-sm leading-relaxed"
        aria-live="polite"
      >
        {real.length === 0 ? <p className="text-text-faint">Nessuna modifica ancora.</p> : null}
        {real.map((c) => (
          <p key={c.label ?? 'testo'} className="whitespace-pre-wrap break-words">
            {c.label ? <span className="block text-xs text-text-faint">{c.label}</span> : null}
            <Diff before={c.before} after={c.after} />
          </p>
        ))}
      </div>
    </div>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWords(before, after), [before, after]);
  return parts.map((p, i) => (
    <span
      // biome-ignore lint/suspicious/noArrayIndexKey: i frammenti del diff non hanno un id e l'ordine è stabile
      key={`${i}-${p.value.slice(0, 6)}`}
      className={
        p.added
          ? 'rounded-[6px] bg-ok-surface text-ok-text'
          : p.removed
            ? 'rounded-[6px] bg-bad-surface text-bad-text line-through'
            : 'text-text-dim'
      }
    >
      {p.value}
    </span>
  ));
}
