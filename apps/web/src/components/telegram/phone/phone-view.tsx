'use client';

import { cn, EmptyState, PageTitle, Panel, PanelHeader, Select, StatusLight } from '@hq/ui';
import { CaretLeft, Robot, UsersThree } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import {
  DataError,
  type Id,
  type TelegramGroupView,
  type TelegramLinkView,
  type TelegramPhoneSnapshot,
  type TelegramSimChat,
  type TelegramSimInput,
} from '@/data/types';
import { useApp } from '@/lib/app-context';
import { useMediaQuery, useReducedMotion, useRoomFor } from '@/lib/hooks';
import { chatKey, demoSteps } from '../format';
import { Bubble } from './bubble';
import { ChatList } from './chat-list';
import { Composer } from './composer';
import { DemoPath } from './demo-path';

type Loaded =
  | { blocked: true }
  | {
      blocked: false;
      phone: TelegramPhoneSnapshot;
      groups: TelegramGroupView[];
      link: TelegramLinkView;
      people: { userId: Id; name: string }[];
    };

export function PhoneView() {
  const { workspaceId, session } = useApp();
  // «Scrivi come»: l'account Telegram finto di un altro membro (vuoto = la persona collegata all'app)
  const [asUser, setAsUser] = useState<Id | ''>('');
  const q = useQuery<Loaded>(
    workspaceId,
    ['telegram'],
    async (d) => {
      const ws = workspaceId as string;
      try {
        const as = asUser || undefined;
        const [phone, groups, link, team] = await Promise.all([
          d.getTelegramPhone(ws, as),
          d.listTelegramGroups(ws),
          d.getMyTelegramLink(ws),
          d.getTeam(ws),
        ]);
        const people = team.members.map((m) => ({ userId: m.member.userId, name: m.member.displayName }));
        return { blocked: false, phone, groups, link, people };
      } catch (e) {
        if (e instanceof DataError && e.code === 'blocked') return { blocked: true };
        throw e;
      }
    },
    [workspaceId, asUser],
  );
  // la chat aperta dall'elenco; con due colonne, finché non si sceglie, è aperta la prima
  const [openKey, setOpenKey] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const wide = useRoomFor(box, 640) === true;
  const pocket = useMediaQuery('(max-width: 767.98px)');
  const low = useMediaQuery('(max-height: 539.98px)');
  const ready = !q.error && q.data != null && !q.data.blocked && !q.data.phone.realBot;
  // al computer riempie la lastra: l'elenco a sinistra e la conversazione, che scorrono ognuno per conto suo
  const fill = ready && !pocket && !low;
  // con una colonna sola la chat aperta prende tutto lo spazio (sul telefono, quello tra le due barre): il campo per
  // scrivere resta sempre in vista
  const solo = ready && !wide && openKey !== null && (pocket || !low);
  return (
    <div
      ref={box}
      data-piena={fill ? '' : undefined}
      className={cn(
        fill && 'flex h-full min-h-0 flex-col',
        solo && pocket && 'chat-fit -mx-4 -mb-6 -mt-3 flex min-h-0 flex-col sm:-mx-6',
      )}
    >
      {solo ? (
        <h1 className="sr-only">Telefono</h1>
      ) : (
        <PageTitle
          title="Telefono"
          subtitle="Prova il bot senza Telegram vero, anche come un’altra persona del team."
        />
      )}
      <Boundary
        q={q}
        errorTitle="Non riesco ad aprire il telefono"
        skeleton={<SkeletonRows n={2} h="h-72" />}
      >
        {(d) =>
          d.blocked ? (
            <EmptyState
              title="Il telefono c’è solo in modalità simulata"
              description="Con il bot vero si scrive da Telegram. Qui, in simulazione, si prova tutto senza un telefono vero e senza token."
            />
          ) : d.phone.realBot ? (
            <RealBotPanel bot={d.phone.realBot} transcriberOnline={d.phone.transcriberOnline} />
          ) : (
            <Phone
              wide={wide}
              solo={solo}
              pocket={pocket}
              fill={fill}
              openKey={openKey}
              onOpenKey={setOpenKey}
              onChanged={q.refresh}
              phone={d.phone}
              groups={d.groups}
              link={d.link}
              people={d.people}
              asUser={asUser}
              meId={session?.userId ?? null}
              onAsUser={setAsUser}
            />
          )
        }
      </Boundary>
    </div>
  );
}

