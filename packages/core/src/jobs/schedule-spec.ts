export interface ScheduleSpec {
  cron: string;
  timezone: string;
}

/** Orario effettivo di un trigger: con `at: 'briefing'` l'ora è quella scelta dall'agenzia, i giorni restano del cron. */
export function scheduleOf(
  trigger: ScheduleSpec & { at?: 'briefing' | undefined },
  settings: { briefingTime: string } | null,
): ScheduleSpec {
  const time = trigger.at === 'briefing' ? /^(\d{2}):(\d{2})$/.exec(settings?.briefingTime ?? '') : null;
  if (!time) return { cron: trigger.cron, timezone: trigger.timezone };
  const days = trigger.cron.trim().split(/\s+/).slice(2).join(' ');
  return { cron: `${Number(time[2])} ${Number(time[1])} ${days}`, timezone: trigger.timezone };
}
