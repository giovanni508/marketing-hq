import type { RawCandidate } from './match.ts';

/**
 * Account di esempio per la simulazione e la demo: credibili ma inventati (gli ID e i nomi non appartengono a nessuno).
 * Li usano `FakeAccountSearcher` (simulazione con PGlite) e la sorgente `fixture` dell'app.
 */
export const SAMPLE_GHL_LOCATIONS: readonly RawCandidate[] = [
  {
    externalId: 'kQ3vN8xZp2LmR7tYb4Wc',
    name: 'Pizzeria Ancora - Roma',
    url: 'https://www.pizzeriaancora.example',
  },
  { externalId: 'hT6dJ1sKe9UoA5fGq0Zx', name: 'Pizzeria Ancora Eventi', url: null },
  {
    externalId: 'mP4wB7yHc3NvD2aLr8Ek',
    name: 'Studio Dentistico Rossi',
    url: 'https://www.studiorossi.example',
  },
  { externalId: 'xC9eF5gSn1QiT6uVj3Ma', name: 'Palestra Demo', url: null },
  {
    externalId: 'bR2zL8oWk4YpG7hXd1Tn',
    name: 'Agenzia Immobiliare Colli',
    url: 'https://www.immobiliarecolli.example',
  },
  { externalId: 'uA5nK0jDv6HsE3cMq9Fb', name: 'Ristorante Il Faro', url: null },
];

export const SAMPLE_META_ACCOUNTS: readonly RawCandidate[] = [
  { externalId: 'act_410298374651029', name: 'Pizzeria Ancora', url: null },
  { externalId: 'act_410298374651777', name: 'Pizzeria Ancora - Test', url: null },
  { externalId: 'act_882741950336118', name: 'Studio Rossi Odontoiatria', url: null },
  { externalId: 'act_130557264098821', name: 'Palestra Demo ADS', url: null },
  { externalId: 'act_705512983407742', name: 'Colli Immobiliare', url: null },
  { externalId: 'act_296184730552016', name: 'Il Faro Ristorante', url: null },
];
