'use client';

import {
  AGENT_CATALOG,
  SALARY_SOURCE,
  SENIOR_SALARIES,
  salaryOf,
  teamSalaryEur,
  type WorkspaceSettings,
} from '@hq/core/browser';
import { Button, Input, Panel, PanelHeader } from '@hq/ui';
import { CaretDown } from '@phosphor-icons/react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { useArrival } from '@/components/use-arrival';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { eur } from '@/lib/fmt';
import { parseEuro, type SalaryDraft, salariesFrom } from '@/lib/stipendi';

const nameOf = (slug: string) => AGENT_CATALOG.find((a) => a.slug === slug);

type Saved = Pick<WorkspaceSettings, 'agentSalaries' | 'claudeMonthlyEur'>;

/** Team → Agenzia: gli stipendi finti degli agenti (decisione 583). Piccolo e chiuso: si apre per cambiarli. */
export function SalariesPanel({
  settings,
  onChanged,
}: {
  settings: Saved;
  onChanged: () => Promise<boolean>;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  return (
    <SalariesPanelView
      settings={settings}
      onSave={async (patch) => {
        if (!workspaceId) return false;
        try {
          await ds.updateSettings(workspaceId, patch);
          toast('Stipendi salvati.', 'ok');
          return await onChanged();
        } catch (e) {
          toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
          return false;
        }
      }}
    />
  );
}

export function SalariesPanelView({
  settings,
  onSave,
}: {
  settings: Saved;
  onSave: (patch: Saved) => Promise<boolean>;
}) {
  // si tengono solo i campi toccati: gli altri seguono quello che c'è salvato
  const [draft, setDraft] = useState<SalaryDraft>({});
  const [claude, setClaude] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const box = useArrival('stipendi', true);
  const saved = settings.agentSalaries;
  const custom = Object.keys(saved).length > 0;

  async function save(reset = false) {
    const next = reset ? { salaries: {}, wrong: [] } : salariesFrom(draft, saved);
    const plan = claude === null ? settings.claudeMonthlyEur : parseEuro(claude, 100_000);
    const bad = [...next.wrong, ...(plan === undefined ? ['claude'] : [])];
    setWrong(bad);
    if (bad[0]) {
      document.getElementById(`stipendio-${bad[0]}`)?.focus();
      return;
    }
    setBusy(true);
    const ok = await onSave({ agentSalaries: next.salaries, claudeMonthlyEur: plan ?? null });
    setBusy(false);
    if (!ok) return;
    setDraft({});
    setClaude(null);
  }

  return (
    <Panel ref={box} id="stipendi" tabIndex={-1} className="scroll-mt-4 outline-none">
      <PanelHeader title="Stipendi finti" />
      <div className="flex flex-col gap-1 p-4 text-sm">
        <p className="max-w-[64ch]">
          Una squadra di persone senior al posto dei {SENIOR_SALARIES.length} agenti costerebbe{' '}
          <strong className="num">{eur(teamSalaryEur(saved))}</strong> al mese.
        </p>
        <p className="max-w-[64ch] text-text-dim">
          Nessuno viene pagato: servono solo a calcolare il risparmio nella pagina Costi.
        </p>
        <details className="group mt-1">
          <summary className="flex min-h-11 w-fit cursor-pointer select-none items-center gap-2 text-text-dim hover:text-text">
            <CaretDown
              size={13}
              aria-hidden
              className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
            />
            Vedi e cambia gli stipendi
          </summary>
          <form
            noValidate
            className="@container mt-1 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <ul className="grid grid-cols-1 gap-x-8 @xl:grid-cols-2 @4xl:grid-cols-3">
              {SENIOR_SALARIES.map((s) => (
                <Row
                  key={s.slug}
                  id={s.slug}
                  title={nameOf(s.slug)?.hero.name ?? s.slug}
                  detail={`${s.job}${s.estimated ? ' (stima)' : ''}`}
                  label={`Stipendio al mese di ${nameOf(s.slug)?.hero.name ?? s.slug}, ${s.job}`}
                  placeholder={String(salaryOf(s.slug))}
                  value={draft[s.slug] ?? String(salaryOf(s.slug, saved))}
                  invalid={wrong.includes(s.slug)}
                  onChange={(v) => {
                    setDraft((d) => ({ ...d, [s.slug]: v }));
                    setWrong((w) => w.filter((x) => x !== s.slug));
                  }}
                />
              ))}
              <Row
                id="claude"
                title="Abbonamenti Claude"
                detail="Quanto pagate voi al mese: si toglie dal risparmio"
                label="Costo al mese degli abbonamenti Claude"
                placeholder="0"
                value={
                  claude ?? (settings.claudeMonthlyEur === null ? '' : String(settings.claudeMonthlyEur))
                }
                invalid={wrong.includes('claude')}
                onChange={(v) => {
                  setClaude(v);
                  setWrong((w) => w.filter((x) => x !== 'claude'));
                }}
              />
            </ul>
            {wrong.length > 0 ? (
              <p role="alert" className="text-bad-text">
                Controlla {wrong.length === 1 ? 'il campo segnato' : 'i campi segnati'}: serve una cifra in
                euro, ad esempio 4.200.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" disabled={busy} className="max-md:h-11">
                {busy ? <WorkOrb /> : null}
                {busy ? 'Salvo…' : 'Salva gli stipendi'}
              </Button>
              {custom ? (
                <Button disabled={busy} onClick={() => void save(true)} className="max-md:h-11">
                  Torna alle cifre di partenza
                </Button>
              ) : null}
            </div>
            <p className="max-w-[72ch] text-xs text-text-dim">
              Lordo al mese, un dodicesimo dell&rsquo;annuo, senza i contributi a carico dell&rsquo;azienda:
              una persona vera costa di più. Cifre di partenza per chi ha più di 10 anni di esperienza, da{' '}
              <a
                href={SALARY_SOURCE.url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-text underline underline-offset-4"
              >
                {SALARY_SOURCE.label}
              </a>
              .
            </p>
          </form>
        </details>
      </div>
    </Panel>
  );
}

function Row({
  id,
  title,
  detail,
  label,
  value,
  placeholder,
  invalid,
  onChange,
}: {
  id: string;
  title: string;
  detail: string;
  label: string;
  value: string;
  placeholder: string;
  invalid: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <li className="flex items-center gap-3 border-t border-line/60 py-1.5">
      <label htmlFor={`stipendio-${id}`} className="min-w-0 flex-1">
        <span className="sr-only">{label}</span>
        <span aria-hidden className="block font-medium">
          {title}
        </span>
        <span aria-hidden className="block text-xs text-text-dim [overflow-wrap:anywhere]">
          {detail}
        </span>
      </label>
      <Input
        id={`stipendio-${id}`}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        aria-invalid={invalid}
        onChange={(e) => onChange(e.target.value)}
        className="num h-9 w-24 shrink-0 text-right max-md:h-11"
      />
      <span aria-hidden className="text-text-dim">
        €
      </span>
    </li>
  );
}
