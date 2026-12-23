'use client';

import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from '@/lib/hooks';
import { usePlayPref } from '../cave/play/prefs';
import { sceneOf } from '../cave/stage-geometry';
import { Porte } from './porte';
import {
  BEAT,
  DRESS_MAX_MS,
  type Phase,
  paceOf,
  STEPS,
  type Step,
  stepsDone,
  WAIT_LONG_MS,
  WAIT_MAX_MS,
} from './regia';

/** In questa finestra del browser le porte si sono già aperte: da qui in poi l'ingresso è svelto. */
const SEEN_KEY = 'hq.ingresso';

interface Entrance {
  /** Un passo del caricamento è finito: il suo catenaccio può rientrare. */
  passed: (s: Step) => void;
  /** Le porte non ci sono più: si è dentro. */
  inside: boolean;
}
const Ctx = createContext<Entrance>({ passed: () => {}, inside: true });
export const useEntrance = () => useContext(Ctx);

/**
 * L'ingresso nella Caverna: le porte di ferro stanno davanti a tutto finché account, agenzia, squadra e scena non sono
 * pronti, poi si aprono. L'app si costruisce dietro, quindi chi entra la trova già accesa.
 */
export function Ingresso({
  person,
  agency,
  children,
}: {
  /** Si sa chi è. */
  person: boolean;
  /** Si sa in quale agenzia lavora. */
  agency: boolean;
  children: ReactNode;
}) {
  const cave = sceneOf(usePathname()).view === 'aperta';
  const reduced = useReducedMotion();
  const [wanted] = usePlayPref('porte');
  const [done, setDone] = useState<ReadonlySet<Step>>(() => new Set());
  const [released, setReleased] = useState(0);
  const [phase, setPhase] = useState<Phase>('chiusa');
  const [seen, setSeen] = useState<boolean | null>(null);
  const [dressed, setDressed] = useState(false);
  const [long, setLong] = useState(false);
  const pace = paceOf({ reduced, wanted, seen: seen ?? false, cave });
  const shut = phase === 'chiusa' || phase === 'sblocca';

  const passed = useCallback((s: Step) => setDone((d) => (d.has(s) ? d : new Set(d).add(s))), []);
  const passAll = useCallback(() => setDone(new Set(STEPS)), []);
  const onDressed = useCallback(() => setDressed(true), []);
  useEffect(() => {
    if (person) passed('persona');
    if (agency) passed('agenzia');
  }, [person, agency, passed]);

  useEffect(() => {
    try {
      setSeen(window.sessionStorage.getItem(SEEN_KEY) === '1');
    } catch {
      setSeen(false);
    }
  }, []);

  // le porte si vestono prima di muoversi; con una rete lenta non si aspettano per sempre
  useEffect(() => {
    const t = setTimeout(() => setDressed(true), DRESS_MAX_MS[pace]);
    return () => clearTimeout(t);
  }, [pace]);

  // si sa in che agenzia si entra: il resto può arrivare anche dopo
  useEffect(() => {
    if (!agency) return;
    const a = setTimeout(() => setLong(true), WAIT_LONG_MS);
    const b = setTimeout(passAll, WAIT_MAX_MS);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [agency, passAll]);

  // un catenaccio alla volta, mai prima che il suo passo sia finito davvero
  const ready = stepsDone(done);
  useEffect(() => {
    if (phase !== 'chiusa' || seen === null || !dressed) return;
    if (released === STEPS.length) {
      setPhase(BEAT[pace].wheel > 0 ? 'sblocca' : 'apre');
      return;
    }
    if (released >= ready) return;
    const t = setTimeout(() => setReleased((n) => n + 1), BEAT[pace].bolt);
    return () => clearTimeout(t);
  }, [phase, seen, dressed, released, ready, pace]);

  useEffect(() => {
    if (phase !== 'sblocca' && phase !== 'apre') return;
    if (phase === 'apre')
      try {
        window.sessionStorage.setItem(SEEN_KEY, '1');
      } catch {
        /* la prossima volta si rivede intero */
      }
    const t = setTimeout(
      () => setPhase(phase === 'sblocca' ? 'apre' : 'aperta'),
      phase === 'sblocca' ? BEAT[pace].wheel : BEAT[pace].open,
    );
    return () => clearTimeout(t);
  }, [phase, pace]);

  // un clic o un tasto: chi ha fretta entra svelto
  useEffect(() => {
    if (!shut) return;
    const hurry = () => setSeen(true);
    window.addEventListener('pointerdown', hurry);
    window.addEventListener('keydown', hurry);
    return () => {
      window.removeEventListener('pointerdown', hurry);
      window.removeEventListener('keydown', hurry);
    };
  }, [shut]);

  useEffect(() => {
    if (phase !== 'aperta') return;
    // mentre si entrava la scena era in movimento: chi l'ha misurata in quel momento la rimisura ferma
    window.dispatchEvent(new Event('resize'));
    if (document.activeElement === document.body)
      document.getElementById('contenuto')?.focus({ preventScroll: true });
  }, [phase]);

  const value = useMemo(() => ({ passed, inside: phase === 'aperta' }), [passed, phase]);
  return (
    <Ctx.Provider value={value}>
      {/* dietro alle porte chiuse non si clicca e non si legge */}
      <div data-ingresso={phase} data-passo={pace} inert={shut}>
        {children}
      </div>
      {phase === 'aperta' ? null : (
        <Porte
          released={released}
          phase={phase}
          pace={pace}
          onDressed={onDressed}
          onEnter={long ? passAll : undefined}
        />
      )}
    </Ctx.Provider>
  );
}
