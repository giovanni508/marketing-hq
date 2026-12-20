'use client';

import type { ActivityEvent } from '@hq/core/browser';
import { AgentAvatar, Badge, Balloon, Button, Meter, PersonAvatar, SpeedLines, StatusLight } from '@hq/ui';
import { ArrowRight, PaperPlaneTilt, Star } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useDataSource } from '@/data/provider';
import {
  type AgentAnimState,
  type AgentStation,
  type CaveSnapshot,
  liveIdOf,
  type OnlineMember,
  type WallMetrics,
} from '@/data/types';
import { useApp } from '@/lib/app-context';
import { boxAfterSend, canSendOrder } from '@/lib/dictation';
import { eur, num, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { enableZenoAndResend, type ZenoOffer } from '@/lib/zeno-offer';
import { WorkOrb } from '../work-orb';
import { ZenoOfferButton } from '../zeno-offer';
import { DictationStatus, MicButton, useDictation, useDictationAvailability } from './dictation';

export const STATE_LABEL: Record<AgentAnimState, string> = {
  idle: 'In pausa',
  working: 'Al lavoro',
  talking: 'Sta parlando',
  waiting: 'Attende te',
  celebrate: 'Consegna fatta',
  error: 'Errore',
};

// ------------------------------------------------------------ parete schermi
export function WallTiles({ wall }: { wall: WallMetrics }) {
  const c = wall.connectors;
  const tiles = [
    {
      label: 'Spesa ads oggi',
      value: eur(wall.adsSpendTodayEur),
      sub: `${wall.adsSpendDeltaPct >= 0 ? '+' : ''}${wall.adsSpendDeltaPct}% su ieri`,
      color: '#f15555',
    },
    {
      label: 'Lead nuovi',
      value: num(wall.newLeads),
      sub: `${wall.leadsDelta >= 0 ? '+' : ''}${wall.leadsDelta} su ieri`,
      color: '#5fd38d',
    },
    {
      label: 'Recensioni',
      value: `${wall.reviews.newCount} nuove`,
      sub: wall.reviews.newCount
        ? `media ${num(wall.reviews.average, 1)} · ${wall.reviews.negative} da seguire`
        : 'nessuna nuova',
      color: '#5577f1',
    },
    { label: 'Costi AI oggi', value: eur(wall.aiCostTodayEur), sub: 'equivalente API', color: '#c855f1' },
  ];
  return (
    <section
      aria-label="Parete schermi"
      // telefono: striscia compatta che scorre di lato (i numeri restano a portata, senza occupare lo schermo)
      className="grid grid-cols-2 gap-2.5 min-[820px]:grid-cols-5 max-md:-mx-4 sm:max-md:-mx-6 max-md:flex max-md:snap-x max-md:snap-proximity max-md:gap-2 max-md:overflow-x-auto max-md:overscroll-x-contain max-md:px-4 sm:max-md:px-6 max-md:pb-1 max-md:[scrollbar-width:none]"
      data-allow-scroll-x
    >
      {tiles.map((t) => (
        <div
          key={t.label}
          className="relative overflow-hidden rounded-ink border-2 border-ink bg-cave-deep px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--color-line)] max-md:w-[8.75rem] max-md:shrink-0 max-md:snap-start max-md:px-3 max-md:py-2"
          style={{ ['--c' as string]: t.color }}
        >
          <span aria-hidden className="absolute inset-x-0 top-0 h-[3px]" style={{ background: t.color }} />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.07]"
            style={{ backgroundImage: 'repeating-linear-gradient(0deg, #fff 0 1px, transparent 1px 3px)' }}
          />
          <p className="text-[11px] font-medium text-text-dim">{t.label}</p>
          <p className="num mt-0.5 text-xl font-semibold leading-tight text-text max-md:text-lg">{t.value}</p>
          <p className="truncate text-[11px] text-text-faint">{t.sub}</p>
        </div>
      ))}
      <div className="relative col-span-2 overflow-hidden rounded-ink border-2 border-ink bg-cave-deep px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--color-line)] min-[820px]:col-span-1 max-md:w-[10.5rem] max-md:shrink-0 max-md:snap-start max-md:px-3 max-md:py-2">
        <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-ok" />
        <p className="text-[11px] font-medium text-text-dim">Salute connettori</p>
        <ul className="mt-1.5 flex items-center gap-3">
          {(['green', 'yellow', 'red', 'grey'] as const).map((l) => (
            <li key={l} className="flex items-center gap-1.5 text-sm">
              <StatusLight light={l} size={10} />
              <span className="num font-semibold">{c[l]}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-[11px] text-text-faint">
          {c.red + c.yellow > 0 ? `${c.red + c.yellow} da controllare` : 'tutto in ordine'}
        </p>
      </div>
    </section>
  );
}

// ------------------------------------------------------------ consolle del capo
export function Console({ snap }: { snap: CaveSnapshot }) {
  const ds = useDataSource();
  const { workspaceId, clientId, role } = useApp();
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'busy'>('idle');
  const [reply, setReply] = useState<{
    text: string;
    liveId: string | null;
    offer?: ZenoOffer | null;
    orderText?: string;
    /** Zeno spento per il cliente: il testo resta nella casella e il messaggio dice dove accenderlo. */
    zenoOff?: boolean;
    kept?: boolean;
  } | null>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  const canOrder = role !== 'viewer';
  const n = snap.approvalsForMe;
  // microfono: il testo trascritto va SOLO nella casella (si rilegge e si corregge); l'invio resta alla persona
  const box = useRef<HTMLTextAreaElement>(null);
  const availability = useDictationAvailability(canOrder ? workspaceId : null);
  const [dictNote, setDictNote] = useState<string | null>(null);
  const [dictReady, setDictReady] = useState(false);
  const [showReason, setShowReason] = useState(false);
  const dictation = useDictation(
    workspaceId,
    canOrder && !!availability && availability.state !== 'off',
    availability?.state === 'simulated',
    (t) => {
      setText((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t));
      setDictNote(null);
      setDictReady(true);
      setReply(null);
      requestAnimationFrame(() => {
        const el = box.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    },
    // simulazione: nessun testo nella casella (diventerebbe un ordine con Invio), solo la nota
    () => {
      setDictNote(availability?.reason ?? null);
      setDictReady(false);
    },
  );
  const dictating =
    dictation.ui.phase === 'starting' ||
    dictation.ui.phase === 'recording' ||
    dictation.ui.phase === 'transcribing';

  async function send() {
    const t = text.trim();
    // Invio con il microfono acceso o in trascrizione non invia il testo parziale
    if (!workspaceId || !canSendOrder(t, dictation.ui)) return;
    setState('busy');
    setReply(null);
    try {
      const r = await ds.orderToFury(workspaceId, { text: t, clientId });
      setReply({
        text: r.reply,
        liveId: r.launch ? liveIdOf(r.launch) : null,
        offer: r.offer ?? null,
        orderText: t,
        zenoOff: !!r.zenoOffFor,
        kept: !r.launch,
      });
      setOfferError(null);
      // la casella si svuota solo se l'ordine è partito davvero; se nel frattempo è arrivato testo dettato non lo si
      // cancella: resta solo ciò che è stato aggiunto. Se non è partito, il testo resta e si può correggere o rimandare
      if (r.launch) setText((cur) => boxAfterSend(cur, t));
    } catch (e) {
      setReply({
        text: e instanceof Error ? e.message : 'Non sono riuscito a passare l\u2019ordine.',
        liveId: null,
      });
    } finally {
      setState('idle');
    }
  }

  // "Accendi Zeno per <cliente>" (dopo la conferma nel pulsante): accende e rimanda lo stesso ordine
  async function enableZeno(offer: ZenoOffer, orderText: string) {
    if (!workspaceId) return;
    setOfferBusy(true);
    setOfferError(null);
    try {
      const r = await enableZenoAndResend(ds, workspaceId, offer, orderText);
      setReply({
        text: r.reply,
        liveId: r.launch ? liveIdOf(r.launch) : null,
        offer: r.offer ?? null,
        orderText,
        zenoOff: !!r.zenoOffFor,
        kept: !r.launch,
      });
      if (r.launch) setText((cur) => (cur.trim() === orderText ? '' : cur));
    } catch (e) {
      setOfferError(e instanceof Error ? e.message : 'Non sono riuscito ad accendere Zeno.');
    } finally {
      setOfferBusy(false);
    }
  }

  // Layout a contenitore (`@container`): la consolle si adatta alla larghezza della scena, non dello schermo.
  // Tra ~1000 e ~1200 px la scena e' stretta: li' la consolle e' una barra bassa (un rigo di obiettivo + il campo
  // dell'ordine) invece di un riquadro alto che copriva meta' Caverna.
  return (
    <div className="@container w-full">
      <section
        aria-label="Consolle del Capo"
        className="glass relative overflow-hidden rounded-ink border-2 border-ink p-2.5 shadow-ink @xl:p-3"
      >
        <SpeedLines color="#f1b855" x="10%" y="50%" />
        <div className="relative grid gap-2 @2xl:grid-cols-[auto_minmax(0,1fr)] @2xl:items-center @2xl:gap-3">
          <Link
            href="/approvazioni"
            className="group flex items-center gap-2.5 rounded-ink border-2 border-ink bg-surface-2 py-1.5 pl-1.5 pr-3 transition-colors hover:bg-surface-3"
            aria-label={`Approvazioni in attesa per te: ${n}. Apri`}
          >
            <span
              className="relative grid h-10 min-w-10 place-items-center rounded-ink border-2 border-ink bg-signal px-1.5 font-display text-2xl text-signal-ink"
              style={{ ['--pulse' as string]: '#f1b855' }}
            >
              {n > 0 ? (
                <span aria-hidden className="absolute inset-0 animate-pulse-ring rounded-ink" />
              ) : null}
              <span className="num relative">{n}</span>
            </span>
            <span className="text-sm font-semibold leading-tight">
              Approvazioni per te
              <span className="block text-xs font-normal text-text-dim">
                {snap.approvalsTotal} in attesa nel workspace
              </span>
            </span>
            <ArrowRight
              size={16}
              className="ml-auto transition-transform group-hover:translate-x-1 @2xl:hidden"
              aria-hidden
            />
          </Link>

          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="flex min-w-0 items-baseline gap-2 text-sm">
              <span className="shrink-0 rounded-ink bg-signal px-1.5 py-0.5 text-[11px] font-bold text-signal-ink">
                Obiettivo del giorno
              </span>
              <span className="min-w-0 text-text max-md:line-clamp-2 @2xl:truncate" title={snap.dailyGoal}>
                {snap.dailyGoal}
              </span>
            </p>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <label htmlFor="ordine" className="sr-only">
                Ordina a Zeno (Nick Fury)
              </label>
              <textarea
                id="ordine"
                ref={box}
                rows={1}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setDictReady(false);
                  setDictNote(null);
                }}
                onKeyDown={(e) => {
                  // Invio invia, Maiusc+Invio va a capo (la casella cresce per rileggere un testo dettato)
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                disabled={!canOrder || state === 'busy'}
                placeholder={
                  !canOrder
                    ? 'Il ruolo Viewer non può dare ordini'
                    : clientId
                      ? 'Ordina a Zeno: es. "prepara il piano per gennaio"'
                      : 'Scegli un cliente in alto per ordinare a Zeno'
                }
                className="field-sizing-content max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-ink border-2 border-ink bg-cave-deep px-3 py-2 text-sm text-text shadow-[inset_0_0_0_1px_var(--color-line)] placeholder:text-text-faint disabled:opacity-60"
              />
              {canOrder ? (
                <MicButton
                  availability={availability}
                  dictation={dictation}
                  onBlockedTap={() => setShowReason(true)}
                />
              ) : null}
              <Button
                type="submit"
                variant="primary"
                disabled={!canOrder || state === 'busy' || dictating || !text.trim()}
                aria-label="Invia l'ordine a Zeno"
              >
                {state === 'busy' ? <WorkOrb /> : <PaperPlaneTilt size={18} weight="fill" aria-hidden />}
                <span className="hidden @md:inline">{state === 'busy' ? 'Ordine in corso' : 'Ordina'}</span>
              </Button>
            </form>
            {canOrder ? (
              <DictationStatus
                ui={dictation.ui}
                availability={availability}
                showReason={showReason}
                note={dictNote}
                ready={dictReady}
                onCancel={dictation.cancel}
              />
            ) : null}
            {state === 'busy' ? (
              <Balloon think tail={false} className="self-start text-xs">
                Zeno sta pensando…
              </Balloon>
            ) : reply ? (
              <Balloon className="mb-1 self-start text-xs" accent="#a8b3c2">
                {reply.text}{' '}
                {reply.liveId ? (
                  <Link href={`/live/${reply.liveId}`} className="font-semibold underline underline-offset-2">
                    Guarda in Live
                  </Link>
                ) : null}
                {reply.kept && !reply.offer ? (
                  <span className="mt-1 block text-paper-dim">
                    {reply.zenoOff ? (
                      <>
                        Il tuo ordine è ancora nella casella. Se non puoi accenderlo tu, chiedi al Capo o a un
                        Manager del cliente.{' '}
                        <Link href="/clienti" className="font-semibold underline underline-offset-2">
                          Apri i clienti
                        </Link>
                      </>
                    ) : (
                      'Il tuo ordine è ancora nella casella: puoi correggerlo e rimandarlo.'
                    )}
                  </span>
                ) : null}
                {reply.offer && reply.orderText ? (
                  <ZenoOfferButton
                    key={reply.offer.clientId}
                    offer={reply.offer}
                    busy={offerBusy}
                    error={offerError}
                    onConfirm={() => void enableZeno(reply.offer as ZenoOffer, reply.orderText as string)}
                  />
                ) : null}
                {reply.kept && reply.offer ? (
                  <span className="mt-1 block text-paper-dim">
                    Il tuo ordine resta nella casella finché Zeno (Nick Fury) non lo prende.
                  </span>
                ) : null}
              </Balloon>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------ scheda postazione
/** `onClose` assente = la scheda sta in un foglio che ha già il suo "Chiudi" (telefono). */
export function StationCard({ s, off, onClose }: { s: AgentStation; off: boolean; onClose?: () => void }) {
  const now = useNow();
  const e = s.entry;
  return (
    <aside
      aria-label={`Postazione di ${e.name}`}
      className="glass animate-rise w-full max-w-sm rounded-ink border-2 border-ink p-3.5 shadow-ink"
      style={{ boxShadow: `4px 4px 0 var(--color-ink), 0 0 0 1px ${e.color}55` }}
    >
      <div className="flex items-start gap-3">
        <AgentAvatar name={e.name} color={e.color} size={48} dim={!s.available || off} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg leading-tight" style={{ color: e.color }}>
            {e.name}
          </p>
          <p className="text-xs text-text-dim">
            {e.role} · {e.station.label}
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="rounded-ink border border-line px-2 py-1 text-xs text-text-dim hover:text-text"
          >
            Vista d&rsquo;insieme
          </button>
        ) : null}
      </div>
      {s.message ? (
        <Balloon className="mt-3 text-xs @max-2xl:hidden" accent={e.color}>
          {s.message}
        </Balloon>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {!s.available ? (
          <Badge>In arrivo</Badge>
        ) : off ? (
          <Badge color="#8496ad">Spento per questo cliente</Badge>
        ) : (
          <Badge color={e.color}>{STATE_LABEL[s.state]}</Badge>
        )}
        {s.pendingApprovals > 0 ? <Badge color="#f1b855">{s.pendingApprovals} da approvare</Badge> : null}
      </div>
      {s.state === 'working' && s.progress != null ? (
        <div className="mt-2.5 flex items-center gap-2">
          <WorkOrb color={e.color} />
          <Meter value={s.progress} max={1} color={e.color} label={`Avanzamento di ${e.name}`} />
          <span className="num text-xs text-text-dim">{Math.round(s.progress * 100)}%</span>
        </div>
      ) : null}
      {s.lastDelivery ? (
        <p className="mt-2.5 text-xs text-text-dim @max-2xl:hidden">
          Ultima consegna: <span className="text-text">{s.lastDelivery.title}</span>,{' '}
          {relTime(s.lastDelivery.at, now)}
        </p>
      ) : null}
      <div className="mt-3.5 flex gap-2">
        <Link
          href={`/agenti/${e.slug}`}
          className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-ink border-2 border-ink px-3 text-sm font-semibold max-md:h-11 text-cave shadow-ink-sm hover:brightness-110"
          style={{ background: e.color }}
        >
          Apri la postazione <ArrowRight size={15} aria-hidden />
        </Link>
      </div>
    </aside>
  );
}

// ------------------------------------------------------------ team e feed
export function TeamOnline({ team }: { team: OnlineMember[] }) {
  const online = team.filter((t) => t.online);
  return (
    <section aria-label="Team online" className="ink-panel p-3.5">
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Team online</h2>
        <span className="num text-xs text-text-dim">
          {online.length}/{team.length}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {team.map((t) => (
          <li key={t.member.id} className="flex items-center gap-2.5">
            <PersonAvatar
              name={t.member.displayName}
              color={t.member.avatarColor}
              size={30}
              online={t.online}
            />
            <div className="min-w-0 flex-1 leading-tight">
              <p className={`truncate text-sm ${t.online ? 'text-text' : 'text-text-faint'}`}>
                {t.member.displayName}
              </p>
              <p className="truncate text-[11px] text-text-faint">
                {!t.online
                  ? 'Offline'
                  : t.editingDraftTitle
                    ? `sta modificando «${t.editingDraftTitle}»`
                    : t.clientName
                      ? `sta guardando ${t.clientName}`
                      : t.view
                        ? `in ${t.view}`
                        : 'online'}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const FEED_ICON: Record<string, string> = {
  run: '▶',
  draft: '✓',
  client_agent: '⏻',
  drive: '▤',
  lesson: '✦',
  member: '+',
  settings: '⚙',
};

export function Feed({ feed, bare }: { feed: ActivityEvent[]; bare?: boolean }) {
  const now = useNow();
  return (
    <section
      aria-label="Feed attività"
      className={bare ? 'flex min-h-0 flex-col' : 'ink-panel flex min-h-0 flex-col p-3.5'}
    >
      <h2 className={bare ? 'sr-only' : 'mb-2.5 text-sm font-semibold'}>Attività</h2>
      {feed.length === 0 ? (
        <p className="py-4 text-sm text-text-dim">
          Ancora nessuna attività. Lancia un agente o dai un ordine a Zeno (Nick Fury).
        </p>
      ) : (
        <ol className="flex min-h-0 flex-col gap-2.5 overflow-y-auto pr-1">
          {feed.map((a) => (
            <li key={a.id} className="flex gap-2.5 text-sm leading-snug">
              <span
                aria-hidden
                className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-[3px] border border-line bg-surface-2 text-[10px] text-text-dim"
              >
                {FEED_ICON[a.type.split('.')[0] ?? ''] ?? '•'}
              </span>
              <p className="min-w-0">
                <span className="text-text">{a.summary}</span>
                <span className="block text-[11px] text-text-faint">{relTime(a.createdAt, now)}</span>
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function RatingStars({ value }: { value: number }) {
  return (
    <span className="inline-flex" role="img" aria-label={`${value} stelle su 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={12} weight={i <= Math.round(value) ? 'fill' : 'regular'} aria-hidden />
      ))}
    </span>
  );
}
