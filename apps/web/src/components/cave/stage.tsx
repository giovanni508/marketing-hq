'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import {
  Component,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type Bubble, useChatBubbles } from '@/components/chat/use-chat';
import { useQuery } from '@/data/provider';
import type { Topic } from '@/data/source';
import type { AgentStation, CaveSnapshot, WallMetrics } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { useMediaQuery } from '@/lib/hooks';
import { useEntrance } from '../ingresso/ingresso';
import { useToast } from '../toast';
import { CaveStill } from './cave-still';
import { NO_INSETS, type StageInsets, sceneOf } from './stage-geometry';
import {
  type CaveMode,
  type CaveReason,
  type Quality,
  type QualityPref,
  useCaveMode,
  useCaveQuality,
} from './use-cave-mode';

/**
 * Il palco: la Caverna sta sempre dietro a tutto, a tutto schermo, e non si smonta mai passando da una schermata
 * all'altra. Qui vivono la sua unica lettura dei dati, l'eroe scelto, il livello di qualità e la scelta 2D/3D.
 */
const CaveScene = dynamic(() => import('./cave-scene'), { ssr: false });

const OPEN_TOPICS: Topic[] = ['agents', 'presence', 'activity', 'drafts', 'wall', 'connectors'];
/** Con una scheda davanti la scena è ferma: niente riletture a ogni battito di presenza. */
const COVERED_TOPICS: Topic[] = [];
/** La nebbia ha finito di salire: da qui la scena può fermarsi. */
const COVER_MS = 750;
/** Se si entra da un'altra pagina, la scena si prepara quando il resto si è calmato. */
const IDLE_MS = 3500;

interface Stage {
  snap: CaveSnapshot | undefined;
  error: Error | null;
  reload: () => void;
  /** Postazioni con i fumetti della chat (chi ha appena scritto sta parlando). */
  stations: AgentStation[];
  bubbles: Record<string, Bubble>;
  selected: string | null;
  select: (slug: string | null) => void;
  /** null finché non si è deciso (primo istante). */
  mode: CaveMode | null;
  reason: CaveReason | null;
  chooseMode: (m: CaveMode) => void;
  quality: Quality;
  qualityPref: QualityPref;
  chooseQuality: (q: QualityPref) => void;
  /** Da mettere sul riquadro lasciato libero da barre e schede: la scena si centra lì. */
  freeArea: (el: HTMLElement | null) => void;
}
interface StageInner extends Stage {
  insets: StageInsets;
  declineQuality: () => boolean;
  fallback: (r: CaveReason) => void;
  forced: boolean;
}

const Ctx = createContext<StageInner | null>(null);

export function useStage(): Stage {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStage fuori da CaveStageProvider');
  return s;
}

/** Stesso contenuto = stesso oggetto: gli schermi della scena si ridisegnano solo quando cambia davvero qualcosa. */
function useStable<T>(value: T): T {
  const kept = useRef<{ json: string; value: T } | null>(null);
  return useMemo(() => {
    const json = JSON.stringify(value) ?? '';
    if (kept.current?.json !== json) kept.current = { json, value };
    return kept.current.value;
  }, [value]);
}

