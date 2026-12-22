import type { Metadata } from 'next';
import { OfficinaScreen } from '@/components/officina/view';

export const metadata: Metadata = { title: 'Officina' };

export default function OfficinaPage() {
  return <OfficinaScreen />;
}
