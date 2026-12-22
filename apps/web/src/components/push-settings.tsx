'use client';

import { PUSH_KIND_LABEL, type PushKind, type PushPreferences } from '@hq/core/browser';
import { Badge, Button, Panel, PanelHeader, Select, StatusLight, Toggle } from '@hq/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { reasonOf, saveSwitch } from '@/lib/interruttori';
import {
  disablePush,
  enablePush,
  PUSH_PREVIEW_MESSAGE,
  type PushStatus,
  PushUnavailableError,
  pushStatus,
  pushSupport,
  readPushEnv,
  sendPushTest,
  setPushPreferences,
} from '@/lib/push';

const KINDS: PushKind[] = ['draft', 'alert', 'order', 'mention'];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * "Notifiche sul telefono" (pagina Team): ognuno attiva (solo con il clic su "Attiva le notifiche") e spegne le sue,
 * sceglie quali ricevere e il silenzio notturno. Gli avvisi dicono solo il tipo e il cliente, mai il contenuto.
 */
export function PushSettings() {
  const toast = useToast();
  const [support, setSupport] = useState<ReturnType<typeof pushSupport> | null>(null);
  const [st, setSt] = useState<PushStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  /** La lettura dello stato non è riuscita (rete): senza dirlo resterebbe un pannello vuoto. */
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setSupport(pushSupport(readPushEnv()));
    try {
      setSt(await pushStatus());
      setUnavailable(false);
      setFailed(false);
    } catch (e) {
      if (e instanceof PushUnavailableError) setUnavailable(true);
      else setFailed(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(fn: () => Promise<PushStatus | undefined>, ok?: string) {
    setBusy(true);
    setErr(null);
    try {
      const next = await fn();
      if (next) setSt(next);
      setSupport(pushSupport(readPushEnv()));
      if (ok) toast(ok, 'ok');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Qualcosa è andato storto con le notifiche.');
      setSupport(pushSupport(readPushEnv()));
    } finally {
      setBusy(false);
    }
  }

  const sendTest = () =>
    run(async () => {
      const r = await sendPushTest();
      if (r.sent === 0) throw new Error('La notifica di prova non è partita: riprova tra un momento.');
      return r;
    }, 'Notifica di prova inviata.');

  const p = st?.preferences;
  const active = st?.thisDevice === true;
  // Gli interruttori si spostano subito e salvano senza bloccare (e sbiadire) il resto (decisione 442). Se ne partono
  // due di fila vale la risposta dell'ultimo (contiene anche il primo); se fallisce si rilegge lo stato vero.
  const prefSeq = useRef(0);
  const savePref = (patch: Partial<PushPreferences>): Promise<boolean> => {
    const n = ++prefSeq.current;
    setErr(null);
    return saveSwitch({
      save: async () => {
        const next = await setPushPreferences(patch);
        if (n === prefSeq.current) setSt(next);
      },
      onError: (e) => {
        setErr(`Non ho salvato la scelta. ${reasonOf(e)}`);
        void refresh();
      },
    });
  };
  /** L'ora scelta si vede subito, come gli interruttori. */
  const saveHour = (patch: Partial<PushPreferences>) => {
    setSt((s) => (s ? { ...s, preferences: { ...s.preferences, ...patch } } : s));
    void savePref(patch);
  };

  return (
    <Panel>
      <PanelHeader
        title="Notifiche sul telefono"
        aside={
          st || unavailable ? (
            <span className="flex items-center gap-1.5">
              <StatusLight light={active ? 'green' : 'grey'} size={9} />
              {active ? 'Attive su questo dispositivo' : 'Non attive qui'}
            </span>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-4 p-4">
        <p className="max-w-[62ch] text-sm text-text-dim">
          Ricevi un avviso anche con l&rsquo;app chiusa. L&rsquo;avviso dice solo il tipo e il cliente (per
          esempio «Bozza da decidere · Palestra Demo Pilota»), mai il contenuto: il testo lo leggi
          nell&rsquo;app.
        </p>

        {unavailable ? (
          <Note>
            Le notifiche funzionano solo con il server collegato e con la sessione aperta, non con i dati di
            prova.
          </Note>
        ) : failed && !st ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm">
              Non riesco a sapere se le notifiche sono attive.
            </p>
            <Button size="sm" className="max-md:h-11" onClick={() => void refresh()}>
              Riprova
            </Button>
          </div>
        ) : st && !st.enabled ? (
          <Note>
            Le notifiche non sono ancora attive su questo server: chi lo gestisce deve aggiungere le chiavi
            VAPID (vedi la guida).
          </Note>
        ) : support?.state === 'preview' ? (
          <Note id="push-preview">{PUSH_PREVIEW_MESSAGE}</Note>
        ) : support?.state === 'ios-install' ? (
          <Note>
            <strong>Su iPhone e iPad</strong> le notifiche funzionano solo con l&rsquo;app aggiunta alla
            schermata Home (iOS 16.4 o successivo). In Safari tocca <em>Condividi</em>, poi{' '}
            <em>Aggiungi alla schermata Home</em>; apri HQ Lab dall&rsquo;icona e torna qui per attivarle.
          </Note>
        ) : support?.state === 'unsupported' ? (
          <Note>
            Questo browser non supporta le notifiche push. Prova con Chrome, Edge, Firefox o Safari
            aggiornati.
          </Note>
        ) : support?.state === 'denied' ? (
          <Note>
            Hai bloccato le notifiche per questo sito. Riattivale dalle impostazioni del browser o del
            telefono, poi torna qui.
          </Note>
        ) : null}

        {st?.enabled && (support?.state === 'ready' || support?.state === 'preview') ? (
          <div className="flex flex-wrap items-center gap-2">
            {active ? (
              <>
                <Button size="sm" onClick={sendTest} disabled={busy}>
                  Invia una prova
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => run(disablePush, 'Notifiche spente su questo dispositivo.')}
                  disabled={busy}
                >
                  Spegni su questo dispositivo
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                onClick={() => run(enablePush, 'Notifiche attivate.')}
                disabled={busy || support?.state === 'preview'}
                aria-describedby={support?.state === 'preview' ? 'push-preview' : undefined}
              >
                {busy ? <WorkOrb /> : null}
                Attiva le notifiche
              </Button>
            )}
            {st.devices > 0 ? (
              <Badge>
                {st.devices} {st.devices === 1 ? 'dispositivo' : 'dispositivi'}
              </Badge>
            ) : null}
          </div>
        ) : null}

        {err ? (
          <p
            role="alert"
            className="rounded-ctl border border-bad/40 bg-bad-surface px-3 py-2 text-sm text-bad-text"
          >
            {err}
          </p>
        ) : null}

        {p && st?.enabled ? (
          <fieldset className="flex flex-col gap-1 border-0 p-0" disabled={busy}>
            <legend className="mb-1 text-sm font-semibold">Voglio ricevere</legend>
            {KINDS.map((k) => (
              <div key={k} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                <span>{PUSH_KIND_LABEL[k]}</span>
                <Toggle
                  label={PUSH_KIND_LABEL[k]}
                  checked={p[k]}
                  onCheckedChange={(v) => savePref({ [k]: v })}
                />
              </div>
            ))}
            <div className="mt-1 flex flex-col gap-2 border-t border-line pt-3">
              <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
                <span>Silenzio notturno (ora di Roma): niente avvisi in quelle ore</span>
                <Toggle
                  label="Silenzio notturno"
                  checked={p.quietEnabled}
                  onCheckedChange={(v) => savePref({ quietEnabled: v })}
                />
              </div>
              {p.quietEnabled ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  dalle
                  <Select
                    aria-label="Inizio del silenzio"
                    className="w-28"
                    value={p.quietFrom}
                    onChange={(e) => saveHour({ quietFrom: Number(e.target.value) })}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {hh(h)}
                      </option>
                    ))}
                  </Select>
                  alle
                  <Select
                    aria-label="Fine del silenzio"
                    className="w-28"
                    value={p.quietTo}
                    onChange={(e) => saveHour({ quietTo: Number(e.target.value) })}
                  >
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {hh(h)}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}
              <p className="text-xs text-text-dim">
                Gli avvisi arrivati durante il silenzio non si recuperano: li trovi comunque nell&rsquo;app.
                Per non riempire il telefono, più avvisi dello stesso tipo e cliente si raggruppano: una
                notifica ogni 5 minuti.
              </p>
            </div>
          </fieldset>
        ) : null}
      </div>
    </Panel>
  );
}

function Note({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <p
      id={id}
      role="status"
      className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm text-text-dim"
    >
      {children}
    </p>
  );
}
