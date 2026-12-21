import { SkeletonRows } from '@/components/common';

/** Mentre la schermata nuova si prepara: scheletro al posto del vuoto, annunciato come "in caricamento". */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Carico la schermata">
      <SkeletonRows n={4} h="h-24" />
    </div>
  );
}
