'use client';

import { PageTitle } from '@hq/ui';
import { ClientForm } from '@/components/client-form';

export default function NuovoClientePage() {
  return (
    <>
      <PageTitle
        title="Nuovo cliente"
        subtitle="Basta il nome. Account, cartelle e persone li aggiungi anche dopo, dalla scheda."
      />
      <ClientForm />
    </>
  );
}