/** Con il bot vero il telefono simulato non c'è: si scrive da Telegram. Qui solo lo stato della connessione. */
function RealBotPanel({
  bot,
  transcriberOnline,
}: {
  bot: NonNullable<TelegramPhoneSnapshot['realBot']>;
  transcriberOnline: boolean;
}) {
  if (bot.state !== 'active')
    return (
      <EmptyState
        title={
          bot.state === 'connecting' ? 'Sto collegando il bot Telegram…' : 'Il bot Telegram vero non è attivo'
        }
        description={
          bot.problem ??
          'Un momento: chiedo a Telegram chi è il bot. Se non cambia, guarda i messaggi nel terminale dell’anteprima.'
        }
      />
    );
  return (
    <Panel>
      <PanelHeader title="Bot vero attivo" />
      <div className="space-y-2 p-4 text-sm">
        <p>
          Usa Telegram sul telefono: scrivi a{' '}
          <a
            className="font-semibold underline"
            href={`https://t.me/${bot.botUsername}`}
            target="_blank"
            rel="noreferrer"
          >
            @{bot.botUsername}
          </a>
          . Il collegamento delle persone e dei gruppi si fa da Team e dalla scheda cliente.
        </p>
        <p className="text-text-dim">
          Vocali: {transcriberOnline ? 'attivi (whisper.cpp sul computer)' : 'spenti: scrivi con /ordine'}.
        </p>
      </div>
    </Panel>
  );
}

