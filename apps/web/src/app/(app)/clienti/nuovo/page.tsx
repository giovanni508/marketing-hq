'use client';

import { PageTitle } from '@hq/ui';
import { ClientForm } from '@/components/client-form';

export default function NuovoClientePage() {
  return (
    <>
      <PageTitle
        title="Nuovo cliente"
        subtitle="Basta il nome: collegamenti, cartelle e persone si possono aggiungere anche dopo dalla scheda."
        color="#86bbea"
      />
      <ClientForm />
    </>
  );
}
