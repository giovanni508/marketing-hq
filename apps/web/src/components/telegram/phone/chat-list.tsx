'use client';

import { Button, Field, Input } from '@hq/ui';
import { Plus, Robot, UsersThree } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { WorkOrb } from '@/components/work-orb';
import type { Id, TelegramSimChat } from '@/data/types';
import { chatKey, clockTime, lastMessage, previewOf } from '../format';

export function ChatList({
  chats,
  clientNames,
  current,
  onOpen,
  onCreate,
}: {
  chats: TelegramSimChat[];
  clientNames: Map<Id, string>;
  /** La chat aperta accanto (con due colonne). */
  current?: string | null;
  onOpen: (key: string) => void;
  onCreate: (input: { title: string; forum: boolean }) => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [forum, setForum] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const name = useRef<HTMLInputElement>(null);
  // aperto il modulo si scrive subito il nome
  useEffect(() => {
    if (adding) name.current?.focus();
  }, [adding]);

  /** Il motivo sta sotto al campo del nome: ci torna anche il fuoco. */
  function refuse(reason: string) {
    setErr(reason);
    name.current?.focus();
  }
  function cancel() {
    setAdding(false);
    setErr(null);
    opener.current?.focus();
  }

  async function create() {
    if (!title.trim()) {
      refuse('Dai un nome al gruppo.');
      return;
    }
    // due gruppi con lo stesso nome nell'elenco non si distinguono: meglio dirlo prima. Solo nella demo (telefono
    // simulato): il bot vero non cambia, Telegram stesso ammette gruppi con lo stesso nome
    const same = (t: string) => t.trim().toLocaleLowerCase('it') === title.trim().toLocaleLowerCase('it');
    if (chats.some((c) => c.type !== 'private' && same(c.title))) {
      refuse('Esiste già un gruppo con questo nome: scegline un altro, così li distingui.');
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await onCreate({ title: title.trim(), forum });
      setTitle('');
      setForum(false);
      setAdding(false);
    } catch (e) {
      refuse(e instanceof Error ? e.message : 'Non sono riuscito a creare il gruppo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <p className="min-w-0 text-xs text-text-dim">Chat</p>
        <Button ref={opener} size="sm" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
          <Plus size={14} aria-hidden /> Nuovo gruppo
        </Button>
      </div>
      {adding ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          className="flex flex-col gap-2.5 border-b border-line bg-surface-2 p-3"
        >
          <Field label="Nome del gruppo" error={err} hint="Un gruppo finto, con il bot già dentro.">
            {({ id, describedBy, invalid }) => (
              <Input
                ref={name}
                id={id}
                value={title}
                maxLength={64}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Palestra Demo - lavoro"
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
          <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs text-text-dim max-md:min-h-11">
            <input type="checkbox" checked={forum} onChange={(e) => setForum(e.target.checked)} />
            Supergruppo con i Topic (crea anche un argomento)
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={busy}>
              {busy ? <WorkOrb /> : null}
              Crea il gruppo
            </Button>
            <Button size="sm" variant="ghost" onClick={cancel}>
              Annulla
            </Button>
          </div>
        </form>
      ) : null}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {chats.map((c) => {
          const last = lastMessage(c);
          const k = chatKey(c);
          const client = c.linkedClientId ? clientNames.get(c.linkedClientId) : null;
          return (
            <li key={k} className="border-b border-line">
              <button
                type="button"
                data-chat={k}
                onClick={() => onOpen(k)}
                aria-current={current === k || undefined}
                className="flex min-h-[68px] w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-surface-3/40 aria-[current=true]:bg-surface-3/80"
              >
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-text-dim">
                  {c.type === 'private' ? (
                    <Robot size={22} aria-hidden />
                  ) : (
                    <UsersThree size={22} aria-hidden />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{c.title}</span>
                    {last ? (
                      <span className="num shrink-0 text-[11px] text-text-faint">
                        {clockTime(last.sentAt)}
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-xs text-text-dim">{previewOf(last)}</span>
                  {c.type !== 'private' ? (
                    <span
                      className={`mt-0.5 block truncate text-[11px] ${client ? 'text-ok' : 'text-text-faint'}`}
                    >
                      {client ? `Cliente: ${client}` : 'Non collegato a un cliente'}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
        {chats.some((c) => c.type !== 'private') ? (
          <li className="px-3 py-2.5 text-[11px] text-text-faint">
            I gruppi sono del team: ci sei anche tu.
          </li>
        ) : null}
      </ul>
    </div>
  );
}
