import { ClientPageSkeleton } from '../_ui';

export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Carico la scheda cliente">
      <ClientPageSkeleton />
    </div>
  );
}
