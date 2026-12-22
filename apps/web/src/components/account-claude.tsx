'use client';

import { Button, buttonClass, Input, StatusLight } from '@hq/ui';
import { ArrowSquareOut, CheckCircle, Key, UserSwitch, Warning } from '@phosphor-icons/react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { passFocus } from '@/components/pass-focus';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery, useRefreshBus } from '@/data/provider';
import type { ClaudeLoginView, ConnectionsPerson, ConnectorAuthLink } from '@/data/types';
import {
  AUTH_RECHECK_DELAY_MS,
  accountParts,
  authLinkFor,
  authorizeFallbackSteps,
  authorizeWarning,
  BROWSER_WARNING,
  CLAUDE_CONNECTORS_URL,
  claudeOfPerson,
  isLoginOpen,
  isLoginUrl,
  LOGIN_POLL_MS,
  loginCodeProblem,
  loginHeadline,
  loginSecondsLeft,
  loginVisible,
  MOBILE_LOGIN_NOTE,
  normalizeLoginCode,
} from '@/lib/account-claude';
import { useApp } from '@/lib/app-context';

/**
 * Account Claude del computer dall'app (decisioni 401-408): quale account usa Claude Code sul MIO PC, "Cambia account
 * Claude" (il computer apre l'accesso a claude.ai sul PC, senza terminale) e "Autorizza" sui connettori da autorizzare.
 * Nessun token passa di qui: si vedono solo e-mail, piano, organizzazione e indirizzi pubblici di claude.ai.
 */

// ------------------------------------------------------------------ riga dell'account

export function ClaudeAccountLine({
  person,
  compact = false,
}: {
  person: ConnectionsPerson;
  compact?: boolean;
}) {
  const c = claudeOfPerson(person);
  const label = person.connectors.find((x) => x.id === 'claude')?.accountLabel;
  const parts = c.line ? accountParts(label) : null;
  const rest = [parts?.plan, parts?.org].filter(Boolean).join(', ');
  return (
    <p
      className={`flex min-w-0 items-start gap-1.5 ${compact ? 'text-xs' : 'text-sm'}`}
      data-testid="account-claude"
    >
      <StatusLight light={c.light} size={compact ? 9 : 10} className={compact ? 'mt-[3.5px]' : 'mt-[5px]'} />
      {/* va a capo, non si taglia: l'account è ciò che si viene a controllare */}
      <span className="min-w-0 text-text-dim [overflow-wrap:anywhere]">
        Account Claude:{' '}
        {parts ? (
          <>
            <span className="font-semibold text-text">{parts.email ?? rest}</span>
            {parts.email && rest ? ` (${rest})` : ''}
          </>
        ) : (
          (c.problem ?? 'non ancora riportato dal computer')
        )}
      </span>
    </p>
  );
}

// ------------------------------------------------------------------ la sessione di cambio account

export function useClaudeLogin(onFinished: () => void) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const [view, setView] = useState<ClaudeLoginView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const lastPhase = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      setView(await ds.getClaudeAccountSwitch(workspaceId));
    } catch {
      /* una lettura persa non è un problema: riprova al giro dopo */
    }
  }, [ds, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);
  const bus = useRefreshBus();
  useEffect(() => bus?.add(load), [bus, load]);

  const open = view ? isLoginOpen(view.phase) : false;
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => {
      setTick((n) => n + 1);
      void load();
    }, LOGIN_POLL_MS);
    return () => clearInterval(t);
  }, [open, load]);

  // a fine sessione si rileggono le spie (la spia di Claude cambia account)
  useEffect(() => {
    const ph = view?.phase ?? null;
    if (lastPhase.current && lastPhase.current !== ph && ph && !isLoginOpen(ph)) onFinished();
    lastPhase.current = ph;
  }, [view?.phase, onFinished]);

  /** Vero se è andata: chi chiama sa se può svuotare il campo. */
  const act = useCallback(async (fn: () => Promise<ClaudeLoginView>, fallback: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      setView(await fn());
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    view,
    busy,
    error,
    nowMs: ds.now().getTime(),
    start: () =>
      workspaceId
        ? act(
            () => ds.startClaudeAccountSwitch(workspaceId),
            'Non sono riuscito ad avviare il cambio di account.',
          )
        : Promise.resolve(false),
    submit: (code: string) =>
      workspaceId && view
        ? act(
            () => ds.submitClaudeLoginCode(workspaceId, view.id, normalizeLoginCode(code)),
            'Non sono riuscito a mandare il codice.',
          )
        : Promise.resolve(false),
    cancel: () =>
      workspaceId && view
        ? act(() => ds.cancelClaudeAccountSwitch(workspaceId, view.id), 'Non sono riuscito ad annullare.')
        : Promise.resolve(false),
  };
}

