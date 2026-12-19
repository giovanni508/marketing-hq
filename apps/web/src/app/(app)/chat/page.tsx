import { PageTitle } from '@hq/ui';
import type { Metadata } from 'next';
import { ChatView } from '@/components/chat/chat-view';

export const metadata: Metadata = { title: 'Chat' };

export default function ChatPage() {
  return (
    <>
      {/* su telefono la chat riempie lo schermo: il titolo resta solo per gli screen reader */}
      <div className="max-md:sr-only">
        <PageTitle
          title="Chat della squadra"
          subtitle="Gli agenti dicono cosa fanno mentre lavorano. Scrivi anche tu: con @ chiami un agente o una persona."
          color="#86bbea"
        />
      </div>
      <ChatView />
    </>
  );
}
