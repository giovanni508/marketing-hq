'use client';

import { ThinkingOrb } from 'thinking-orbs';

/**
 * Indicatore "al lavoro" della Caverna (thinking-orbs, MIT, Jakub Antalik).
 * Regola di sobrietà: solo dove qualcosa sta davvero succedendo (agente al lavoro, azione in corso).
 * `working` è lo stato generale; a 20 px leggono bene solo working, composing, breathing, shaping.
 */
export function WorkOrb({
  size = 20,
  state = 'working',
  color,
  label,
  className,
}: {
  size?: 20 | 64;
  state?:
    | 'working'
    | 'composing'
    | 'breathing'
    | 'shaping'
    | 'searching'
    | 'weaving'
    | 'solving'
    | 'connecting'
    | 'listening';
  color?: string;
  /** Se assente l'orb è decorativo (il testo accanto dice già cosa succede). */
  label?: string;
  className?: string;
}) {
  return (
    <span className={className} style={{ display: 'inline-flex', width: size, height: size }}>
      <ThinkingOrb
        state={state}
        size={size}
        theme="dark"
        color={color}
        aria-label={label}
        aria-hidden={label ? undefined : true}
      />
    </span>
  );
}