const TONE_CLASS = {
  wait: 'border-line',
  action: 'border-signal',
  ok: 'border-ok',
  error: 'border-warn',
} as const;

/** L'avanzamento dell'accesso: cosa succede, il link di claude.ai, il campo del codice, Annulla. Senza stato proprio, tranne il campo. */
export function ClaudeLoginProgress({
  view,
  nowMs,
  busy,
  onSubmitCode,
  onCancel,
}: {
  view: ClaudeLoginView;
  nowMs: number;
  busy: boolean;
  /** `false` (o una promessa di `false`) se il codice non è partito: resta scritto nel campo. */
  onSubmitCode: (code: string) => unknown;
  onCancel: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const inside = useRef(false);
  // passando da una fase all'altra campo e pulsanti spariscono: se il fuoco era qui dentro, resta nel riquadro
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta solo il cambio di fase
  useEffect(() => {
    if (inside.current) passFocus(() => box.current);
  }, [view.phase]);
  const h = loginHeadline(view, nowMs);
  const open = isLoginOpen(view.phase);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const url = view.loginUrl && isLoginUrl(view.loginUrl) ? view.loginUrl : null;
  const waitingPerson = view.phase === 'attesa_browser' || view.phase === 'attesa_codice';
  const secs = loginSecondsLeft(view, nowMs);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ascolta solo se il fuoco è dentro il riquadro
    <div
      ref={box}
      tabIndex={-1}
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) inside.current = false;
      }}
      className={`flex flex-col gap-2.5 rounded-ctl border bg-cave-deep/60 p-3 ${TONE_CLASS[h.tone]}`}
      data-testid="cambio-account"
    >
      <p role="status" className="flex items-center gap-2 text-sm font-semibold">
        {h.tone === 'wait' ? <WorkOrb /> : null}
        {h.tone === 'ok' ? <CheckCircle size={16} weight="fill" className="text-ok" aria-hidden /> : null}
        {h.tone === 'error' ? <Warning size={16} className="text-warn" aria-hidden /> : null}
        {h.title}
      </p>
      <p className="max-w-[62ch] text-sm text-text-dim">{h.text}</p>
      {open && waitingPerson ? (
        <>
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass('secondary', 'sm', 'self-start max-md:h-11')}
            >
              Apri la pagina di accesso
              <ArrowSquareOut size={13} aria-hidden />
              <span className="sr-only">(si apre in una nuova scheda)</span>
            </a>
          ) : null}
          {url ? <p className="max-w-[62ch] text-xs text-text-dim">{MOBILE_LOGIN_NOTE}</p> : null}
          <p className="max-w-[62ch] text-xs text-text-dim">{BROWSER_WARNING}</p>
        </>
      ) : null}
      {open && view.needsCode ? (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={async (e) => {
            e.preventDefault();
            const p = loginCodeProblem(code);
            setProblem(p);
            if (p) {
              field.current?.focus();
              return;
            }
            if ((await onSubmitCode(code)) !== false) setCode('');
            passFocus(() => field.current);
          }}
        >
          <label htmlFor="codice-claude" className="text-xs font-semibold">
            Codice di claude.ai (solo se te lo mostra)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={field}
              id="codice-claude"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setProblem(null);
              }}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 basis-56 font-mono"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'codice-claude-errore' : undefined}
            />
            <Button type="submit" size="sm" variant="primary" disabled={busy || view.codePending}>
              <Key size={14} aria-hidden />
              Invia il codice
            </Button>
          </div>
          {problem ? (
            <p id="codice-claude-errore" role="alert" className="text-xs text-warn">
              {problem}
            </p>
          ) : null}
          {view.codePending ? (
            <p className="text-xs text-text-dim">Codice inviato: il computer lo sta usando…</p>
          ) : null}
        </form>
      ) : null}
      {open ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Annulla
          </Button>
          {view.phase !== 'in_coda' && secs > 0 ? (
            <span className="text-xs text-text-faint">Tempo rimasto: {Math.ceil(secs / 60)} min</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Pannello per la MIA riga: account Claude del PC, "Cambia account Claude" con conferma, avanzamento. */
export function ChangeClaudeAccount({
  me,
  reload,
  showLine = true,
  primary = false,
}: {
  me: ConnectionsPerson;
  reload: () => void;
  /** Claude Code non risponde: rientrare con un account è il gesto che lo sistema. */
  primary?: boolean;
  /** false dove la riga dell'account è già mostrata accanto (Connessioni). */
  showLine?: boolean;
}) {
  const { role } = useApp();
  const s = useClaudeLogin(reload);
  const [confirm, setConfirm] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  if (role === 'viewer') return null;
  const online = me.devices.some((d) => d.online);
  const showing = loginVisible(s.view, s.nowMs) ? s.view : null;
  const open = showing ? isLoginOpen(showing.phase) : false;
  return (
    <div ref={panel} className="flex flex-col gap-2" data-testid="account-claude-pannello">
      {showLine ? <ClaudeAccountLine person={me} /> : null}
      {!open ? (
        confirm ? (
          <div className="flex flex-col gap-2 rounded-ctl border border-line bg-cave-deep p-3">
            <p className="max-w-[62ch] text-sm">
              Sul tuo PC si apre claude.ai: entra con l&apos;account che vuoi far usare agli agenti. Finché
              non hai finito, gli agenti continuano con l&apos;account di adesso.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={s.busy}
                onClick={async () => {
                  setConfirm(false);
                  await s.start();
                  passFocus(
                    () =>
                      panel.current?.querySelector<HTMLElement>('[data-testid="cambio-account"]') ??
                      change.current,
                  );
                }}
              >
                Sì, cambia account
              </Button>
              <Button
                ref={no}
                size="sm"
                variant="ghost"
                onClick={() => {
                  setConfirm(false);
                  passFocus(() => change.current);
                }}
              >
                No
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              ref={change}
              size="sm"
              variant={primary ? 'primary' : 'secondary'}
              onClick={() => {
                setConfirm(true);
                passFocus(() => no.current);
              }}
              disabled={!online || s.busy}
            >
              <UserSwitch size={14} aria-hidden />
              Cambia account Claude
            </Button>
            {!online ? (
              <span className="text-xs text-text-dim">Accendi il computer HQ per cambiare account.</span>
            ) : null}
          </div>
        )
      ) : null}
      {showing ? (
        <ClaudeLoginProgress
          view={showing}
          nowMs={s.nowMs}
          busy={s.busy}
          onSubmitCode={s.submit}
          onCancel={() => void s.cancel()}
        />
      ) : null}
      {s.error ? (
        <p role="alert" className="max-w-[62ch] text-xs text-warn">
          {s.error}
        </p>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ "Autorizza" sui connettori da autorizzare

/** Gli indirizzi "Autorizza" dei miei connettori (li scrive il mio computer a ogni controllo). */
export function useAuthLinks() {
  const { workspaceId } = useApp();
  return useQuery(workspaceId, ['connectors'], (d) => d.listConnectorAuthLinks(workspaceId as string), [
    workspaceId,
  ]);
}

/** Pulsante e istruzioni per autorizzare un connettore di claude.ai, senza terminale. */
export function AuthorizeConnector({
  name,
  serverName,
  connectorId,
  email,
  links,
  onRecheck,
}: {
  name: string;
  serverName: string | null;
  connectorId: string | null;
  email: string | null;
  links: readonly ConnectorAuthLink[];
  onRecheck: () => void;
}) {
  const [open, setOpen] = useState(false);
  const gesture = useRef<HTMLSpanElement>(null);
  const panel = useId();
  const info = authLinkFor({ serverName, connectorId }, links);
  // sta dentro la riga del connettore: il nome è già scritto accanto, le istruzioni si aprono sotto a tutta larghezza
  return (
    <>
      <span ref={gesture} className="shrink-0">
        {info.kind === 'link' && info.url ? (
          <a
            href={info.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Autorizza ${name} (si apre in una nuova scheda)`}
            className={buttonClass('primary', 'sm', 'max-md:h-11')}
            onClick={() => setOpen(true)}
          >
            Autorizza
            <ArrowSquareOut size={13} aria-hidden />
          </a>
        ) : (
          <Button
            size="sm"
            variant="primary"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={panel}
            aria-label={`Autorizza ${name}`}
          >
            Autorizza
          </Button>
        )}
      </span>
      {open ? (
        <div
          id={panel}
          className="flex basis-full flex-col gap-2 rounded-ctl border border-line bg-cave-deep p-3 text-xs"
        >
          <p className="max-w-[62ch] text-text-dim">{authorizeWarning(email)}</p>
          {info.kind === 'fallback' ? (
            <ol className="ml-4 list-decimal text-text-dim">
              {authorizeFallbackSteps(name, email).map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          ) : (
            <p className="text-text-dim">Quando claude.ai dice che è collegato, torna qui.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {info.kind === 'fallback' ? (
              <a
                href={CLAUDE_CONNECTORS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass('secondary', 'sm', 'max-md:h-11')}
              >
                Apri i connettori di claude.ai
                <ArrowSquareOut size={13} aria-hidden />
                <span className="sr-only">(si apre in una nuova scheda)</span>
              </a>
            ) : null}
            <Button
              size="sm"
              onClick={() => {
                setOpen(false);
                setTimeout(onRecheck, AUTH_RECHECK_DELAY_MS);
                passFocus(() => gesture.current?.querySelector<HTMLElement>('a, button'));
              }}
            >
              Ho autorizzato, ricontrolla
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
