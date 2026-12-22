/**
 * Modulo "Nuovo cliente": validazione e traduzione degli errori, senza React (docs/PRODUZIONE.md §3, decisione 276).
 * Stesse regole del DB (`create_client`) e dei contratti (`NewClientInput`): il modulo le controlla prima, così la
 * persona vede l'errore accanto al campo; il DB resta l'ultima difesa e i suoi errori si traducono qui.
 */
import {
  type ClientDetailsPatch,
  DropboxFolderPath,
  type EditableClientStatus,
  normalizeDropboxPath,
  parseDriveFolderUrl,
} from '@hq/core/browser';
import type { ClientDetail, NewClientForm } from '../data/types.ts';

export interface ClientFormValues {
  name: string;
  slug: string;
  sectorId: string;
  notes: string;
  website: string;
  ghlLocation: string;
  metaAdAccount: string;
  metaPage: string;
  metaInstagram: string;
  dropboxFolder: string;
  driveFolder: string;
  assigneeUserIds: string[];
}

export const EMPTY_CLIENT_FORM: ClientFormValues = {
  name: '',
  slug: '',
  sectorId: '',
  notes: '',
  website: '',
  ghlLocation: '',
  metaAdAccount: '',
  metaPage: '',
  metaInstagram: '',
  dropboxFolder: '',
  driveFolder: '',
  assigneeUserIds: [],
};

export type ClientFormField = Exclude<keyof ClientFormValues, 'assigneeUserIds'> | 'assignees' | 'form';
export type ClientFormErrors = Partial<Record<ClientFormField, string>>;

/** Gli account del modulo: campo, servizio e tipo come in `CLIENT_ACCOUNT_KINDS`. */
export const ACCOUNT_FIELDS = [
  { field: 'ghlLocation', service: 'ghl', kind: 'location' },
  { field: 'metaAdAccount', service: 'meta-ads', kind: 'ad_account' },
  { field: 'metaPage', service: 'meta-ads', kind: 'page' },
  { field: 'metaInstagram', service: 'meta-ads', kind: 'instagram' },
  { field: 'dropboxFolder', service: 'dropbox', kind: 'folder' },
] as const;

/** Indirizzo previsto dal nome: minuscolo, senza accenti, il resto diventa "-" (come `private.slugify` del DB). */
export function slugifyName(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'cliente';
}

const EXTERNAL_ID = /^[A-Za-z0-9_-]{1,100}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED_SLUG = 'nuovo';

/** «palestrafit.it» → «https://palestrafit.it»: chi scrive un sito raramente mette https. */
export function fullUrl(site: string): string {
  const s = site.trim();
  return !s || /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
}

const nameError = (name: string): string | undefined =>
  !name
    ? 'Scrivi il nome del cliente.'
    : name.length > 120
      ? 'Il nome può essere lungo al massimo 120 caratteri.'
      : undefined;

const notesError = (notes: string): string | undefined =>
  notes.length > 4000 ? 'Le note sono troppo lunghe (massimo 4.000 caratteri).' : undefined;

/** `url` già completo (`fullUrl`). */
function websiteError(url: string): string | undefined {
  if (!url) return undefined;
  let ok = /^https?:\/\/\S+$/.test(url) && url.length <= 500;
  if (ok)
    try {
      ok = new URL(url).hostname.includes('.');
    } catch {
      ok = false;
    }
  return ok ? undefined : 'Controlla l\u2019indirizzo del sito, per esempio www.pizzeria-ancora.it';
}

// ---- Dati del cliente già creato (decisione 542)

export interface ClientDetailsValues {
  name: string;
  sectorId: string;
  website: string;
  notes: string;
  status: string;
}

export const detailsOf = (d: Pick<ClientDetail, 'client' | 'sectors'>): ClientDetailsValues => ({
  name: d.client.name,
  sectorId: (d.sectors.find((s) => s.isPrimary) ?? d.sectors[0])?.sector.id ?? '',
  website: d.client.website ?? '',
  notes: d.client.description ?? '',
  status: d.client.status,
});

/** Solo ciò che è cambiato: chi corregge il nome non riscrive le note che un altro sta aggiornando. */
export function clientDetailsPatch(
  before: ClientDetailsValues,
  v: ClientDetailsValues,
): { patch: ClientDetailsPatch; errors: Partial<Record<keyof ClientDetailsValues, string>> } {
  const errors: Partial<Record<keyof ClientDetailsValues, string>> = {};
  const patch: ClientDetailsPatch = {};
  const name = v.name.trim();
  const website = fullUrl(v.website);
  if (name !== before.name) {
    const e = nameError(name);
    if (e) errors.name = e;
    else patch.name = name;
  }
  if (website !== before.website) {
    const e = websiteError(website);
    if (e) errors.website = e;
    else patch.website = website || null;
  }
  if (v.notes.trim() !== before.notes) {
    const e = notesError(v.notes);
    if (e) errors.notes = e;
    else patch.notes = v.notes.trim() || null;
  }
  if (v.sectorId !== before.sectorId) patch.sectorId = v.sectorId || null;
  if (v.status !== before.status) patch.status = v.status as EditableClientStatus;
  return { patch, errors };
}

