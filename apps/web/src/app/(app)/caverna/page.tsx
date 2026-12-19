import { PageTitle } from '@hq/ui';
import type { Metadata } from 'next';
import { CaveView } from '@/components/cave/cave-view';

export const metadata: Metadata = { title: 'Caverna' };

export default function CavernaPage() {
  return (
    <>
      <div className="max-md:sr-only">
        <PageTitle
          title="La Caverna"
          subtitle="Il team al lavoro, in tempo reale. Le consegne che aspettano te sono nella consolle."
          color="#f1b855"
        />
      </div>
      <CaveView />
    </>
  );
}
