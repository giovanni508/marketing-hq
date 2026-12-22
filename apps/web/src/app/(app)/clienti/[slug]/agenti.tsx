'use client';

import { AgentAvatar, Badge, Button, StatusLight, Tip, Toggle } from '@hq/ui';
import { CaretDown } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { LevelBadge } from '@/components/common';
import { AutomationsOff } from '@/components/lavori-automatici';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import type { ClientAgentRow, ClientDetail } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateShort } from '@/lib/fmt';
import {
  type BulkSwitch,
  bulkBusy,
  bulkDone,
  bulkShown,
  saveSwitch,
  startBulk,
  switchFailedText,
} from '@/lib/interruttori';

export function AgentsSection({ d, refresh }: { d: ClientDetail; refresh: () => Promise<boolean> }) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const [bulk, setBulk] = useState<BulkSwitch | null>(null);
  const allOn = d.agents.every((r) => r.enabled);
  const allOff = d.agents.every((r) => !r.enabled);

  /**
   * Accende o spegne in un clic tutti gli agenti di questo cliente (solo quelli da cambiare, uno dopo l'altro). Gli
   * interruttori si spostano subito e girano finché il loro salvataggio non finisce (decisione 443).
   */
  async function setAll(enabled: boolean) {
    if (!workspaceId || bulk) return;
    const todo = d.agents.filter((r) => r.enabled !== enabled);
    if (todo.length === 0) return;
    setBulk(
      startBulk(
        enabled,
        todo.map((r) => r.entry.slug),
      ),
    );
    let failed = 0;
    for (const row of todo) {
      let ok = true;
      try {
        await ds.setClientAgent(workspaceId, d.client.id, row.entry.slug, enabled);
      } catch {
        ok = false;
        failed++;
      }
      setBulk((b) => (b ? bulkDone(b, row.entry.slug, ok) : b));
    }
    if (failed > 0) toast(`${failed} agenti su ${todo.length} non sono cambiati: riprova.`, 'error');
    else
      toast(
        enabled
          ? `Accesi tutti gli agenti per ${d.client.name}.`
          : `Spenti tutti gli agenti per ${d.client.name}.`,
        'ok',
      );
    await refresh();
    setBulk(null);
  }

  function toggleAgent(row: ClientAgentRow, enabled: boolean): Promise<boolean> {
    const ws = workspaceId;
    if (!ws) return Promise.resolve(false);
    return saveSwitch({
      save: () => ds.setClientAgent(ws, d.client.id, row.entry.slug, enabled),
      refresh,
      onSaved: () =>
        toast(`${row.entry.hero.name} ${enabled ? 'acceso' : 'spento'} per ${d.client.name}.`, 'ok'),
      onError: (e) =>
        toast(
          switchFailedText({ name: row.entry.hero.name, wanted: enabled, forWhom: d.client.name }, e),
          'error',
        ),
    });
  }
  function toggleAuto(row: ClientAgentRow, name: string, id: string, enabled: boolean): Promise<boolean> {
    const ws = workspaceId;
    if (!ws) return Promise.resolve(false);
    return saveSwitch({
      save: () => ds.setClientAutomation(ws, d.client.id, row.entry.slug, id, enabled),
      refresh,
      onError: (e) => toast(switchFailedText({ name, wanted: enabled, feminine: true }, e), 'error'),
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-[70ch] text-sm text-text-dim">
        Un agente spento non lavora per questo cliente, nemmeno nelle catene di Zeno (Nick Fury).{' '}
        {d.canToggle ? null : 'Solo il Capo e i Manager assegnati possono cambiare gli interruttori.'}
      </p>
      {d.automationsOn ? null : <AutomationsOff />}
      {d.canToggle ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className="max-md:h-11"
            onClick={() => void setAll(true)}
            disabled={bulk != null || allOn}
          >
            Accendi tutti
          </Button>
          <Button
            size="sm"
            className="max-md:h-11"
            onClick={() => void setAll(false)}
            disabled={bulk != null || allOff}
          >
            Spegni tutti
          </Button>
          {bulk ? (
            <span className="inline-flex items-center gap-2 text-xs text-text-dim" role="status">
              <WorkOrb />
              {bulk.enabled ? 'Accendo gli agenti…' : 'Spengo gli agenti…'}
            </span>
          ) : null}
        </div>
      ) : null}
      <ul className="grid grid-cols-1 items-start gap-2 @4xl:grid-cols-2">
        {d.agents.map((row) => {
          const e = row.entry;
          const expanded = open === e.slug;
          const soon = e.phase1 !== 'active';
          return (
            <li key={e.slug} className="panel-flat">
              <div className="flex items-center gap-3 p-3">
                <AgentAvatar name={e.name} color={e.color} size={38} dim={!row.enabled} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    {e.name}
                    <span className="text-xs font-normal text-text-dim">{e.hero.name}</span>
                    {soon ? <Badge>In arrivo</Badge> : null}
                    {row.enabled && row.warnings.length > 0 ? (
                      <Tip content={`${row.warnings.join(' ')} Colleghi da Connessioni.`}>
                        <Link
                          href="/connessioni"
                          aria-label={`Attenzione per ${e.name}: ${row.warnings.join(' ')}`}
                          // al telefono l'area da toccare è alta 44 px anche se l'etichetta resta piccola
                          className="relative inline-flex items-center gap-1 rounded-chip border border-warn/60 bg-warn-surface px-1.5 py-0.5 text-[11.5px] font-medium text-warn max-md:after:absolute max-md:after:-inset-x-1 max-md:after:-inset-y-3"
                        >
                          <StatusLight light="yellow" size={8} /> Manca un collegamento
                        </Link>
                      </Tip>
                    ) : null}
                  </p>
                  <p className="text-xs text-text-dim">
                    {e.role}
                    {row.updatedByName ? `, cambiato da ${row.updatedByName}` : ''}
                  </p>
                </div>
                <Tip
                  content={
                    d.canToggle
                      ? row.enabled
                        ? 'Spegni per questo cliente'
                        : 'Accendi per questo cliente'
                      : 'Solo Capo e Manager assegnati possono cambiarlo'
                  }
                >
                  <span className="inline-flex shrink-0">
                    <Toggle
                      label={`${e.name}: ${row.enabled ? 'acceso' : 'spento'} per ${d.client.name}`}
                      checked={bulkShown(bulk, e.slug, row.enabled)}
                      busy={bulkBusy(bulk, e.slug)}
                      disabled={!d.canToggle}
                      color={e.color}
                      onCheckedChange={(v) => toggleAgent(row, v)}
                    />
                  </span>
                </Tip>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`auto-${e.slug}`}
                  aria-label={`Automazioni di ${e.name}`}
                  onClick={() => setOpen(expanded ? null : e.slug)}
                  className="grid h-9 w-9 place-items-center rounded-ctl border border-line bg-surface-2 text-text-dim hover:text-text max-md:h-11 max-md:w-11"
                >
                  <CaretDown
                    size={16}
                    className={`transition-transform duration-200 ease-out-quart motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
                    aria-hidden
                  />
                </button>
              </div>
              {expanded ? (
                <div
                  id={`auto-${e.slug}`}
                  className="border-t border-line bg-cave-deep/60 p-3 pl-3 sm:pl-[62px]"
                >
                  {/* sul telefono il suggerimento al passaggio del mouse non c'è: il motivo si legge qui */}
                  {row.enabled && row.warnings.length > 0 ? (
                    <p className="mb-1 text-[13px] text-warn">
                      {row.warnings.join(' ')} Colleghi da Connessioni.
                    </p>
                  ) : null}
                  <ul className="flex flex-col divide-y divide-line">
                    {row.automations.map((a) => (
                      <li key={a.automation.id} className="flex items-center gap-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm">{a.automation.name}</p>
                          <p className="flex flex-wrap items-center gap-1.5 text-xs text-text-faint">
                            {a.automation.when}
                            <LevelBadge level={a.automation.level} />
                            {a.automation.phase1 !== 'active' ? <span>In arrivo</span> : null}
                          </p>
                        </div>
                        <Toggle
                          label={`${a.automation.name}: ${a.enabled && row.enabled ? 'accesa' : 'spenta'}`}
                          checked={a.enabled && row.enabled}
                          disabled={!d.canToggle || !row.enabled || a.automation.phase1 !== 'active'}
                          color={e.color}
                          onCheckedChange={(v) => toggleAuto(row, a.automation.name, a.automation.id, v)}
                        />
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-text-faint">
                    {!row.enabled ? 'Accendi l\u2019agente per attivare le sue automazioni.' : null}{' '}
                    <Link
                      href={`/agenti/${e.slug}`}
                      className="inline-flex items-center font-semibold text-text underline underline-offset-4 max-md:min-h-11"
                    >
                      Apri la postazione
                    </Link>
                  </p>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-text-faint">
        Aggiornato {dateShort(d.client.updatedAt)}. Ogni cambio finisce nel feed attività.
      </p>
    </div>
  );
}
