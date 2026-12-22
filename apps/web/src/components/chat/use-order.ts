'use client';

import { useCallback, useRef, useState } from 'react';
import { useDictation, useDictationAvailability } from '@/components/cave/dictation';
import { useDataSource } from '@/data/provider';
import { liveIdOf } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { boxAfterSend, canSendOrder } from '@/lib/dictation';
import { enableZenoAndResend, type ZenoOffer } from '@/lib/zeno-offer';

export interface OrderReply {
  text: string;
  /** Lavoro partito: si apre da qui. */
  liveId: string | null;
  offer?: ZenoOffer | null;
  orderText?: string;
  /** Zeno spento per il cliente: il testo resta nella casella e il messaggio dice dove accenderlo. */
  zenoOff?: boolean;
  /** L'ordine non è partito: il testo è ancora nella casella. */
  kept?: boolean;
}

/**
 * L'ordine a Zeno (Nick Fury): testo, dettatura, invio, risposta e l'offerta di accenderlo per il cliente. È la stessa
 * logica nella chat fissa e nella Caverna sul telefono; una sola delle due è sullo schermo.
 */
export function useOrder() {
  const ds = useDataSource();
  const { workspaceId, clientId, role } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<OrderReply | null>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  const canOrder = role !== 'viewer';

  // microfono: il testo trascritto va SOLO nella casella (si rilegge e si corregge); l'invio resta alla persona
  const box = useRef<HTMLTextAreaElement>(null);
  const availability = useDictationAvailability(canOrder ? workspaceId : null);
  const [note, setNote] = useState<string | null>(null);
  const [dictReady, setDictReady] = useState(false);
  const [showReason, setShowReason] = useState(false);
  const dictation = useDictation(
    workspaceId,
    canOrder && !!availability && availability.state !== 'off',
    availability?.state === 'simulated',
    (t) => {
      setText((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t));
      setNote(null);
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
      setNote(availability?.reason ?? null);
      setDictReady(false);
    },
  );
  const dictating =
    dictation.ui.phase === 'starting' ||
    dictation.ui.phase === 'recording' ||
    dictation.ui.phase === 'transcribing';

  const type = useCallback((t: string) => {
    setText(t);
    setDictReady(false);
    setNote(null);
  }, []);

  async function send() {
    const t = text.trim();
    // Invio con il microfono acceso o in trascrizione non invia il testo parziale
    if (!workspaceId || !canSendOrder(t, dictation.ui)) return;
    setBusy(true);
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
        text: e instanceof Error ? e.message : 'Non sono riuscito a passare l’ordine.',
        liveId: null,
      });
    } finally {
      setBusy(false);
    }
  }

  // "Accendi Zeno per <cliente>" (dopo la conferma nel pulsante): accende e rimanda lo stesso ordine
  async function enableZeno() {
    const offer = reply?.offer;
    const orderText = reply?.orderText;
    if (!workspaceId || !offer || !orderText) return;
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

  return {
    box,
    text,
    type,
    busy,
    canOrder,
    hasClient: clientId !== null,
    send,
    reply,
    dismissReply: () => setReply(null),
    enableZeno,
    offerBusy,
    offerError,
    availability,
    dictation,
    dictating,
    dictReady,
    note,
    showReason,
    explainMic: () => setShowReason(true),
  };
}
export type Order = ReturnType<typeof useOrder>;
