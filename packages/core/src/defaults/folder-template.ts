import type { FolderTemplate } from '../contracts/drive.ts';

/**
 * Template delle sottocartelle Drive di ogni cliente (PROMPT-FASE1, Step 4).
 * Aggiunte rispetto allo Step 4: "06_Report/Briefing" (Step 6), "04_Social/Piani editoriali", "04_Social/Contenuti" e
 * "04_Social/Reel" (flusso social).
 */
export const DEFAULT_FOLDER_TEMPLATE: FolderTemplate = {
  version: 1,
  folders: [
    {
      name: '01_Materiali cliente',
      description: 'Logo, foto, video, documenti caricati dal cliente o dal team',
    },
    { name: '02_Brand', description: 'Brand book, palette, font, tono di voce' },
    {
      name: '03_Marketing',
      children: [
        { name: 'Strategie' },
        { name: 'Ads Meta', description: 'Copy, brief, creatività per campagna e data' },
        { name: 'Analisi concorrenza' },
      ],
    },
    {
      name: '04_Social',
      description: 'Piani editoriali, post, visual',
      children: [
        { name: 'Piani editoriali', description: 'Una sottocartella AAAA-MM per piano' },
        { name: 'Contenuti', description: 'Immagini e foto pronte dei post, una sottocartella AAAA-MM' },
        { name: 'Reel', description: 'Clip e reel montati, una sottocartella AAAA-MM' },
      ],
    },
    { name: '05_Sito e SEO' },
    {
      name: '06_Report',
      description: 'Report mensili e briefing, AAAA-MM',
      children: [{ name: 'Briefing' }],
    },
    { name: '07_Preventivi e fatture' },
    { name: '08_Audio e voce' },
    { name: '99_Archivio' },
  ],
};
