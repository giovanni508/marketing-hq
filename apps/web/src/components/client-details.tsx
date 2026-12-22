'use client';

import { Button, Field, Input, Panel, PanelHeader, Select, Textarea } from '@hq/ui';
import { useRef, useState } from 'react';
import { SectorOptions } from '@/components/sector-options';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { ClientDetail } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { type ClientDetailsValues, clientDetailsPatch, detailsOf } from '@/lib/client-form';
import { CLIENT_STATUS_LABEL } from '@/lib/fmt';

/**
 * Nome, settore, sito, note e stato di un cliente già creato (decisione 542). Si tengono solo i campi toccati: se
 * intanto un'altra persona cambia il resto, qui si vede il valore nuovo e non lo si riscrive con quello vecchio.
 */
export function ClientDetailsPanel({ d, refresh }: { d: ClientDetail; refresh: () => Promise<unknown> }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const form = useRef<HTMLFormElement>(null);
  const sectors = useQuery(workspaceId, [], (x) => x.listSectors(workspaceId as string), [workspaceId]);
  const [edits, setEdits] = useState<Partial<ClientDetailsValues>>({});
  const [errors, setErrors] = useState<Partial<Record<keyof ClientDetailsValues, string>>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const before = detailsOf(d);
  const v = { ...before, ...edits };
  const now = clientDetailsPatch(before, v);
  const dirty = Object.keys(now.patch).length > 0 || Object.keys(now.errors).length > 0;

  const set = (k: keyof ClientDetailsValues, value: string) => {
    setEdits((e) => ({ ...e, [k]: value }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  async function save() {
    if (!workspaceId) return;
    if (Object.keys(now.errors).length > 0) {
      setErrors(now.errors);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      await ds.updateClient(workspaceId, d.client.id, now.patch);
      await refresh();
      setEdits({});
      toast('Dati del cliente salvati.', 'ok');
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Non sono riuscito a salvare. Riprova.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <PanelHeader title="Dati del cliente" />
      <form
        ref={form}
        noValidate
        className="grid grid-cols-1 gap-4 p-4 @2xl:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Nome" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={v.name}
              maxLength={120}
              autoComplete="off"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              onChange={(e) => set('name', e.target.value)}
              className="max-md:h-11"
            />
          )}
        </Field>
        <Field label="Sito" error={errors.website}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="url"
              inputMode="url"
              value={v.website}
              autoComplete="off"
              placeholder="www.pizzeria-ancora.it"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              onChange={(e) => set('website', e.target.value)}
              className="max-md:h-11"
            />
          )}
        </Field>
        <Field label="Settore">
          {({ id }) => (
            <Select
              id={id}
              value={v.sectorId}
              disabled={!sectors.data}
              onChange={(e) => set('sectorId', e.target.value)}
              className="max-md:h-11"
            >
              <SectorOptions sectors={sectors.data ?? []} />
            </Select>
          )}
        </Field>
        <Field
          label="Stato"
          hint={
            v.status === 'paused'
              ? 'In pausa gli agenti non partono da soli agli orari previsti. A mano puoi sempre lanciarli.'
              : undefined
          }
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              value={v.status}
              aria-describedby={describedBy}
              onChange={(e) => set('status', e.target.value)}
              className="max-md:h-11"
            >
              {Object.entries(CLIENT_STATUS_LABEL)
                .filter(([k]) => k !== 'archived' || before.status === 'archived')
                .map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <div className="@2xl:col-span-2">
          <Field label="Note" error={errors.notes} hint="Cosa fa, a chi si rivolge, cosa vuole ottenere.">
            {({ id, describedBy, invalid }) => (
              <Textarea
                id={id}
                value={v.notes}
                rows={3}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                onChange={(e) => set('notes', e.target.value)}
              />
            )}
          </Field>
        </div>
        <div className="flex flex-col gap-2 @2xl:col-span-2">
          {failed ? (
            <p role="alert" className="text-sm text-bad">
              {failed}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="submit" variant="primary" disabled={busy || !dirty} className="max-md:min-h-11">
              {busy ? <WorkOrb /> : null}
              {busy ? 'Salvo…' : 'Salva i dati'}
            </Button>
            {dirty && !busy ? <span className="text-xs text-warn">Modifiche non salvate</span> : null}
          </div>
        </div>
      </form>
    </Panel>
  );
}
