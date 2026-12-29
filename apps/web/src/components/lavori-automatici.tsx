'use client';

import { Badge, cn, Panel, PanelHeader, Toggle } from '@hq/ui';
import { CaretDown } from '@phosphor-icons/react';
import Link from 'next/link';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { useArrival } from '@/components/use-arrival';
import { useDataSource, useQuery } from '@/data/provider';
import type { AutomationsOverview } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateTime } from '@/lib/fmt';
import { reasonOf, saveSwitch } from '@/lib/interruttori';
import { frequencyText, heroOf, loadText } from '@/lib/lavori-automatici';

/** Quanti lavori si vedono senza aprire l'elenco intero. */
const SHOWN = 5;

/** Team → Agenzia: ciò che gli agenti fanno da soli, i piani (decisione 585) e i lavori a orario (551). Decide il Capo. */
export function AutomationsPanel() {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const q = useQuery(
    workspaceId,
    ['settings', 'agents', 'clients'],
    (d) => d.getAutomations(workspaceId as string),
    [workspaceId],
  );
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a leggere i lavori a orario"
      skeleton={<SkeletonRows n={1} h="h-40" />}
    >
      {(o) => (
        <div className="flex flex-col gap-4">
          <ClientPlansPanelView
            o={o}
            onSwitch={(on) =>
              saveSwitch({
                save: () => ds.setClientPlans(workspaceId as string, on),
                refresh: q.refresh,
                onSaved: () => toast(on ? 'Piani automatici accesi.' : 'Piani automatici spenti.', 'ok'),
                onError: (e) =>
                  toast(
                    `I piani automatici non si sono ${on ? 'accesi' : 'spenti'}. ${reasonOf(e)}`,
                    'error',
                  ),
              })
            }
          />
          <AutomationsPanelView
            o={o}
            onSwitch={(on) =>
              saveSwitch({
                save: () => ds.setAutomations(workspaceId as string, on),
                refresh: q.refresh,
                onSaved: () => toast(on ? 'Lavori a orario accesi.' : 'Lavori a orario spenti.', 'ok'),
                onError: (e) =>
                  toast(`I lavori a orario non si sono ${on ? 'accesi' : 'spenti'}. ${reasonOf(e)}`, 'error'),
              })
            }
          />
        </div>
      )}
    </Boundary>
  );
}

/** «Un piano per ogni cliente»: Sole scrive da sé quello che manca. */
export function ClientPlansPanelView({
  o,
  onSwitch,
}: {
  o: Pick<AutomationsOverview, 'clientPlans' | 'canManage'>;
  onSwitch?: (on: boolean) => Promise<boolean>;
}) {
  const on = o.clientPlans;
  return (
    <Panel>
      <PanelHeader
        title="Un piano per ogni cliente"
        aside={
          o.canManage ? null : (
            <Badge color={on ? 'var(--color-ok)' : undefined}>{on ? 'Acceso' : 'Spento'}</Badge>
          )
        }
      />
      <div className="flex items-start gap-4 p-4 text-sm">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{on ? 'Acceso per tutta l’agenzia' : 'Spento per tutta l’agenzia'}</p>
          <p className="mt-1 max-w-[60ch] text-text-dim">
            Sole scrive da sola il piano editoriale che manca: quello del mese in corso e, dal giorno 20,
            quello del mese dopo. Lo trovi da approvare nella pagina del cliente.
          </p>
          <p className="mt-2 max-w-[60ch] text-text-dim">
            È un lavoro al mese per cliente e usa il piano Claude di chi ha il computer acceso.
          </p>
        </div>
        {o.canManage ? (
          <Toggle
            label={`Un piano per ogni cliente: ${on ? 'acceso' : 'spento'}`}
            checked={on}
            {...(onSwitch ? { onCheckedChange: onSwitch } : {})}
          />
        ) : null}
      </div>
    </Panel>
  );
}

/** Il disegno del riquadro (puro: si prova senza server). */
export function AutomationsPanelView({
  o,
  onSwitch,
}: {
  o: AutomationsOverview;
  onSwitch?: (on: boolean) => Promise<boolean>;
}) {
  const on = o.onSince !== null;
  // da una pagina di agente o cliente si arriva qui con #lavori-a-orario
  const box = useArrival('lavori-a-orario', true);
  const rest = o.items.slice(SHOWN);
  return (
    <Panel ref={box} id="lavori-a-orario" tabIndex={-1} className="scroll-mt-4 outline-none">
      <PanelHeader
        title="Lavori a orario"
        aside={
          o.canManage ? null : (
            <Badge color={on ? 'var(--color-ok)' : undefined}>{on ? 'Accesi' : 'Spenti'}</Badge>
          )
        }
      />
      <div className="flex flex-col gap-4 p-4 text-sm">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {o.onSince ? `Accesi da ${dateTime(o.onSince)}` : 'Spenti per tutta l’agenzia'}
            </p>
            <p className="mt-1 max-w-[60ch] text-text-dim">
              Gli agenti lavorano da soli agli orari previsti, per i clienti dove sono accesi: il report del
              lunedì, le risposte ai commenti, gli avvisi.
            </p>
          </div>
          {o.canManage ? (
            <Toggle
              label={`Lavori a orario: ${on ? 'accesi' : 'spenti'}`}
              checked={on}
              {...(onSwitch ? { onCheckedChange: onSwitch } : {})}
            />
          ) : null}
        </div>
        <div>
          <p>{loadText(o)}</p>
          {o.items.length > 0 ? (
            <p className="mt-1 text-text-dim">Usano il piano Claude di chi ha il computer acceso.</p>
          ) : null}
        </div>
        {o.items.length > 0 ? (
          <div>
            <ItemList items={o.items.slice(0, SHOWN)} />
            {rest.length > 0 ? (
              <details className="group">
                <summary className="flex min-h-11 w-fit cursor-pointer select-none items-center gap-2 text-text-dim hover:text-text">
                  <CaretDown
                    size={13}
                    aria-hidden
                    className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  />
                  {rest.length === 1 ? 'Un altro lavoro' : `Altri ${rest.length} lavori`}
                </summary>
                <ItemList items={rest} />
              </details>
            ) : null}
          </div>
        ) : null}
        <p className="border-t border-line pt-3 text-text-dim">
          Ciò che segue un tuo ok parte sempre, anche con questo interruttore spento.
        </p>
      </div>
    </Panel>
  );
}

function ItemList({ items }: { items: AutomationsOverview['items'] }) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {items.map((i) => (
        <li key={i.automationId} className="flex items-baseline gap-3 py-2">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {i.name}
            <span className="block text-xs text-text-faint">
              {heroOf(i.agentSlug)}, {i.when.charAt(0).toLowerCase() + i.when.slice(1)}
              {i.clients > 1 ? `, per ${i.clients} clienti` : ''}
            </span>
          </span>
          <span className="num shrink-0 text-xs text-text-dim">
            {frequencyText(i.perWeek)}
            {i.perPerson ? ' a persona' : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Dove si accendono le singole automazioni: finché quelle a orario sono spente per l'agenzia, lo si dice qui. */
export function AutomationsOff({ className }: { className?: string }) {
  return (
    <p className={cn('text-[13px] text-text-dim', className)}>
      I lavori a orario sono spenti per tutta l’agenzia: partono solo se li lanci.{' '}
      <Link
        href="/team#lavori-a-orario"
        className="inline-flex items-center font-semibold text-text underline underline-offset-4 max-md:min-h-11"
      >
        Accendili da Team
      </Link>
    </p>
  );
}
