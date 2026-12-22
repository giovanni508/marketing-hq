'use client';

import { ClientProfilePanel } from '@/components/client-profile';
import { ClientStyleSection } from '@/components/client-style';
import type { ClientDetail } from '@/data/types';

/** Il Profilo del cliente: le voci che gli agenti leggono a ogni lavoro, poi la guida di stile. */
export function Profilo({ d }: { d: ClientDetail }) {
  const c = d.client;
  return (
    <div className="flex flex-col gap-4">
      <ClientProfilePanel clientId={c.id} description={c.description} />
      <ClientStyleSection clientId={c.id} clientName={c.name} />
    </div>
  );
}
