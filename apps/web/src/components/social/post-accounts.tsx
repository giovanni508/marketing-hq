'use client';

import { Button, buttonClass, cn, Sheet } from '@hq/ui';
import { ArrowSquareOut, FacebookLogo, InstagramLogo, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { Disclosure } from '@/app/(app)/clienti/_ui';
import { AccountDiscoveryPanel } from '@/components/account-discovery';
import { SocialAccounts } from '@/components/social-accounts';
import type { ClientSocialPlans } from '@/data/types';
import { type PlanRow, type PostAccounts, toConnect } from '@/lib/piani';
import { socialPlannerUrl } from '@/lib/social-accounts';

const CONNECT = 'Collega Instagram';

function Place({ kind, name }: { kind: 'instagram' | 'facebook'; name: string | null }) {
  const Logo = kind === 'instagram' ? InstagramLogo : FacebookLogo;
  return (
    <li className="flex min-w-0 items-center gap-2.5">
      <Logo size={22} aria-hidden className={cn('shrink-0', name ? 'text-text' : 'text-text-faint')} />
      <span className="min-w-0">
        <span className="block text-xs leading-tight text-text-dim">
          {kind === 'instagram' ? 'Instagram' : 'Facebook'}
        </span>
        <span
          className={cn(
            'block text-sm leading-snug [overflow-wrap:anywhere]',
            name ? 'font-semibold text-text' : 'text-text-dim',
          )}
        >
          {name ?? 'Non collegato'}
        </span>
      </span>
    </li>
  );
}

/** Dove escono i post del cliente scelto, e il pulsante per collegare ciò che manca (decisione 589). */
export function PostPlaces({ a, onConnect }: { a: PostAccounts; onConnect: () => void }) {
  const ready = a.instagram !== null && a.user;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line px-4 py-3">
      <ul aria-label="Dove escono i post" className="flex min-w-0 flex-1 flex-wrap gap-x-7 gap-y-3">
        <Place kind="instagram" name={a.instagram} />
        <Place kind="facebook" name={a.facebook} />
      </ul>
      {a.canConnect ? (
        <Button
          variant={ready ? 'ghost' : 'secondary'}
          className="max-md:h-11 max-md:w-full"
          onClick={onConnect}
        >
          {a.instagram === null ? CONNECT : a.user ? 'Cambia account' : 'Scegli chi programma i post'}
        </Button>
      ) : null}
      {ready ? null : (
        <p className="w-full text-[13px] leading-snug text-text-dim">
          {a.instagram === null
            ? 'Finché manca, i post di Instagram si pubblicano a mano.'
            : 'Manca l’utente a nome di cui programmarli: per ora i post si pubblicano a mano.'}
          {a.canConnect ? null : ' Ci pensa il Capo, o il Manager che segue questo cliente.'}
        </p>
      )}
    </div>
  );
}

