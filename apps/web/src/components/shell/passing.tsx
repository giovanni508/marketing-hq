'use client';

import { Component, createRef, type ReactNode } from 'react';
import type { Passage } from './deck-stack';

/** Come se ne va la lastra di prima, e se passa davanti o dietro a quella nuova. */
const LEAVE: Partial<Record<Passage, { to: string; ms: number; above: boolean }>> = {
  entra: { to: 'translate3d(0, -27px, 0) scale(0.97)', ms: 280, above: false },
  avanti: { to: 'translate3d(0, 64px, 0) scale(0.985)', ms: 240, above: true },
  lato: { to: 'translate3d(-36px, 0, 0)', ms: 240, above: false },
  stanza: { to: 'translate3d(0, 72px, 0) scale(0.98)', ms: 280, above: true },
};

interface Props {
  /** Quale lastra è sullo schermo: quando cambia, quella di prima se ne va. */
  id: string;
  passage: Passage;
  className?: string;
  /** Ciò che sta sopra alla lastra (le schede dietro). */
  before?: ReactNode;
  children: ReactNode;
}

interface Leaving {
  node: HTMLElement;
  box: DOMRect;
  scroll: number;
}

const plays = () =>
  window.matchMedia('(min-width: 768px)').matches &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Il passaggio da una lastra all'altra. React toglie la schermata di prima nello stesso istante in cui mette quella
 * nuova; qui quel pezzo di pagina, ormai spento, resta ancora un attimo sullo schermo e se ne va con un'animazione.
 *
 * Perché non le View Transition del browser: si accodano invece di interrompersi, bloccano i clic e ritardano la
 * lettura dei dati fino alla fine (decisione 520). Qui un secondo clic a metà strada butta via subito il pezzo vecchio,
 * e la schermata nuova risponde dal primo istante.
 */
export class Passing extends Component<Props, object, Leaving | null> {
  private readonly slot = createRef<HTMLDivElement>();
  private readonly layer = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(prev: Props): Leaving | null {
    if (prev.id === this.props.id || !plays()) return null;
    const node = this.slot.current?.querySelector<HTMLElement>(':scope > [data-lastra]');
    if (!node) return null;
    return {
      node,
      box: node.getBoundingClientRect(),
      scroll: node.querySelector<HTMLElement>('[data-scheda]')?.scrollTop ?? 0,
    };
  }

  override componentDidUpdate(prev: Props, _state: object, leaving: Leaving | null) {
    if (prev.id === this.props.id) return;
    const layer = this.layer.current;
    if (!layer) return;
    // un passaggio interrotto non aspetta il suo turno: il pezzo vecchio sparisce adesso
    layer.replaceChildren();
    const leave = LEAVE[this.props.passage];
    if (!leaving || !leave) return;
    const { node, box, scroll } = leaving;
    const origin = layer.getBoundingClientRect();
    // spento del tutto: niente fuoco, niente clic, niente doppioni di nomi e di iframe con la schermata viva
    node.inert = true;
    node.setAttribute('aria-hidden', 'true');
    node.removeAttribute('data-passaggio');
    node.classList.add('lastra-via');
    for (const el of node.querySelectorAll('iframe')) el.remove();
    for (const el of node.querySelectorAll('[id]')) if (!el.closest('svg')) el.removeAttribute('id');
    for (const el of node.querySelectorAll('input[type="radio"]')) el.removeAttribute('name');
    Object.assign(node.style, {
      position: 'absolute',
      left: `${box.left - origin.left}px`,
      top: `${box.top - origin.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    layer.style.zIndex = leave.above ? '2' : '0';
    layer.append(node);
    const scroller = node.querySelector<HTMLElement>('[data-scheda]');
    if (scroller) scroller.scrollTop = scroll;
    const gone = node.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: leave.to },
      ],
      { duration: leave.ms, easing: 'cubic-bezier(0.4, 0, 0.7, 1)', fill: 'forwards' },
    );
    gone.finished.then(
      () => node.remove(),
      () => node.remove(),
    );
  }

  override render() {
    const { className, before, children } = this.props;
    return (
      <>
        <div ref={this.slot} className={`relative z-[1] ${className ?? ''}`}>
          {before}
          {children}
        </div>
        {/* dopo la lastra viva: chi cerca un elemento nella pagina trova prima quello vero */}
        <div ref={this.layer} aria-hidden className="pointer-events-none absolute inset-0 max-md:hidden" />
      </>
    );
  }
}
