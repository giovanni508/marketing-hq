import { CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import type { SocialReply } from '@/data/types';
import { monthName } from '@/lib/launch';

/** I piani che il cliente sta guardando: chi li segue segna la risposta nella scheda «Social». */
export function SocialReplies({ list }: { list: readonly SocialReply[] }) {
  if (list.length === 0) return null;
  return (
    <ul aria-label="Piani dal cliente" className="mb-3 flex shrink-0 flex-col gap-2">
      {list.map((r) => (
        <li key={r.planId}>
          <Link
            href={`/clienti/${r.client.slug}?scheda=social&mese=${r.period}`}
            className="flex min-h-14 items-center gap-3 rounded-card border border-signal/40 bg-warn-surface px-4 py-3 transition-colors hover:border-signal/70"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold [overflow-wrap:anywhere]">
                {r.client.name}: cosa ha risposto?
              </span>
              <span className="block text-[13px] text-text-dim">
                Il piano dei social di {monthName(r.period)} è dal cliente.
              </span>
            </span>
            <CaretRight size={14} className="shrink-0 text-text-dim" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
