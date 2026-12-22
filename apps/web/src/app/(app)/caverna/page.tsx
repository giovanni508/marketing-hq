import type { Metadata } from 'next';
import { CaveView } from '@/components/cave/cave-view';

export const metadata: Metadata = { title: 'Caverna' };

export default function CavernaPage() {
  return <CaveView />;
}
