import { randomUUID } from 'node:crypto';
import type { Actor, EventBus, HqEvent, HqEventOf, HqEventType } from '@hq/core';

/** Costruisce un evento tipizzato con id e orario. */
export function makeEvent<T extends HqEventType>(
  type: T,
  workspaceId: string,
  actor: Actor,
  payload: HqEventOf<T>['payload'],
  now: Date = new Date(),
): HqEventOf<T> {
  return {
    id: randomUUID(),
    type,
    workspaceId,
    occurredAt: now.toISOString(),
    actor,
    payload,
  } as HqEventOf<T>;
}

export type OptionalBus = Pick<EventBus, 'publish'> | undefined;

export async function publishAll(bus: OptionalBus, events: HqEvent[]): Promise<void> {
  if (!bus) return;
  for (const e of events) await bus.publish(e);
}