function Phone({
  wide,
  solo,
  pocket,
  fill,
  openKey,
  onOpenKey,
  onChanged,
  phone,
  groups,
  link,
  people,
  asUser,
  meId,
  onAsUser,
}: {
  /** Due colonne: l'elenco resta accanto alla conversazione. */
  wide: boolean;
  /** Una colonna con una chat aperta: titolo e comandi lasciano il posto alla conversazione. */
  solo: boolean;
  /** Schermo da telefono. */
  pocket: boolean;
  /** La pagina è alta quanto la lastra. */
  fill: boolean;
  openKey: string | null;
  onOpenKey: (key: string | null) => void;
  /** Rilegge collegamenti e gruppi: un comando al bot può averli cambiati (decisione 442). */
  onChanged: () => Promise<boolean>;
  phone: TelegramPhoneSnapshot;
  groups: TelegramGroupView[];
  link: TelegramLinkView;
  people: { userId: Id; name: string }[];
  asUser: Id | '';
  meId: Id | null;
  onAsUser: (u: Id | '') => void;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const reduced = useReducedMotion();
  const { workspaceId, session } = useApp();
  // l'ultima fotografia arrivata vince: o quella dell'azione appena fatta, o quella del tempo reale
  const [snap, setSnap] = useState(phone);
  useEffect(() => setSnap(phone), [phone]);
  const [replyId, setReplyId] = useState<number | null>(null);
  const [pressing, setPressing] = useState(false);
  const [tgToast, setTgToast] = useState<string | null>(null);
  const as = asUser || undefined;
  // il nome del chi scrive nelle chat cambia con «Scrivi come»: si riparte dall'elenco chat
  // biome-ignore lint/correctness/useExhaustiveDependencies: si azzera solo al cambio di persona
  useEffect(() => {
    onOpenKey(null);
    setReplyId(null);
  }, [asUser]);
  useEffect(() => {
    if (!tgToast) return;
    const t = setTimeout(() => setTgToast(null), 3500);
    return () => clearTimeout(t);
  }, [tgToast]);
  const scroller = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // dove portare il fuoco quando cambia la chat aperta: l'elenco, o la chat, dopo il cambio non ci sono più
  const next = useRef<{ to: 'chat' | 'campo' } | { to: 'elenco'; key: string } | null>(null);

  const clientNames = useMemo(
    () => new Map<Id, string>(groups.map((g) => [g.clientId, g.clientName])),
    [groups],
  );
  // con due colonne c'è sempre una conversazione aperta
  const chat: TelegramSimChat | null =
    snap.chats.find((c) => chatKey(c) === openKey) ?? (wide ? (snap.chats[0] ?? null) : null);
  const chatOpen = chat ? chatKey(chat) : null;
  // la chat aperta non c'è più (dati rifatti da capo): si torna all'elenco
  const gone = openKey !== null && !snap.chats.some((c) => chatKey(c) === openKey);
  useEffect(() => {
    if (gone) onOpenKey(null);
  }, [gone, onOpenKey]);
  const personaLinked =
    asUser && asUser !== meId
      ? (snap.chats[0]?.messages.some((m) => m.from.kind === 'bot' && /^Fatto, /.test(m.text ?? '')) ?? false)
      : link.linked;
  const steps = demoSteps(snap, personaLinked);
  const lastId = chat?.messages.at(-1)?.messageId ?? 0;
  const count = chat?.messages.length ?? 0;
  const lastEdit = chat?.messages.at(-1)?.editedAt ?? null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: scorre in fondo quando arriva un messaggio nuovo o si modifica l'ultimo
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  }, [chatOpen, count, lastId, lastEdit, reduced]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: solo quando cambia la chat aperta
  useEffect(() => {
    const go = next.current;
    next.current = null;
    if (!go) return;
    if (go.to === 'elenco')
      section.current
        ?.querySelector<HTMLElement>(`[data-chat="${CSS.escape(go.key)}"]`)
        ?.focus({ preventScroll: true });
    else if (go.to === 'campo')
      section.current?.querySelector<HTMLElement>('#tg-text')?.focus({ preventScroll: true });
    else heading.current?.focus({ preventScroll: true });
  }, [chatOpen]);

  async function run(fn: (ws: string) => Promise<TelegramPhoneSnapshot | undefined>) {
    if (!workspaceId) return;
    try {
      const r = await fn(workspaceId);
      if (r) {
        setSnap(r);
        if ('toast' in r && r.toast) setTgToast(r.toast);
      }
      void onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Qualcosa non ha funzionato.', 'error');
      throw e;
    }
  }
  /** False se non è partito (il motivo è già nell'avviso): il messaggio scritto resta nel campo. */
  const send = (input: TelegramSimInput) =>
    run((ws) => ds.simulateTelegramSend(ws, input, as)).then(
      () => true,
      () => false,
    );

  async function press(messageId: number, callbackData: string) {
    if (!chat) return;
    setPressing(true);
    try {
      await run((ws) => ds.simulateTelegramPress(ws, { chatId: chat.chatId, messageId, callbackData }, as));
      // (il toast arriva con lo snapshot, vedi sotto)
    } catch {
      /* già mostrato nell'avviso */
    } finally {
      setPressing(false);
    }
  }
  async function createGroup(input: { title: string; forum: boolean }) {
    if (!workspaceId) return;
    const c = await ds.simulateTelegramNewGroup(workspaceId, input);
    const after = await ds.getTelegramPhone(workspaceId, as);
    // creato il gruppo tocca scriverci: con due colonne si va dritti al campo, altrimenti alla chat che si apre
    next.current = { to: wide ? 'campo' : 'chat' };
    setSnap(after);
    onOpenKey(chatKey(c));
  }

  const replyTo = chat?.messages.find((m) => m.messageId === replyId) ?? null;

  const list = (
    <ChatList
      chats={snap.chats}
      clientNames={clientNames}
      current={wide ? chatOpen : null}
      onOpen={(k) => {
        // con due colonne l'elenco resta lì, e anche il fuoco
        if (!wide) next.current = { to: 'chat' };
        onOpenKey(k);
        setReplyId(null);
      }}
      onCreate={createGroup}
    />
  );

  return (
    <div className={cn('flex flex-col gap-3', (fill || solo) && 'min-h-0 flex-1')}>
      {solo ? null : (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 md:w-56 md:flex-none">
            <label htmlFor="tg-as" className="mb-1 block text-xs font-medium text-text-dim">
              Scrivi come
            </label>
            <Select id="tg-as" value={asUser} onChange={(e) => onAsUser(e.target.value as Id | '')}>
              <option value="">Me stesso ({session?.displayName ?? 'la persona collegata'})</option>
              {people
                .filter((p) => p.userId !== meId)
                .map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </div>
          <p className="flex min-w-0 basis-full items-center gap-2 text-[13px] text-text-dim max-md:order-last md:min-h-10 md:flex-1 md:basis-56">
            <StatusLight light={personaLinked ? 'green' : 'grey'} size={10} />
            {personaLinked
              ? `Collegato all’app${!asUser && link.telegramUsername ? ` come @${link.telegramUsername}` : ''}: gli ordini partono a nome di ${snap.me.firstName}.`
              : 'Non ancora collegato: il bot non ti riconosce finché non scrivi /start con il codice.'}
          </p>
          <DemoPath steps={steps} />
        </div>
      )}
      {snap.transcriberOnline || solo ? null : (
        <p className="text-[13px] text-warn">
          Il trascrittore è spento: i vocali vengono rifiutati, usa /ordine.
        </p>
      )}

      <section
        ref={section}
        aria-label="Telefono simulato"
        className={cn(
          'relative flex overflow-hidden border-line',
          solo && pocket ? 'border-b bg-cave-deep' : 'rounded-card border bg-cave-deep/70',
          fill || solo ? 'min-h-0 flex-1' : chat && 'h-[30rem]',
        )}
      >
        {wide ? <div className="flex w-64 shrink-0 flex-col border-r border-line">{list}</div> : null}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {chat ? (
            <header className="flex min-h-14 items-center gap-2 border-b border-line bg-surface-2/70 px-2.5">
              {wide ? null : (
                <button
                  type="button"
                  aria-label="Torna alle chat"
                  onClick={() => {
                    if (chatOpen) next.current = { to: 'elenco', key: chatOpen };
                    onOpenKey(null);
                    setReplyId(null);
                  }}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-ctl hover:bg-surface-3"
                >
                  <CaretLeft size={20} aria-hidden />
                </button>
              )}
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-text">
                {chat.type === 'private' ? (
                  <Robot size={18} aria-hidden />
                ) : (
                  <UsersThree size={18} aria-hidden />
                )}
              </span>
              <div className="min-w-0">
                <h2 ref={heading} tabIndex={-1} className="truncate text-sm font-semibold outline-none">
                  {chat.title}
                </h2>
                <p className="truncate text-xs text-text-dim">
                  {chat.type === 'private'
                    ? `@${snap.botUsername}`
                    : chat.linkedClientId
                      ? `Gruppo del team, cliente ${clientNames.get(chat.linkedClientId) ?? 'collegato'}`
                      : 'Gruppo del team, non collegato'}
                </p>
              </div>
            </header>
          ) : null}
          {tgToast ? (
            <p
              role="status"
              className="absolute inset-x-3 top-[3.9rem] z-10 animate-rise rounded-ctl border border-line bg-surface-3 px-3 py-2 text-center text-sm font-semibold text-text shadow-soft motion-reduce:animate-none"
            >
              {tgToast}
            </p>
          ) : null}

          {chat ? (
            <>
              <div
                ref={scroller}
                className="min-h-0 flex-1 overflow-y-auto px-3 py-4 [scrollbar-width:thin]"
                aria-live="polite"
                aria-relevant="additions text"
              >
                {chat.messages.length === 0 ? (
                  <p className="mt-6 text-center text-sm text-text-dim">
                    Nessun messaggio. Scrivi qualcosa qui sotto.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-4">
                    {chat.messages.map((m) => (
                      <Bubble
                        key={m.messageId}
                        m={m}
                        quoted={
                          m.replyToMessageId != null
                            ? (chat.messages.find((x) => x.messageId === m.replyToMessageId) ?? null)
                            : null
                        }
                        busy={pressing}
                        onPress={(cb) => void press(m.messageId, cb)}
                        onReply={() => setReplyId(m.messageId)}
                      />
                    ))}
                  </ul>
                )}
              </div>
              <Composer
                key={chatOpen}
                chat={chat}
                replyTo={replyTo}
                onClearReply={() => setReplyId(null)}
                onSend={send}
                voiceOff={solo && !snap.transcriberOnline}
              />
            </>
          ) : (
            list
          )}
        </div>
      </section>
    </div>
  );
}
