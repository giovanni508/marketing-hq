'use client';

import {
  AGENT_CATALOG,
  CHAT_PERSON_TEXT_MAX,
  type MentionDirectory,
  mentionDirectoryOf,
  parseMentions,
} from '@hq/core/browser';
import { AgentAvatar, cn, PersonAvatar } from '@hq/ui';
import { PaperPlaneRight } from '@phosphor-icons/react';
import { type KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { inkOf } from '@/lib/ink';

export interface Mentionable {
  kind: 'agent' | 'person';
  /** Testo da inserire dopo la `@`. */
  token: string;
  name: string;
  detail: string;
  color: string;
  /** Per l'avatar di un agente. */
  agentName?: string;
}

/** Agenti attivi per primi (li si può lanciare), poi gli altri; infine le persone del workspace. */
export function mentionables(people: { displayName: string }[]): Mentionable[] {
  const agents = [...AGENT_CATALOG]
    .sort((a, b) => Number(b.phase1 === 'active') - Number(a.phase1 === 'active'))
    .map<Mentionable>((a) => ({
      kind: 'agent',
      token: a.hero.name,
      name: a.hero.name,
      detail: `${a.name}, ${a.role.toLowerCase()}`,
      color: a.color,
      agentName: a.name,
    }));
  const firsts = people.map((p) => fold(p.displayName.split(/\s+/)[0] ?? ''));
  const persons = people.map<Mentionable>((p) => {
    const first = p.displayName.split(/\s+/)[0] ?? p.displayName;
    const unique = firsts.filter((f) => f === fold(first)).length === 1;
    return {
      kind: 'person',
      // il token tiene gli apostrofi interni (@D'Angelo): il server li accetta nel nome e li ignora nel confronto
      token: tokenOf(unique ? first : p.displayName),
      name: p.displayName,
      detail: 'Persona del team',
      color: 'var(--color-info)',
    };
  });
  return [...persons, ...agents];
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/['\u2019]/g, '')
    .toLowerCase();

/** Testo da inserire dopo la `@`: senza spazi; gli apostrofi restano dentro il nome, non in testa né in fondo. */
const tokenOf = (name: string) => name.replace(/\s+/g, '').replace(/^['\u2019]+|['\u2019]+$/g, '');

/** La parola `@xxx` che finisce sul cursore, se c'è. */
export function activeMention(value: string, caret: number): { from: number; query: string } | null {
  const upto = value.slice(0, caret);
  const m = /(?:^|[\s(])@([\p{L}\p{N}_.'\u2019-]*)$/u.exec(upto);
  if (!m) return null;
  const query = m[1] ?? '';
  return { from: caret - query.length - 1, query };
}

/**
 * Le `@parola` che non corrispondono a nessuna persona né agente. Le parole finite si risolvono con lo stesso codice
 * del server (nome intero, email prima della @, slug, nome dell'agente, taglio all'apostrofo); quella che si sta ancora
 * scrivendo (sul cursore) conta solo se nessuno inizia così.
 */
const MENTION_TOKEN = /(?<![\p{L}\p{N}_.@])@([\p{L}\p{N}](?:[\p{L}\p{N}_.'\u2019-]*[\p{L}\p{N}])?)/gu;
export function unknownMentions(
  value: string,
  caret: number,
  all: readonly Mentionable[],
  dir: MentionDirectory,
): string[] {
  const out: string[] = [];
  for (const m of value.matchAll(MENTION_TOKEN)) {
    const word = m[1] ?? '';
    const end = (m.index ?? 0) + m[0].length;
    const known =
      parseMentions(m[0], dir).length > 0 ||
      (end === caret && all.some((o) => fold(o.token).startsWith(fold(word))));
    if (!known && !out.includes(word)) out.push(word);
  }
  return out;
}

/** Testi lasciati a metà, per canale: cambiando canale o schermata non si perde ciò che si stava scrivendo. */
const unsent = new Map<string, string>();

/**
 * Casella di scrittura con suggerimenti `@`: frecce per scegliere, Invio o Tab per inserire, Esc per chiudere.
 * Invio invia, Maiusc+Invio va a capo.
 */
export function Composer({
  channelLabel,
  people,
  disabled,
  sending,
  dense,
  seed,
  onSend,
}: {
  channelLabel: string;
  people: { displayName: string; userId?: string; email?: string | null }[];
  disabled?: boolean;
  sending?: boolean;
  /** Chat fissa: niente riga di istruzioni sotto la casella (resta per gli screen reader). */
  dense?: boolean;
  /** «Scrivi a Kai» da un'altra parte della pagina: mette la menzione nella casella e ci porta il cursore. */
  seed?: { token: string; n: number } | null;
  onSend: (text: string) => Promise<boolean>;
}) {
  const id = useId();
  const [value, setText] = useState(() => unsent.get(channelLabel) ?? '');
  const setValue = useCallback(
    (v: string) => {
      setText(v);
      if (v) unsent.set(channelLabel, v);
      else unsent.delete(channelLabel);
    },
    [channelLabel],
  );
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const all = useMemo(() => mentionables(people), [people]);
  const cur = dismissed ? null : activeMention(value, caret);
  const options = useMemo(() => {
    if (!cur) return [];
    const q = fold(cur.query);
    // prima chi inizia con quello che scrivi (@Ni → Nilo), poi chi lo contiene (Giovanni)
    const starts = (o: Mentionable) => !q || fold(o.token).startsWith(q);
    return all
      .filter((o) => starts(o) || fold(o.agentName ?? o.name).includes(q))
      .sort((a, b) => Number(starts(b)) - Number(starts(a)))
      .slice(0, 6);
  }, [all, cur]);
  const open = options.length > 0;
  const dir = useMemo(
    () => mentionDirectoryOf(people.map((p) => ({ userId: p.userId ?? p.displayName, ...p }))),
    [people],
  );
  const unknown = useMemo(() => unknownMentions(value, caret, all, dir), [value, caret, all, dir]);
  const idx = Math.min(active, Math.max(0, options.length - 1));

  const seeded = useRef(0);
  useEffect(() => {
    if (!seed || seeded.current === seed.n) return;
    seeded.current = seed.n;
    const cur = ref.current?.value ?? '';
    const next = `${cur.trimEnd()}${cur.trim() ? ' ' : ''}@${seed.token} `;
    setValue(next);
    setCaret(next.length);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(next.length, next.length);
    });
  }, [seed, setValue]);

  const pick = (o: Mentionable) => {
    if (!cur) return;
    const next = `${value.slice(0, cur.from)}@${o.token} ${value.slice(caret)}`;
    const pos = cur.from + o.token.length + 2;
    setValue(next);
    setCaret(pos);
    setActive(0);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };

  const submit = async () => {
    const text = value.trim();
    if (!text || disabled || sending) return;
    if (await onSend(text)) {
      setValue('');
      setCaret(0);
      // inviato col pulsante (che ora si disattiva): il focus torna alla casella, non si perde sulla pagina
      ref.current?.focus();
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((idx + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const o = options[idx];
        if (o) {
          e.preventDefault();
          pick(o);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissed(true);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const left = CHAT_PERSON_TEXT_MAX - value.length;
  return (
    <form
      className="relative flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {open ? (
        <div
          id={`${id}-list`}
          role="listbox"
          aria-label="Chi vuoi menzionare"
          className="panel absolute inset-x-0 bottom-full z-20 mb-2 flex max-h-64 flex-col overflow-y-auto p-1"
        >
          {options.map((o, i) => (
            <button
              key={`${o.kind}-${o.token}`}
              type="button"
              role="option"
              id={`${id}-o${i}`}
              aria-selected={i === idx}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              className={cn(
                'flex min-h-11 w-full items-center gap-2.5 rounded-ctl px-2 py-1.5 text-left hover:bg-surface-2',
                i === idx && 'bg-surface-3',
              )}
            >
              {o.kind === 'agent' ? (
                <AgentAvatar name={o.agentName ?? o.name} color={o.color} size={30} />
              ) : (
                <PersonAvatar name={o.name} size={30} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold" style={{ color: inkOf(o.color) }}>
                  @{o.token}
                </span>
                <span className="block truncate text-xs text-text-dim">{o.detail}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <label htmlFor={`${id}-t`} className="sr-only">
          Scrivi nel canale {channelLabel}
        </label>
        <textarea
          id={`${id}-t`}
          ref={ref}
          rows={1}
          value={value}
          maxLength={CHAT_PERSON_TEXT_MAX}
          disabled={disabled}
          placeholder={
            dense
              ? 'Scrivi alla squadra, @ per chiamare un agente'
              : `Scrivi in ${channelLabel}, @ per menzionare`
          }
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={open ? `${id}-o${idx}` : undefined}
          aria-autocomplete="list"
          aria-describedby={`${id}-hint ${id}-unknown`}
          onChange={(e) => {
            setValue(e.target.value);
            setCaret(e.target.selectionStart);
            setDismissed(false);
            setActive(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKey}
          className="block max-h-40 min-h-11 w-full resize-none rounded-ctl border border-line bg-cave-deep/60 px-3 py-2.5 text-sm leading-snug text-text transition-colors [field-sizing:content] placeholder:text-text-faint hover:border-line-strong"
        />
        <p
          id={`${id}-hint`}
          className={cn(
            'mt-1 flex justify-between gap-2 text-[11px] text-text-faint max-md:sr-only',
            dense && 'sr-only',
          )}
        >
          <span>
            Invio invia, Maiusc+Invio va a capo. Una menzione di un agente propone un lavoro: non parte da
            sola.
          </span>
          {left < 200 ? <span className="num shrink-0">{left}</span> : null}
        </p>
        <p id={`${id}-unknown`} role="status" className="text-xs text-warn [&:empty]:hidden">
          {unknown.length > 0
            ? `Nessuno si chiama ${unknown.map((u) => `@${u}`).join(', ')} nel workspace: il messaggio parte senza menzionarlo.`
            : null}
        </p>
      </div>
      <button
        type="submit"
        disabled={disabled || sending || value.trim() === ''}
        aria-label="Invia il messaggio"
        className={cn(
          'grid h-11 w-11 shrink-0 place-items-center rounded-ctl bg-signal text-signal-ink transition-[scale,background-color,opacity] duration-200 ease-out-quart hover:bg-signal-hi active:scale-[0.97] disabled:opacity-45',
          !dense && 'mb-6 max-md:mb-0',
        )}
      >
        <PaperPlaneRight size={20} weight="fill" aria-hidden />
      </button>
    </form>
  );
}
