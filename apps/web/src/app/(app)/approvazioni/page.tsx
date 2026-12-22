import { Suspense } from 'react';
import { ApprovalsView } from '@/components/approvals/view';

// l'attesa serve a `useSearchParams` (`?bozza=`): la pagina si prepara prima, i parametri si leggono nel browser
export default function ApprovazioniPage() {
  return (
    <Suspense fallback={null}>
      <ApprovalsView />
    </Suspense>
  );
}
