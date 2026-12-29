'use client';

import type { AccountDiscovery, ClientAccount, SocialAccountKind } from '@hq/core/browser';
import { Button, StatusLight } from '@hq/ui';
import { CheckCircle, MagnifyingGlass, Warning } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Disclosure } from '@/app/(app)/clienti/_ui';
import { DiscoveryProgress } from '@/components/account-discovery';
import { useDiscovery } from '@/components/use-discovery';
import { useDataSource } from '@/data/provider';
import { explainLinkError, hasGhlLocation, viewOf } from '@/lib/account-discovery';
import {
  CHANGE_LABEL,
  CHOICE_TITLE,
  type LinkedSocial,
  linkedSocial,
  type SocialChoice,
  socialChoices,
  socialNotes,
  socialSummary,
} from '@/lib/social-accounts';

function Choice({
  choice,
  linking,
  onPick,
}: {
  choice: SocialChoice;
  linking: string | null;
  onPick: (kind: SocialAccountKind, id: string, name: string) => void;
}) {
  const title = CHOICE_TITLE[choice.kind];
  const options = (
    <ul className="flex flex-col divide-y divide-line" aria-label={title}>
      {choice.candidates.map((c) => (
        <li key={c.externalId} className="flex items-center gap-3 py-2 text-sm">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="block font-medium">{c.name}</span>
            {c.note ? <span className="block text-xs text-text-dim">{c.note}</span> : null}
          </span>
          {c.externalId === choice.current ? (
            <span className="text-xs font-medium text-ok">In uso</span>
          ) : c.usable ? (
            <Button
              type="button"
              size="sm"
              className="shrink-0 max-md:h-11"
              aria-label={`Usa ${c.name}`}
              disabled={linking !== null}
              onClick={() => onPick(choice.kind, c.externalId, c.name)}
            >
              {linking === c.externalId ? 'Collego…' : 'Usa'}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
  if (choice.current === null)
    return (
      <div>
        <p className="text-[13px] font-semibold">{title}</p>
        {options}
      </div>
    );
  return <Disclosure summary={CHANGE_LABEL[choice.kind]}>{options}</Disclosure>;
}

/** Vista pura (provata con `renderToStaticMarkup`): niente dati, niente effetti. */
export function SocialAccountsView(props: {
  hasLocation: boolean;
  /** Capo, o Manager che segue il cliente. */
  canManage: boolean;
  linked: LinkedSocial;
  discovery: AccountDiscovery | null;
  elapsedMs: number;
  busy: 'starting' | 'cancelling' | null;
  startError: string | null;
  linking: string | null;
  linkError: string | null;
  linkedNow: string | null;
  onStart: () => void;
  onCancel: () => void;
  onPick: (kind: SocialAccountKind, id: string, name: string) => void;
}) {
  const { hasLocation, canManage, linked } = props;
  const summary = socialSummary(linked);
  const view = viewOf(props.discovery);
  const result = view.kind === 'done' && canManage ? view.discovery.social : null;
  const notes = result ? socialNotes(result, linked) : [];
  const choices = result ? socialChoices(result, linked) : [];
  const lines = hasLocation
    ? summary.lines
    : ['Prima collega la Location GoHighLevel: gli account social del cliente stanno lì.'];
  return (
    <div className="flex items-start gap-3 text-sm">
      <span className="mt-1.5 grid w-2.5 shrink-0 place-items-center">
        <StatusLight light={hasLocation ? summary.light : 'grey'} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div>
          <p className="font-medium">Account social</p>
          {lines.map((l) => (
            <p key={l} className="text-xs text-text-dim [overflow-wrap:anywhere]">
              {l}
            </p>
          ))}
          {hasLocation && !canManage && summary.light !== 'green' ? (
            <p className="text-xs text-text-dim">
              Li collega il Capo, o il Manager che segue questo cliente.
            </p>
          ) : null}
        </div>
        {hasLocation && canManage && view.kind !== 'running' ? (
          <Button
            type="button"
            size="sm"
            className="self-start max-md:h-11 max-md:w-full"
            onClick={props.onStart}
            disabled={props.busy !== null}
          >
            <MagnifyingGlass size={16} aria-hidden />
            {props.busy === 'starting'
              ? 'Avvio…'
              : summary.light === 'green'
                ? 'Cerca di nuovo'
                : 'Trova gli account social'}
          </Button>
        ) : null}
        {view.kind === 'running' && canManage ? (
          <DiscoveryProgress
            discovery={view.discovery}
            elapsedMs={props.elapsedMs}
            onCancel={props.onCancel}
            cancelling={props.busy === 'cancelling'}
          />
        ) : null}
        {props.startError ? (
          <p role="alert" className="text-xs text-bad">
            {props.startError}
          </p>
        ) : null}
        {view.kind === 'failed' && canManage ? (
          <p role="alert" className="text-xs text-bad">
            {view.message}
          </p>
        ) : null}
        {notes.map((n) => (
          <p key={n} className="flex items-start gap-2 text-xs text-warn [overflow-wrap:anywhere]">
            <Warning size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>{n}</span>
          </p>
        ))}
        {props.linkedNow ? (
          <p role="status" className="flex items-start gap-2 text-xs font-medium text-ok">
            <CheckCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span className="[overflow-wrap:anywhere]">Ora si usa {props.linkedNow}.</span>
          </p>
        ) : null}
        {props.linkError ? (
          <p role="alert" className="text-xs text-bad">
            {props.linkError}
          </p>
        ) : null}
        {choices.map((c) => (
          <Choice key={c.kind} choice={c} linking={props.linking} onPick={props.onPick} />
        ))}
      </div>
    </div>
  );
}

/**
 * «Account social» di un cliente: lo stato, il bottone «Trova gli account social», l'attesa e le scelte. `onChange`
 * dopo ogni aggancio, anche quelli fatti da soli dalla ricerca: chi la usa rilegge il cliente.
 */
export function SocialAccounts({
  workspaceId,
  clientId,
  accounts,
  canManage,
  autoStart = false,
  onChange,
}: {
  workspaceId: string;
  clientId: string;
  accounts: readonly ClientAccount[];
  canManage: boolean;
  /** Chi la apre ha già detto cosa vuole: se non si è mai cercato, si cerca subito. */
  autoStart?: boolean;
  onChange?: () => void;
}) {
  const ds = useDataSource();
  const { discovery, elapsedMs, busy, startError, run, resume, cancel } = useDiscovery(workspaceId, onChange);
  const [linking, setLinking] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkedNow, setLinkedNow] = useState<string | null>(null);
  const alive = useRef(true);
  const touched = useRef(false);
  const hasLocation = hasGhlLocation(accounts);
  const first = useRef<(() => void) | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // l'ultima ricerca: una scelta lasciata a metà si ritrova, una ancora in corso si segue
  useEffect(() => {
    if (!canManage || !hasLocation) return;
    let on = true;
    ds.getSocialAccountSearch(workspaceId, clientId)
      .then((d) => {
        if (!on || touched.current) return;
        if (d) resume(d);
        else first.current?.();
      })
      .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [ds, workspaceId, clientId, canManage, hasLocation, resume]);

  async function start() {
    touched.current = true;
    setLinkError(null);
    setLinkedNow(null);
    await run(() => ds.startSocialAccountSearch(workspaceId, clientId));
  }

  useEffect(() => {
    first.current = autoStart ? () => void start() : null;
  });

  async function pick(kind: SocialAccountKind, externalId: string, name: string) {
    if (linking) return;
    setLinking(externalId);
    setLinkError(null);
    setLinkedNow(null);
    try {
      await ds.linkClientAccount(workspaceId, clientId, {
        service: 'ghl',
        kind,
        externalId,
        label: name.slice(0, 120).trim(),
      });
      if (!alive.current) return;
      setLinkedNow(name);
      onChange?.();
    } catch (e) {
      if (alive.current) setLinkError(explainLinkError(e instanceof Error ? e.message : ''));
    } finally {
      if (alive.current) setLinking(null);
    }
  }

  return (
    <SocialAccountsView
      hasLocation={hasLocation}
      canManage={canManage}
      linked={linkedSocial(accounts)}
      discovery={discovery}
      elapsedMs={elapsedMs}
      busy={busy}
      startError={startError}
      linking={linking}
      linkError={linkError}
      linkedNow={linkedNow}
      onStart={() => void start()}
      onCancel={() => void cancel()}
      onPick={(k, id, name) => void pick(k, id, name)}
    />
  );
}
