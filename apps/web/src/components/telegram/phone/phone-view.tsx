'use client';

import { EmptyState, PageTitle, Panel, PanelHeader, Select } from '@hq/ui';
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
import { useReducedMotion } from '@/lib/hooks';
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
  return (
    <>
      <PageTitle
        title="Telefono Telegram"
        subtitle="Una finta app di messaggi per provare il bot senza Telegram vero: collega, ordina con un vocale, premi Vai."
        color="#86bbea"
      />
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
    </>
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
  phone,
  groups,
  link,
  people,
  asUser,
  meId,
  onAsUser,
}: {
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
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [replyId, setReplyId] = useState<number | null>(null);
  const [pressing, setPressing] = useState(false);
  const [tgToast, setTgToast] = useState<string | null>(null);
  const as = asUser || undefined;
  // il nome del chi scrive nelle chat cambia con «Scrivi come»: si riparte dall'elenco chat
  // biome-ignore lint/correctness/useExhaustiveDependencies: si azzera solo al cambio di persona
  useEffect(() => {
    setOpenKey(null);
    setReplyId(null);
  }, [asUser]);
  useEffect(() => {
    if (!tgToast) return;
    const t = setTimeout(() => setTgToast(null), 3500);
    return () => clearTimeout(t);
  }, [tgToast]);
  const scroller = useRef<HTMLDivElement>(null);

  const clientNames = useMemo(
    () => new Map<Id, string>(groups.map((g) => [g.clientId, g.clientName])),
    [groups],
  );
  const chat: TelegramSimChat | null = snap.chats.find((c) => chatKey(c) === openKey) ?? null;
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
  }, [openKey, count, lastId, lastEdit, reduced]);

  async function run(fn: (ws: string) => Promise<TelegramPhoneSnapshot | undefined>) {
    if (!workspaceId) return;
    try {
      const r = await fn(workspaceId);
      if (r) {
        setSnap(r);
        if ('toast' in r && r.toast) setTgToast(r.toast);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Qualcosa non ha funzionato.', 'error');
      throw e;
    }
  }
  const send = (input: TelegramSimInput) =>
    run((ws) => ds.simulateTelegramSend(ws, input, as)).catch(() => {});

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
    const next = await ds.getTelegramPhone(workspaceId, as);
    setSnap(next);
    setOpenKey(chatKey(c));
  }

  const replyTo = chat?.messages.find((m) => m.messageId === replyId) ?? null;

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
      <div className="lg:col-start-2 lg:row-start-1">
        <DemoPath steps={steps} />
      </div>
      <section
        aria-label="Telefono simulato"
        className="mx-auto w-full max-w-[26rem] lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mx-0"
      >
        <div className="ink-panel overflow-hidden rounded-[1.4rem]">
          <div className="relative flex h-[max(38rem,calc(100dvh-9rem))] lg:h-[max(36rem,min(46rem,calc(100dvh-17rem)))] flex-col bg-cave-deep">
            <header className="flex min-h-14 items-center gap-2 border-b-2 border-ink bg-surface-2 px-2.5">
              {chat ? (
                <>
                  <button
                    type="button"
                    aria-label="Torna alle chat"
                    onClick={() => {
                      setOpenKey(null);
                      setReplyId(null);
                    }}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-ink hover:bg-surface-3"
                  >
                    <CaretLeft size={20} aria-hidden />
                  </button>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-ink bg-surface-3 text-signal">
                    {chat.type === 'private' ? (
                      <Robot size={18} aria-hidden />
                    ) : (
                      <UsersThree size={18} aria-hidden />
                    )}
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold">{chat.title}</h2>
                    <p className="truncate text-[11px] text-text-dim">
                      {chat.type === 'private'
                        ? `@${snap.botUsername}`
                        : chat.linkedClientId
                          ? `Gruppo di ${clientNames.get(chat.linkedClientId) ?? 'un cliente'}`
                          : 'Gruppo non collegato'}
                    </p>
                  </div>
                </>
              ) : (
                <div className="px-1.5">
                  <h2 className="text-sm font-semibold">Telegram</h2>
                  <p className="text-[11px] text-text-dim">Account finto di {snap.me.firstName}</p>
                </div>
              )}
            </header>
            {tgToast ? (
              <p
                role="status"
                className="absolute inset-x-3 top-[3.9rem] z-10 animate-rise rounded-ink border-2 border-ink bg-paper px-3 py-2 text-center text-sm font-semibold text-paper-ink shadow-ink-sm"
              >
                {tgToast}
              </p>
            ) : null}

            {chat ? (
              <>
                <div
                  ref={scroller}
                  className="tone tone-dense min-h-0 flex-1 overflow-y-auto px-3 py-4"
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
                <Composer chat={chat} replyTo={replyTo} onClearReply={() => setReplyId(null)} onSend={send} />
              </>
            ) : (
              <ChatList
                chats={snap.chats}
                clientNames={clientNames}
                onOpen={setOpenKey}
                onCreate={createGroup}
              />
            )}
          </div>
        </div>
      </section>

      <aside className="lg:col-start-2 lg:row-start-2">
        <Panel flat>
          <PanelHeader title="Chi sei in questo telefono" />
          <div className="flex flex-col gap-2 p-4 text-sm">
            <div className="max-w-xs">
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
            <p>
              Account Telegram finto di <strong className="font-semibold">{snap.me.firstName}</strong>{' '}
              <span className="num text-xs text-text-faint">(id {snap.me.telegramUserId})</span>.
            </p>
            <p className="text-text-dim">
              {personaLinked
                ? `Collegato all’app${!asUser && link.telegramUsername ? ` come @${link.telegramUsername}` : ''}: gli ordini partono a tuo nome.`
                : 'Non ancora collegato all’app: il bot non ti riconosce finché non scrivi /start con il codice.'}
            </p>
            <p className="text-xs text-text-faint">
              Ogni persona del team ha il suo telefono finto: con «Scrivi come» provi il bot come un Manager,
              un Operatore o un Viewer, senza uscire.
            </p>
            <p className="text-xs text-text-faint">
              Trascrittore dei vocali:{' '}
              {snap.transcriberOnline ? 'acceso (finto)' : 'spento: i vocali vengono rifiutati, usa /ordine'}.
            </p>
          </div>
        </Panel>
      </aside>
    </div>
  );
}
