import type { MediaItem } from '@hq/core/browser';

export interface MediaGroup {
  key: string;
  /** «V1», «clip 2 (scena 3)». */
  title: string;
  /** «1080×1350 e 1080×1920». */
  sizes: string;
  /** «con nano-banana-2», «5 secondi, con wan2.2-text-to-video». */
  how: string;
  prompt: string;
  startImage: string | null;
}

/** Le voci da generare, unendo i formati di una stessa variante che hanno lo stesso prompt. */
export function groupMedia(items: readonly MediaItem[]): MediaGroup[] {
  const out: (MediaGroup & { same: string; list: string[] })[] = [];
  for (const it of items) {
    // l'etichetta di un'immagine è «V1, 1080×1350»: il formato si scrive a parte
    const title = it.kind === 'image' ? (it.label.split(', ')[0] ?? it.label) : it.label;
    const same = JSON.stringify([title, it.model, it.prompt, it.startImage, it.seconds]);
    const size = `${it.size.width}×${it.size.height}`;
    const g = out.find((x) => x.same === same);
    if (g) {
      g.list.push(size);
      continue;
    }
    out.push({
      same,
      list: [size],
      key: it.id,
      title,
      sizes: '',
      how: `${it.seconds ? `${it.seconds} secondi, ` : ''}con ${it.model}`,
      prompt: it.prompt,
      startImage: it.startImage,
    });
  }
  return out.map(({ same: _, list, ...g }) => ({
    ...g,
    sizes: list.length > 1 ? `${list.slice(0, -1).join(', ')} e ${list.at(-1)}` : (list[0] ?? ''),
  }));
}
