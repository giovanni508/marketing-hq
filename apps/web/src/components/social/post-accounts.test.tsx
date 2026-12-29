import type { ClientAccount } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ClientSocialPlans } from '@/data/types';
import { postAccountsOf, rowOf } from '@/lib/piani';
import { ConnectSteps, PhoneAccounts, PostPlaces, RowConnect } from './post-accounts';

vi.mock('@/data/provider', () => ({ useDataSource: () => ({}) }));

const account = (kind: string, externalId: string, label: string | null): ClientAccount =>
  ({ id: externalId, service: 'ghl', kind, externalId, label }) as unknown as ClientAccount;
const LOCATION = account('location', 'loc_finta', 'Location finta');
const IG = account('instagram', 'ig_finto', 'palestra.prova');
const USER = account('user', 'utente_finto', 'Utente di prova');
const client = (accounts: ClientAccount[], over: Partial<ClientSocialPlans> = {}): ClientSocialPlans => ({
  client: { id: 'c1', slug: 'palestra-prova', name: 'Palestra Prova', website: null },
  social: {
    months: [],
    accounts,
    next: null,
    computerOn: true,
    canLead: true,
    canPublish: true,
    canPrepare: true,
  },
  agentsOn: [],
  canTurnOn: true,
  ...over,
});
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const places = (r: ClientSocialPlans) =>
  renderToStaticMarkup(<PostPlaces a={postAccountsOf(r)} onConnect={() => {}} />);
const steps = (r: ClientSocialPlans) =>
  renderToStaticMarkup(<ConnectSteps row={r} workspaceId="w" refresh={async () => {}} />);
const GUARDA = { canTurnOn: false };

describe('dove escono i post del cliente scelto', () => {
  it('collegato: il nome dell’account, e il pulsante per cambiarlo', () => {
    const t = text(places(client([LOCATION, IG, USER])));
    expect(t).toMatch(/Instagram palestra\.prova/);
    expect(t).toMatch(/Facebook Non collegato/);
    expect(t).toMatch(/Cambia account/);
    expect(t).not.toMatch(/a mano/);
  });

  it('non collegato: lo dice, dice cosa comporta e c’è «Collega Instagram»', () => {
    const t = text(places(client([])));
    expect(t).toMatch(/Instagram Non collegato/);
    expect(t).toMatch(/Collega Instagram/);
    expect(t).toMatch(/Finché manca, i post di Instagram si pubblicano a mano/);
  });

  it('senza l’utente dei post non è finita: si sceglie da qui', () => {
    const t = text(places(client([LOCATION, IG])));
    expect(t).toMatch(/Scegli chi programma i post/);
    expect(t).toMatch(/Manca l’utente/);
  });

  it('chi guarda soltanto vede lo stato, senza pulsanti', () => {
    const h = places(client([], GUARDA));
    expect(h).not.toMatch(/<button/);
    expect(text(h)).toMatch(/Ci pensa il Capo/);
  });
});

describe('gli account sul telefono', () => {
  const rows = [
    rowOf(client([LOCATION, IG, USER]), '2027-01'),
    rowOf(client([], { client: { id: 'c2', slug: 'b', name: 'Bar Prova', website: null } }), '2027-01'),
  ];
  const html = (r: typeof rows) => renderToStaticMarkup(<PhoneAccounts rows={r} onConnect={() => {}} />);

  it('conta chi manca e lo mette per primo, con il suo pulsante', () => {
    const h = html(rows);
    expect(text(h)).toMatch(/Instagram: uno da collegare/);
    expect(h.indexOf('Bar Prova')).toBeLessThan(h.indexOf('Palestra Prova'));
    expect(h.match(/<button/g)).toHaveLength(1);
    expect(h).toMatch(/aria-label="Collega Instagram di Bar Prova"/);
  });

  it('tutti a posto: lo dice, senza pulsanti', () => {
    const h = html(rows.slice(0, 1));
    expect(text(h)).toMatch(/Instagram: tutti collegati/);
    expect(h).not.toMatch(/<button/);
  });
});

describe('il foglio che collega Instagram', () => {
  it('senza Location si comincia da quella, e di Meta Ads non si parla', () => {
    const h = steps(client([]));
    expect(text(h)).toMatch(/Prima serve la Location GoHighLevel/);
    expect(text(h)).toMatch(/Trova la Location/);
    expect(text(h)).not.toMatch(/Meta/);
    expect(h).toMatch(/href="\/clienti\/palestra-prova\?scheda=impostazioni"/);
    expect(h).not.toMatch(/gohighlevel\.com/);
  });

  it('con la Location: la ricerca, e i passi per dare l’accesso nella Location giusta', () => {
    const h = steps(client([LOCATION]));
    expect(text(h)).toMatch(/Trova gli account social/);
    expect(text(h)).toMatch(/Se la ricerca non lo trova/);
    expect(text(h)).toMatch(/«Direct Instagram Integration»/);
    expect(h).toMatch(
      /href="https:\/\/app\.gohighlevel\.com\/v2\/location\/loc_finta\/marketing\/social-planner"/,
    );
  });

  it('già collegato: i passi restano, ma chiusi', () => {
    const h = steps(client([LOCATION, IG, USER]));
    expect(text(h)).toMatch(/Instagram: palestra\.prova/);
    expect(h).toMatch(/<details/);
    expect(text(h)).not.toMatch(/Se la ricerca non lo trova/);
  });

  it('con il computer spento lo dice subito e porta a «Collega Claude»', () => {
    const on = client([LOCATION]);
    expect(steps(on)).not.toMatch(/collega-claude/);
    const off = steps({ ...on, social: { ...on.social, computerOn: false } });
    expect(text(off)).toMatch(/computer HQ, che adesso è spento/);
    expect(off).toMatch(/href="\/collega-claude"/);
  });
});

it('regole di scrittura e telefono', () => {
  for (const h of [
    places(client([])),
    places(client([LOCATION, IG, USER])),
    steps(client([])),
    steps(client([LOCATION])),
    renderToStaticMarkup(<RowConnect name="Bar Prova" onConnect={() => {}} />),
  ]) {
    expect(text(h)).not.toMatch(/ · |→|—/);
    expect(h).not.toMatch(/uppercase/);
  }
  for (const h of [places(client([])), steps(client([])), steps(client([LOCATION]))])
    for (const b of h.match(/<button[^>]*>/g) ?? []) expect(b).toMatch(/max-md:h-11|h-11|min-h-11/);
});
