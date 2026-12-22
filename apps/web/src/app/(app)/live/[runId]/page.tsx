import type { Metadata } from 'next';
import { LiveView } from '@/components/live/view';

export const metadata: Metadata = { title: 'Live' };

// il lavoro aperto lo legge la vista dall'indirizzo: è lo stesso elenco, con una riga già aperta
export default function LiveRunPage() {
  return <LiveView />;
}
