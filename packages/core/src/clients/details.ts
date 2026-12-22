import { z } from 'zod';
import { NewClientInput } from '../contracts/client.ts';

/** Stati che una persona sceglie dalla scheda. In pausa le automazioni a orario si fermano (`jobs/scheduler.ts`). */
export const EDITABLE_CLIENT_STATUS = ['onboarding', 'active', 'paused'] as const;
export type EditableClientStatus = (typeof EDITABLE_CLIENT_STATUS)[number];

/**
 * Dati di base corretti dopo la creazione (decisione 542), con le stesse regole di `NewClientInput`. I campi assenti
 * restano come sono; `null` svuota. L'indirizzo (`slug`) non cambia mai: è nei link già condivisi.
 */
export const ClientDetailsPatch = NewClientInput.pick({
  name: true,
  sectorId: true,
  notes: true,
  website: true,
})
  .extend({ status: z.enum(EDITABLE_CLIENT_STATUS) })
  .partial()
  .strict();
export type ClientDetailsPatch = z.infer<typeof ClientDetailsPatch>;
