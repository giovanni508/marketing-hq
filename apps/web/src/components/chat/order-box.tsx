'use client';

import { AgentAvatar, Button, cn } from '@hq/ui';
import { ArrowRight, PaperPlaneTilt, X } from '@phosphor-icons/react';
import Link from 'next/link';
import { DictationStatus, MicButton } from '@/components/cave/dictation';
import { WorkOrb } from '@/components/work-orb';
import { ZenoOfferButton } from '@/components/zeno-offer';
import { agentOf } from '@/lib/chat';
import type { Order } from './use-order';

/** Casella dell'ordine a Zeno: scritto o dettato. Invio lo manda, Maiusc+Invio va a capo. */
export function OrderBox({ order, className }: { order: Order; className?: string }) {
  const o = order;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void o.send();
        }}
      >
        <label htmlFor="ordine" className="sr-only">
          Ordina a Zeno (Nick Fury)
        </label>
        <textarea
          id="ordine"
          ref={o.box}
          rows={1}
          value={o.text}
          onChange={(e) => o.type(e.target.value)}
          onKeyDown={(e) => {
            // Invio invia, Maiusc+Invio va a capo (la casella cresce per rileggere un testo dettato)
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          disabled={!o.canOrder || o.busy}
          placeholder={
            !o.canOrder
              ? 'Il ruolo Viewer non può dare ordini'
              : o.hasClient
                ? 'Prepara il piano editoriale di gennaio'
                : 'Scegli prima un cliente in alto'
          }
          className="field-sizing-content max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-ctl border border-line bg-cave-deep/60 px-3 py-2.5 text-sm leading-snug text-text transition-colors placeholder:text-text-faint hover:border-line-strong disabled:opacity-60"
        />
        {o.canOrder ? (
          <MicButton availability={o.availability} dictation={o.dictation} onBlockedTap={o.explainMic} />
        ) : null}
        <Button
          type="submit"
          variant="primary"
          className="h-11 w-11 px-0"
          disabled={!o.canOrder || o.busy || o.dictating || !o.text.trim()}
          aria-label="Invia l'ordine a Zeno"
        >
          {o.busy ? <WorkOrb /> : <PaperPlaneTilt size={18} weight="fill" aria-hidden />}
        </Button>
      </form>
      {o.canOrder ? (
        <DictationStatus
          ui={o.dictation.ui}
          availability={o.availability}
          showReason={o.showReason}
          note={o.note}
          ready={o.dictReady}
          onCancel={o.dictation.cancel}
        />
      ) : null}
    </div>
  );
}

const ZENO = agentOf('nick-fury');

/** Cosa risponde Zeno all'ordine: è partito, manca qualcosa, oppure va acceso per il cliente. */
export function OrderAnswer({ order, className }: { order: Order; className?: string }) {
  const { reply, busy } = order;
  if (!busy && !reply) return null;
  return (
    <div className={cn('flex items-start gap-2.5', className)} role="status">
      {ZENO ? <AgentAvatar name={ZENO.name} color={ZENO.color} size={30} live={busy} /> : null}
      <div
        className={cn('balloon min-w-0 flex-1 px-3 py-2 text-[13px] leading-snug', busy && 'balloon-think')}
        style={ZENO ? { borderColor: `color-mix(in oklab, ${ZENO.color} 45%, transparent)` } : undefined}
      >
        {busy || !reply ? (
          'Zeno sta pensando…'
        ) : (
          <>
            <button
              type="button"
              data-compact
              onClick={order.dismissReply}
              aria-label="Chiudi la risposta di Zeno"
              className="float-right -mr-1 -mt-0.5 ml-2 grid h-7 w-7 place-items-center rounded-chip text-text-faint transition-colors hover:text-text"
            >
              <X size={14} aria-hidden />
            </button>
            {reply.text}
            {reply.liveId ? (
              <Link
                href={`/live/${reply.liveId}`}
                className="mt-1.5 flex items-center gap-1 font-semibold text-live hover:underline"
              >
                Guarda il lavoro
                <ArrowRight size={13} weight="bold" aria-hidden />
              </Link>
            ) : null}
            {reply.kept && !reply.offer ? (
              <span className="mt-1.5 block text-xs text-text-dim">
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
                busy={order.offerBusy}
                error={order.offerError}
                onConfirm={() => void order.enableZeno()}
              />
            ) : null}
            {reply.kept && reply.offer ? (
              <span className="mt-1.5 block text-xs text-text-dim">
                Il tuo ordine resta nella casella finché Zeno (Nick Fury) non lo prende.
              </span>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