/** Sul telefono l'elenco dei clienti è una striscia di nomi: gli account stanno qui, uno per riga. */
export function PhoneAccounts({
  rows,
  onConnect,
}: {
  rows: readonly PlanRow[];
  onConnect: (id: string) => void;
}) {
  const without = rows.filter((r) => r.accounts.instagram === null);
  const missing = without.length;
  return (
    <section aria-label="Account Instagram" className="panel px-4 py-1">
      <Disclosure
        summary={
          missing === 0
            ? 'Instagram: tutti collegati'
            : `Instagram: ${missing === 1 ? 'uno da collegare' : `${missing} da collegare`}`
        }
      >
        <ul className="flex flex-col divide-y divide-line border-t border-line">
          {[...without, ...rows.filter((r) => r.accounts.instagram !== null)].map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
                  {r.name}
                </span>
                <span className="block text-[13px] leading-snug text-text-dim [overflow-wrap:anywhere]">
                  {r.accounts.instagram ?? 'Instagram non collegato'}
                </span>
              </span>
              {toConnect(r.accounts) ? (
                <Button
                  className="h-11 shrink-0"
                  aria-label={`${CONNECT} di ${r.name}`}
                  onClick={() => onConnect(r.id)}
                >
                  Collega
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Disclosure>
    </section>
  );
}

/** Nell'elenco a sinistra, sotto ogni cliente: il suo Instagram… */
export function RowAccount({ name }: { name: string | null }) {
  return (
    <span className="flex items-start gap-1.5 text-xs leading-snug text-text-dim">
      <InstagramLogo size={14} aria-hidden className="mt-px shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="sr-only">Instagram: </span>
        {name ?? 'Non collegato'}
      </span>
    </span>
  );
}

/** … o il pulsante per collegarlo. */
export function RowConnect({ name, onConnect }: { name: string; onConnect: () => void }) {
  return (
    <button
      type="button"
      aria-label={`${CONNECT} di ${name}`}
      onClick={onConnect}
      className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[9px] border border-line px-1.5 text-xs font-semibold text-text-dim transition-colors hover:border-line-strong hover:text-text"
    >
      <InstagramLogo size={14} aria-hidden />
      {CONNECT}
    </button>
  );
}

/** L'accesso a Instagram si dà in GoHighLevel: da lì HQ programma i post. */
function PlannerSteps({ locationId }: { locationId: string }) {
  return (
    <div className="text-sm">
      <p className="leading-relaxed text-text-dim">
        L’accesso a Instagram si dà in GoHighLevel, perché i post partono da lì. Si rifà nello stesso posto
        quando scade.
      </p>
      <ol className="mt-3 flex list-decimal flex-col gap-1.5 pl-5 leading-relaxed text-text-dim marker:text-text">
        <li>Apri Marketing, poi il pianificatore social («Social Planner»).</li>
        <li>Premi l’ingranaggio, poi «Add Socials» e «Instagram».</li>
        <li>Scegli «Direct Instagram Integration» e dai l’accesso con il profilo del cliente.</li>
        <li>Torna qui e fai ripartire la ricerca.</li>
      </ol>
      <p className="mt-2 text-[13px] text-text-dim">Il profilo deve essere Business o Creator.</p>
      <a
        href={socialPlannerUrl(locationId)}
        target="_blank"
        rel="noreferrer noopener"
        className={buttonClass('secondary', 'md', 'mt-3 max-md:h-11 max-md:w-full')}
      >
        Apri GoHighLevel
        <ArrowSquareOut size={14} aria-hidden />
      </a>
    </div>
  );
}

/** Il foglio che collega l'Instagram di un cliente: prima la sua Location, se manca, poi gli account social. */
export function ConnectSheet({
  row,
  workspaceId,
  refresh,
  onClose,
}: {
  row: ClientSocialPlans | null;
  workspaceId: string;
  refresh: () => Promise<unknown>;
  onClose: () => void;
}) {
  // mentre il foglio si chiude il contenuto resta quello di prima
  const [last, setLast] = useState(row);
  if (row && row !== last) setLast(row);
  const shown = row ?? last;
  return (
    <Sheet
      open={row !== null}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Dove escono i post"
      {...(shown ? { description: shown.client.name } : {})}
    >
      {shown ? (
        <ConnectSteps key={shown.client.id} row={shown} workspaceId={workspaceId} refresh={refresh} />
      ) : null}
    </Sheet>
  );
}

export function ConnectSteps({
  row,
  workspaceId,
  refresh,
}: {
  row: ClientSocialPlans;
  workspaceId: string;
  refresh: () => Promise<unknown>;
}) {
  const { client, social } = row;
  const location = social.accounts.find((a) => a.service === 'ghl' && a.kind === 'location');
  const none = !social.accounts.some((a) => a.kind === 'instagram');
  return (
    <div className="flex flex-col gap-4">
      {social.computerOn ? null : (
        <p className="flex items-start gap-2 rounded-ctl border border-warn/50 bg-warn-surface p-3 text-[13px] leading-snug">
          <Warning size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />
          <span>
            La ricerca la fa il tuo computer HQ, che adesso è spento. Se la chiedi ora, parte da sola appena
            lo accendi.{' '}
            <Link href="/collega-claude" className="font-semibold text-signal underline underline-offset-4">
              Apri «Collega Claude»
            </Link>
          </span>
        </p>
      )}
      {location ? (
        <>
          <SocialAccounts
            workspaceId={workspaceId}
            clientId={client.id}
            accounts={social.accounts}
            canManage={row.canTurnOn}
            autoStart={none && social.computerOn}
            onChange={() => void refresh()}
          />
          {none ? (
            <section aria-labelledby="guida-instagram" className="border-t border-line pt-4">
              <h3 id="guida-instagram" className="mb-1 text-sm font-semibold">
                Se la ricerca non lo trova
              </h3>
              <PlannerSteps locationId={location.externalId} />
            </section>
          ) : (
            <Disclosure
              summary="L’accesso è scaduto, o l’account è un altro?"
              className="border-t border-line pt-2"
            >
              <PlannerSteps locationId={location.externalId} />
            </Disclosure>
          )}
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed text-text-dim">
            Prima serve la Location GoHighLevel di questo cliente: il suo Instagram sta lì. Collegata quella,
            HQ cerca l’account da solo.
          </p>
          <AccountDiscoveryPanel
            workspaceId={workspaceId}
            mode="scheda"
            only="ghl"
            clientId={client.id}
            name={client.name}
            website={client.website}
            linked={social.accounts}
            onLinked={() => void refresh()}
          />
          <Link
            href={`/clienti/${client.slug}?scheda=impostazioni`}
            className="inline-flex min-h-11 items-center self-start text-[13px] font-semibold text-text-dim underline underline-offset-4 hover:text-text"
          >
            Conosci già il codice? Scrivilo nelle impostazioni del cliente
          </Link>
        </>
      )}
    </div>
  );
}
