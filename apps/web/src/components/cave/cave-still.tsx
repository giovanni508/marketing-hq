import { cn } from '@hq/ui';

/**
 * Fermo immagine della Caverna, a tutto schermo. È ciò che si vede prima che la scena 3D sia pronta, quando la vista
 * 3D è spenta, sul telefono e nelle pagine prima dell'accesso. È disegnato dallo stesso modello della scena.
 */
export function CaveStill({ className, priority }: { className?: string; priority?: boolean }) {
  return (
    <picture aria-hidden className={cn('pointer-events-none absolute inset-0 block', className)}>
      <source media="(max-width: 767px)" srcSet="/images/cave_fallback_mobile.avif" type="image/avif" />
      <source media="(max-width: 767px)" srcSet="/images/cave_fallback_mobile.webp" type="image/webp" />
      <source srcSet="/images/cave_fallback_desktop.avif" type="image/avif" />
      <source srcSet="/images/cave_fallback_desktop.webp" type="image/webp" />
      <img
        src="/images/cave_fallback_desktop.png"
        alt=""
        decoding="async"
        fetchPriority={priority ? 'high' : 'auto'}
        className="h-full w-full object-cover"
      />
    </picture>
  );
}
