'use client';

import { Panel, PanelHeader } from '@hq/ui';
import { useEffect, useState } from 'react';
import { chooseDataMode, DATA_MODE_KEY, type DataMode } from '@/data/provider';
import { publicSupabase } from '@/data/public-config';

const OPTIONS: { value: DataMode; label: string; help: string }[] = [
  {
    value: 'backend',
    label: 'Backend simulato',
    help: 'Database PGlite persistito su disco, Claude e GHL finti, coda e worker sul server. Le RLS valgono davvero.',
  },
  {
    value: 'fixture',
    label: 'Dati finti nel browser',
    help: 'Le fixture di sempre: tutto in memoria, niente server, si azzera a ogni ricarica.',
  },
];

/** Interruttore tra `BackendDataSource` e `FixtureDataSource` (vale anche `NEXT_PUBLIC_HQ_DATA` e `?dati=`). */
export function DataSourcePanel() {
  const [mode, setMode] = useState<DataMode | null>(null);
  useEffect(() => setMode(chooseDataMode()), []);
  // in produzione (Supabase configurato) la sorgente è una sola: il pannello non c'è (decisione 220)
  if (publicSupabase()) return null;

  function pick(value: DataMode) {
    try {
      window.localStorage.setItem(DATA_MODE_KEY, value);
    } catch {
      /* storage non disponibile: resta il default */
    }
    // la sessione vive nella sorgente scelta: dopo il cambio si rientra dalla pagina di accesso
    window.location.assign('/login');
  }

  return (
    <Panel>
      <PanelHeader title="Sorgente dei dati" />
      <fieldset className="flex flex-col gap-2.5 p-4">
        <legend className="sr-only">Sorgente dei dati</legend>
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-start gap-3 rounded-ctl border border-line bg-surface-2 px-3 py-2.5 has-[:checked]:border-line-strong has-[:checked]:bg-surface-3/80"
          >
            <input
              type="radio"
              name="sorgente-dati"
              value={o.value}
              checked={mode === o.value}
              onChange={() => pick(o.value)}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-semibold">{o.label}</span>
              <span className="block text-xs text-text-dim">{o.help}</span>
            </span>
          </label>
        ))}
        <p className="text-xs text-text-faint">
          Cambiando sorgente si rientra dalla pagina di accesso. Il default è il backend simulato.
        </p>
      </fieldset>
    </Panel>
  );
}