export function CaveStageProvider({ children }: { children: ReactNode }) {
  const { workspaceId, clientId } = useApp();
  const pathname = usePathname();
  const covered = sceneOf(pathname).view === 'coperta';
  const { state: modeState, choose: chooseMode, fallback } = useCaveMode();
  const q3d = useCaveQuality();
  // con una scheda davanti i fumetti non si vedono: niente riletture a ogni messaggio
  const bubbles = useChatBubbles(covered ? null : workspaceId);
  const [selected, select] = useState<string | null>(null);
  const q = useQuery(
    workspaceId,
    covered ? COVERED_TOPICS : OPEN_TOPICS,
    (d) => d.getCave(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const snap = useStable(q.data);
  const reloadNow = useRef(q.reload);
  reloadNow.current = q.reload;
  const reload = useCallback(() => reloadNow.current(), []);

  // uscendo dalla Caverna la camera torna alla vista d'insieme
  const open = sceneOf(pathname).view === 'aperta';
  useEffect(() => {
    if (!open) select(null);
  }, [open]);

  // mentre il fumetto è visibile l'eroe parla (clip `talking`); errori e festeggiamenti restano
  const stations = useMemo<AgentStation[]>(
    () =>
      (snap?.stations ?? []).map((s) =>
        bubbles[s.entry.slug] &&
        s.available &&
        (s.state === 'idle' || s.state === 'waiting' || s.state === 'working')
          ? { ...s, state: 'talking' as const }
          : s,
      ),
    [snap, bubbles],
  );

  const { insets, freeArea } = useFreeArea();
  const { decline, choose: chooseQuality, quality, pref } = q3d;
  const value = useMemo<StageInner>(
    () => ({
      snap,
      error: q.error,
      reload,
      stations,
      bubbles,
      selected,
      select,
      mode: modeState?.mode ?? null,
      reason: modeState?.reason ?? null,
      forced: modeState?.forced ?? false,
      chooseMode,
      fallback,
      quality,
      qualityPref: pref,
      chooseQuality,
      declineQuality: decline,
      freeArea,
      insets,
    }),
    [
      snap,
      q.error,
      reload,
      stations,
      bubbles,
      selected,
      modeState,
      chooseMode,
      fallback,
      quality,
      pref,
      chooseQuality,
      decline,
      freeArea,
      insets,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Misura il riquadro libero (quello con `freeArea`) e ne ricava quanto coprono barre e schede sui quattro lati. */
function useFreeArea() {
  const [insets, setInsets] = useState<StageInsets>(NO_INSETS);
  const el = useRef<HTMLElement | null>(null);
  const ro = useRef<ResizeObserver | null>(null);
  const measure = useCallback(() => {
    if (!el.current) return;
    const r = el.current.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) return;
    const next = {
      top: Math.round(r.top),
      left: Math.round(r.left),
      right: Math.round(window.innerWidth - r.right),
      bottom: Math.round(window.innerHeight - r.bottom),
    };
    setInsets((p) =>
      p.top === next.top && p.left === next.left && p.right === next.right && p.bottom === next.bottom
        ? p
        : next,
    );
  }, []);
  const freeArea = useCallback(
    (node: HTMLElement | null) => {
      ro.current?.disconnect();
      el.current = node;
      if (!node) return;
      measure();
      ro.current = new ResizeObserver(measure);
      ro.current.observe(node);
    },
    [measure],
  );
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      ro.current?.disconnect();
    };
  }, [measure]);
  return { insets, freeArea };
}

/** Se la scena si rompe resta il fermo immagine: l'app non deve cadere con lei. */
class StageBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const NO_WALL: WallMetrics = {
  adsSpendTodayEur: 0,
  adsSpendDeltaPct: 0,
  newLeads: 0,
  leadsDelta: 0,
  reviews: { newCount: 0, average: 0, negative: 0 },
  aiCostTodayEur: 0,
  connectors: { green: 0, yellow: 0, red: 0, grey: 0 },
} as WallMetrics;
const NONE: string[] = [];

export function CaveStage() {
  const s = useContext(Ctx) as StageInner;
  const toast = useToast();
  const { view, agent } = sceneOf(usePathname());
  const covered = view === 'coperta';
  const phone = useMediaQuery('(max-width: 767px)');
  const wants3d = s.mode === '3d' && !phone;
  const [mounted, setMounted] = useState(false);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);

  // si monta subito se la Caverna si vede; altrimenti quando la pagina si è calmata (e mai con il risparmio dati)
  useEffect(() => {
    if (!wants3d || mounted) return;
    if (!covered) {
      setMounted(true);
      return;
    }
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return;
    const t = setTimeout(() => setMounted(true), IDLE_MS);
    return () => clearTimeout(t);
  }, [wants3d, covered, mounted]);

  // la scena si ferma solo quando la nebbia l'ha coperta del tutto
  useEffect(() => {
    if (!covered) {
      setSettled(false);
      return;
    }
    const t = setTimeout(() => setSettled(true), COVER_MS);
    return () => clearTimeout(t);
  }, [covered]);

  const { fallback, declineQuality, forced, qualityPref, select } = s;
  const onLost = useCallback(() => fallback('perso'), [fallback]);
  const onError = useCallback(() => fallback('scena'), [fallback]);
  const onReady = useCallback(() => setReady(true), []);
  const onSlow = useCallback(() => {
    fallback('lento');
    toast('Il 3D andava a scatti: sono passato alla vista ferma.', 'info');
  }, [fallback, toast]);
  const show3d = wants3d && mounted && s.stations.length > 0;

  // le porte dell'ingresso aspettano la squadra e la scena; se si vede altro (o la scena non serve) si apre subito
  const { passed } = useEntrance();
  const teamHere = covered || s.snap != null || s.error != null;
  const roomLit = covered || (s.mode != null && (!wants3d || ready || (teamHere && s.stations.length === 0)));
  useEffect(() => {
    if (teamHere) passed('squadra');
    if (roomLit) passed('caverna');
  }, [teamHere, roomLit, passed]);

  return (
    <div
      aria-hidden={view !== 'aperta' || undefined}
      data-scene={view}
      className="fixed left-0 top-0 z-0 h-dvh w-screen overflow-hidden bg-cave"
    >
      <CaveStill
        priority
        className={show3d && ready ? 'opacity-0 transition-opacity delay-300 duration-700' : 'opacity-100'}
      />
      {show3d ? (
        <div
          className="absolute inset-0 transition-opacity duration-700 ease-out-quart"
          style={{ opacity: ready ? 1 : 0, pointerEvents: view === 'aperta' ? 'auto' : 'none' }}
        >
          <StageBoundary onError={onError}>
            <CaveScene
              stations={s.stations}
              bubbles={covered ? undefined : s.bubbles}
              offForClient={s.snap?.offForClient ?? NONE}
              approvals={s.snap?.approvalsForMe ?? 0}
              selected={view === 'agente' ? agent : view === 'aperta' ? s.selected : null}
              onSelect={select}
              wall={s.snap?.wall ?? NO_WALL}
              quality={s.quality}
              insets={s.insets}
              interactive={view === 'aperta'}
              running={!covered || !settled || !ready}
              onDecline={qualityPref === 'auto' ? declineQuality : undefined}
              onSlow={forced || qualityPref !== 'auto' ? undefined : onSlow}
              onLost={onLost}
              onError={onError}
              onReady={onReady}
            />
          </StageBoundary>
        </div>
      ) : null}
      {/* La nebbia: un'immagine piccola già sfocata. Una sfocatura vera sulla scena viva si ricalcolerebbe di continuo.
          Non prende clic: anche trasparente sta sopra alla scena, e gli eroi non si potrebbero scegliere */}
      <div
        className="cave-fog pointer-events-none absolute inset-0 transition-opacity duration-500 ease-out-quart"
        style={{ opacity: covered || phone ? 1 : 0 }}
      />
    </div>
  );
}
