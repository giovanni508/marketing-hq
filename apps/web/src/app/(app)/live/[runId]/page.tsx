'use client';

import { useParams } from 'next/navigation';
import { LiveView } from '@/components/live-view';

export default function LiveRunPage() {
  const { runId } = useParams<{ runId: string }>();
  return <LiveView runId={runId} />;
}
