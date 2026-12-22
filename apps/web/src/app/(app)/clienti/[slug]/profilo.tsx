'use client';

import { Badge, Panel, PanelHeader } from '@hq/ui';
import type { ReactNode } from 'react';
import { ClientStyleSection } from '@/components/client-style';
import type { ClientDetail } from '@/data/types';

const prettyKey = (k: string) => k.charAt(0).toUpperCase() + k.slice(1).replaceAll('_', ' ');

/** Il Profilo del cliente: per ora i campi che esistono già, poi la guida di stile. */
export function Profilo({ d }: { d: ClientDetail }) {
  const c = d.client;
  const prices = Object.entries(c.priceList ?? {});
  const fields: { label: string; value: ReactNode | null }[] = [
    { label: 'Di cosa si occupa', value: c.description },
    { label: 'Tono di voce', value: c.brandVoice },
    {
      label: 'Servizi',
      value: c.services.length ? (
        <span className="flex flex-wrap gap-1.5">
          {c.services.map((s) => (
            <Badge key={s}>{s}</Badge>
          ))}
        </span>
      ) : null,
    },
    {
      label: 'Listino',
      value: prices.length ? (
        <span className="flex flex-col gap-1">
          {prices.map(([k, v]) => (
            <span key={k}>
              {prettyKey(k)}: {typeof v === 'string' || typeof v === 'number' ? v : JSON.stringify(v)}
            </span>
          ))}
        </span>
      ) : null,
    },
    {
      label: 'Concorrenti',
      value: c.competitors.length ? c.competitors.map((x) => x.name).join(', ') : null,
    },
  ];
  const filled = fields.filter((f) => f.value);
  const empty = fields.filter((f) => !f.value).map((f) => f.label.toLowerCase());
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader title="Profilo" />
        <div className="p-4 text-sm">
          {filled.length ? (
            <dl className="grid gap-x-6 gap-y-4 @2xl:grid-cols-2">
              {filled.map((f) => (
                <div key={f.label}>
                  <dt className="text-xs font-medium text-text-faint">{f.label}</dt>
                  <dd className="mt-1 max-w-[62ch] leading-relaxed text-text">{f.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {empty.length ? (
            <p className={`text-[13px] text-text-dim ${filled.length ? 'mt-4' : ''}`}>
              Non ancora scritti: {empty.join(', ')}.
            </p>
          ) : null}
        </div>
      </Panel>
      <ClientStyleSection clientId={c.id} clientName={c.name} />
    </div>
  );
}
