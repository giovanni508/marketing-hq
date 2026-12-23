import type { JsonObject } from '../contracts/index.ts';

/**
 * Modelli di MuAPI che HQ sa usare da solo dopo l'ok (decisione 554): i campi di ognuno vengono dal suo schema, letto con
 * `muapi run <modello> -h`. Un modello che non è qui non si genera in automatico: la spesa si fa a mano. I prezzi stanno
 * nel listino di `@hq/costs`, con lo stesso nome.
 */
export type MediaKind = 'image' | 'video';

export interface MediaSize {
  width: number;
  height: number;
}

export interface MediaModel {
  kind: MediaKind;
  /** Rapporti ammessi dal modello; `null` = accetta larghezza e altezza. */
  ratios: readonly string[] | null;
  /** Parte da un'immagine (foto del cliente, primo fotogramma) o la rifiuta. */
  startImage: 'required' | 'none';
  /** Durate ammesse di un video, in secondi; vuoto = la decide il modello. */
  seconds?: readonly number[];
  body(i: MediaBodyInput): JsonObject;
}

export interface MediaBodyInput {
  prompt: string;
  /** Rapporto scelto tra quelli del modello ("4:5"). */
  ratio: string;
  size: MediaSize;
  seconds: number | null;
  /** Indirizzo dell'immagine di partenza già caricata sul servizio. */
  imageUrl: string | null;
}

const KONTEXT = ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', '16:21'];
const SEEDREAM = ['9:16', '16:9', '1:1', '4:3', '3:4', '2:3', '3:2', '21:9'];
const NANO = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
const VIDEO = ['9:16', '16:9', '1:1'];

const kontext: MediaModel = {
  kind: 'image',
  ratios: KONTEXT,
  startImage: 'none',
  body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, num_images: 1 }),
};
const seedreamQuality: MediaModel = {
  kind: 'image',
  ratios: SEEDREAM,
  startImage: 'none',
  body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, quality: 'high' }),
};
const klingI2v: MediaModel = {
  kind: 'video',
  ratios: VIDEO,
  startImage: 'required',
  seconds: [5, 10],
  body: (i) => ({
    prompt: i.prompt,
    image_url: i.imageUrl,
    aspect_ratio: i.ratio,
    duration: i.seconds ?? 5,
  }),
};
/** Il lato accettato da Hunyuan è un multiplo di 16. */
const up16 = (n: number) => Math.ceil(n / 16) * 16;

export const MEDIA_MODELS: Readonly<Record<string, MediaModel>> = {
  'nano-banana-2': {
    kind: 'image',
    ratios: NANO,
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, resolution: '2k', output_format: 'png' }),
  },
  'nano-banana-2-edit': {
    kind: 'image',
    ratios: NANO,
    startImage: 'required',
    body: (i) => ({
      prompt: i.prompt,
      images_list: [i.imageUrl],
      aspect_ratio: i.ratio,
      resolution: '2k',
      output_format: 'png',
    }),
  },
  'gpt-image-2-text-to-image': {
    kind: 'image',
    ratios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, quality: 'high', resolution: '2K' }),
  },
  'ideogram-v3-t2i': {
    kind: 'image',
    ratios: ['9:16', '16:9', '1:1', '4:3', '3:4'],
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, num_images: 1 }),
  },
  'flux-kontext-dev-t2i': kontext,
  'flux-kontext-pro-t2i': kontext,
  'flux-kontext-max-t2i': kontext,
  'flux-kontext-pro-i2i': {
    kind: 'image',
    ratios: KONTEXT,
    startImage: 'required',
    body: (i) => ({ prompt: i.prompt, images_list: [i.imageUrl], aspect_ratio: i.ratio, num_images: 1 }),
  },
  'bytedance-seedream-v4': {
    kind: 'image',
    ratios: SEEDREAM,
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, num_images: 1, resolution: '2K' }),
  },
  'bytedance-seedream-v4.5': seedreamQuality,
  'seedream-5.0': seedreamQuality,
  'hunyuan-image-3.0': {
    kind: 'image',
    ratios: null,
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, width: up16(i.size.width), height: up16(i.size.height) }),
  },
  'kling-v2.1-standard-i2v': klingI2v,
  'kling-v2.1-pro-i2v': klingI2v,
  'kling-v2.1-master-t2v': {
    kind: 'video',
    ratios: VIDEO,
    startImage: 'none',
    seconds: [5, 10],
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, duration: i.seconds ?? 5 }),
  },
  'wan2.2-text-to-video': {
    kind: 'video',
    ratios: ['9:16', '16:9'],
    startImage: 'none',
    seconds: [5, 8],
    body: (i) => ({
      prompt: i.prompt,
      aspect_ratio: i.ratio,
      duration: i.seconds ?? 5,
      resolution: '720p',
    }),
  },
  'wan2.2-5b-fast-t2v': {
    kind: 'video',
    ratios: VIDEO,
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio, resolution: '720p' }),
  },
  'hunyuan-text-to-video': {
    kind: 'video',
    ratios: VIDEO,
    startImage: 'none',
    body: (i) => ({ prompt: i.prompt, aspect_ratio: i.ratio }),
  },
};

export const mediaModel = (name: string): MediaModel | null =>
  Object.hasOwn(MEDIA_MODELS, name) ? (MEDIA_MODELS[name] as MediaModel) : null;

/** Nomi dei modelli di un tipo, per i messaggi all'agente. */
export const mediaModelNames = (kind: MediaKind): string[] =>
  Object.keys(MEDIA_MODELS).filter((m) => MEDIA_MODELS[m]?.kind === kind);

const ratioValue = (ratio: string): number => {
  const [w, h] = ratio.split(':').map(Number);
  return (w ?? 1) / (h ?? 1);
};

/** Il rapporto del modello più vicino al formato: dove non è lo stesso, poi si ritaglia. */
export function nearestRatio(model: MediaModel, size: MediaSize): string {
  const want = size.width / size.height;
  const distance = (r: string) => Math.abs(Math.log(ratioValue(r) / want));
  return [...(model.ratios ?? ['1:1'])].sort((a, b) => distance(a) - distance(b))[0] as string;
}