export function validateClientForm(
  v: ClientFormValues,
  opts: { takenSlugs?: string[]; canAssign: boolean },
): { input: NewClientForm | null; errors: ClientFormErrors } {
  const errors: ClientFormErrors = {};
  const name = v.name.trim();
  const badName = nameError(name);
  if (badName) errors.name = badName;

  const slug = v.slug.trim();
  if (slug) {
    if (!SLUG.test(slug) || slug.length > 60)
      errors.slug = 'Solo lettere minuscole, numeri e trattini (es. pizzeria-ancora).';
    else if (opts.takenSlugs?.includes(slug)) errors.slug = 'Esiste già un cliente con questo indirizzo.';
  }
  // "/clienti/nuovo" è la pagina di questo modulo: un cliente con quell'indirizzo non si aprirebbe mai
  if (!errors.slug && name && (slug || slugifyName(name)) === RESERVED_SLUG)
    errors.slug = '«nuovo» è riservato dall\u2019app: scrivi un altro indirizzo (per esempio nuovo-cliente).';

  const website = fullUrl(v.website);
  const badWebsite = websiteError(website);
  if (badWebsite) errors.website = badWebsite;

  const badNotes = notesError(v.notes);
  if (badNotes) errors.notes = badNotes;

  const accounts: NonNullable<NewClientForm['accounts']> = [];
  for (const a of ACCOUNT_FIELDS) {
    const raw = v[a.field].trim();
    if (!raw) continue;
    if (a.service === 'dropbox') {
      const path = normalizeDropboxPath(raw);
      if (!DropboxFolderPath.safeParse(path).success)
        errors[a.field] = 'Scrivi il percorso come in Dropbox, per esempio /clienti/pizzeria ancora.';
      else accounts.push({ service: a.service, kind: a.kind, externalId: path });
    } else if (!EXTERNAL_ID.test(raw))
      errors[a.field] = 'Solo lettere, numeri, trattino e sottolineatura, senza spazi.';
    else accounts.push({ service: a.service, kind: a.kind, externalId: raw });
  }

  const drive = v.driveFolder.trim();
  if (drive.length > 500) errors.driveFolder = 'Il link è troppo lungo.';
  else if (/^https?:\/\//i.test(drive) && parseDriveFolderUrl(drive) == null)
    errors.driveFolder =
      'Il link non sembra quello di una cartella Drive: deve contenere /folders/ e l\u2019id.';

  if (Object.keys(errors).length) return { input: null, errors };
  return {
    errors,
    input: {
      name,
      slug: slug || null,
      sectorId: v.sectorId || null,
      notes: v.notes.trim() || null,
      website: website || null,
      accounts,
      driveFolderUrl: drive || null,
      // il Manager che crea è assegnato dal DB; solo il Capo sceglie altre persone
      assigneeUserIds: opts.canAssign ? v.assigneeUserIds : null,
    },
  };
}

/** Un errore del server (o del DB) → quale campo evidenziare e cosa dire. */
export function explainCreateError(message: string): { field: ClientFormField; message: string } {
  const m = message;
  if (/esiste già un cliente con l.indirizzo/i.test(m))
    return { field: 'slug', message: 'Esiste già un cliente con questo indirizzo: scegline un altro.' };
  if (/indirizzo del cliente non valido/i.test(m))
    return { field: 'slug', message: 'Solo lettere minuscole, numeri e trattini (es. pizzeria-ancora).' };
  if (/nome del cliente non valido/i.test(m))
    return { field: 'name', message: 'Il nome deve avere da 1 a 120 caratteri, senza caratteri strani.' };
  if (/settore non trovato/i.test(m))
    return { field: 'sectorId', message: 'Questo settore non esiste più: sceglilo di nuovo.' };
  if (/sito non valido/i.test(m))
    return { field: 'website', message: 'Scrivi l\u2019indirizzo intero, che inizia con https://' };
  if (/cartella Drive|link non sembra/i.test(m))
    return {
      field: 'driveFolder',
      message: 'Il link non sembra quello di una cartella Drive: deve contenere /folders/ e l\u2019id.',
    };
  if (/radice del Drive/i.test(m))
    return { field: 'driveFolder', message: 'Scegli la cartella del cliente, non la radice del Drive.' };
  const acc = /(ghl\/location|meta-ads\/ad_account|meta-ads\/page|meta-ads\/instagram|dropbox\/folder)/.exec(
    m,
  );
  if (acc) {
    const hit = ACCOUNT_FIELDS.find((a) => `${a.service}/${a.kind}` === acc[1]);
    if (hit)
      return {
        field: hit.field,
        message:
          hit.service === 'dropbox'
            ? 'Scrivi il percorso come in Dropbox, per esempio /clienti/pizzeria ancora.'
            : 'Questo codice non è valido: solo lettere, numeri, trattino e sottolineatura.',
      };
  }
  // una Location o un account Meta già collegati ad altri (decisione 312): il testo non dice di chi sono
  if (/Questa Location è già collegata/i.test(m))
    return {
      field: 'ghlLocation',
      message: 'Questa Location è già collegata a un altro cliente: scegline un\u2019altra.',
    };
  if (/Questo account Meta è già collegata/i.test(m))
    return {
      field: 'metaAdAccount',
      message: 'Questo account Meta è già collegato a un altro cliente: scegline un altro.',
    };
  if (/solo il capo assegna/i.test(m))
    return { field: 'assignees', message: 'Solo il Capo può assegnare il cliente ad altre persone.' };
  if (/solo il capo o un manager|permesso negato|row-level|Solo il Capo o/i.test(m))
    return { field: 'form', message: 'Solo il Capo o un Manager può creare un cliente.' };
  return { field: 'form', message: m || 'Non sono riuscito a creare il cliente. Riprova.' };
}
