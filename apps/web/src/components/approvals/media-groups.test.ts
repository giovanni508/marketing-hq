import type { MediaItem } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { groupMedia } from './media-groups';

const image = (variant: string, w: number, h: number, prompt: string): MediaItem => ({
  id: `${variant}_${w}x${h}`,
  label: `${variant}, ${w}×${h}`,
  kind: 'image',
  model: 'nano-banana-2',
  prompt,
  size: { width: w, height: h },
  seconds: null,
  startImage: null,
});

describe('cosa si genera, detto a chi paga', () => {
  it('unisce i formati con lo stesso prompt e tiene separati quelli diversi', () => {
    const g = groupMedia([
      image('V1', 1080, 1350, 'sala'),
      image('V1', 1080, 1920, 'sala'),
      image('V2', 1080, 1350, 'corso'),
      image('V2', 1080, 1920, 'corso, più spazio in alto'),
    ]);
    expect(g.map((x) => [x.title, x.sizes, x.prompt])).toEqual([
      ['V1', '1080×1350 e 1080×1920', 'sala'],
      ['V2', '1080×1350', 'corso'],
      ['V2', '1080×1920', 'corso, più spazio in alto'],
    ]);
    expect(g[0]?.how).toBe('con nano-banana-2');
  });

  it('di una clip dice anche quanto dura', () => {
    const clip: MediaItem = {
      ...image('x', 1080, 1920, 'una sala'),
      id: 'clip-1',
      label: 'clip 1 (scene 1, 2)',
      kind: 'video',
      model: 'wan2.2-text-to-video',
      seconds: 5,
    };
    expect(groupMedia([clip])[0]).toMatchObject({
      title: 'clip 1 (scene 1, 2)',
      sizes: '1080×1920',
      how: '5 secondi, con wan2.2-text-to-video',
    });
  });
});
