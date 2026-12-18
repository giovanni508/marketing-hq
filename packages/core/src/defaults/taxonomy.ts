import type { SectorDefinition } from '../contracts/taxonomy.ts';

/** Tassonomia di partenza (docs/ARCHITETTURA.md, "Clienti e settori"). Albero a due livelli. */
export const DEFAULT_TAXONOMY: SectorDefinition[] = [
  {
    slug: 'ristorazione-e-locali',
    name: 'Ristorazione e locali',
    children: [
      { slug: 'bar', name: 'Bar' },
      { slug: 'ristoranti', name: 'Ristoranti' },
      { slug: 'pizzerie', name: 'Pizzerie' },
    ],
  },
  {
    slug: 'salute-e-benessere',
    name: 'Salute e benessere',
    children: [
      { slug: 'fitness', name: 'Fitness' },
      { slug: 'osteopatia', name: 'Osteopatia' },
      { slug: 'estetica', name: 'Estetica' },
    ],
  },
  {
    slug: 'e-commerce',
    name: 'E-commerce',
    children: [
      { slug: 'moda-e-accessori', name: 'Moda e accessori' },
      { slug: 'orologi', name: 'Orologi' },
    ],
  },
  {
    slug: 'servizi-b2b',
    name: 'Servizi B2B',
    children: [
      { slug: 'energia-e-fotovoltaico', name: 'Energia e fotovoltaico' },
      { slug: 'finanza', name: 'Finanza' },
      { slug: 'formazione', name: 'Formazione' },
    ],
  },
  {
    slug: 'automotive',
    name: 'Automotive',
    children: [
      { slug: 'riparazioni', name: 'Riparazioni' },
      { slug: 'carrozzerie', name: 'Carrozzerie' },
    ],
  },
];
