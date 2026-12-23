/**
 * Il pianificatore social del server GHL finto (decisione 555): account collegati, utenti, file caricati e post
 * programmati. Come quello vero rifiuta un post con la data passata, un account o un utente che non esistono; in più
 * vuole file caricati qui, così un indirizzo inventato si vede.
 */
import { Errore, enumera, LISTA, manca, NUMERO, TIPO, uno } from './connettori-comuni.mjs';
import { LOCATION } from './connettori-dati.mjs';

const COMPANY = 'cmp_agenzia_demo';
const account = (n, name, platform, type, over = {}) => ({
  id: `66c0a1b2c3d4e5f6a7b8c9d${n}_${LOCATION}_90000000000000${n}`,
  oauthId: `66c0a1b2c3d4e5f6a7b8c9d${n}`,
  profileId: `90000000000000${n}`,
  name,
  platform,
  type,
  expire: '2027-12-31T00:00:00.000Z',
  isExpired: false,
  ...over,
});
export const ACCOUNT_SOCIAL = [
  account(2, 'Studio Vertice Demo', 'facebook', 'page'),
  account(3, 'studiovertice.demo', 'instagram', 'business'),
  account(4, 'Studio Vertice Demo', 'google', 'location'),
];
const UTENTI = [
  {
    id: 'usr_vertice_staff',
    name: 'Istruttore Demo',
    firstName: 'Istruttore',
    lastName: 'Demo',
    email: 'staff@studio-vertice.example',
    phone: '+390000000001',
    roles: { type: 'account', role: 'admin', locationIds: [LOCATION] },
  },
];

const archivio = (d) => {
  d.social ??= { file: [], post: [] };
  return d.social;
};
/** I post programmati durante la prova. */
export const postCreati = (d) => archivio(d).post;

/** `controllaParametri` rifiuta ciò che non è qui. */
export const CAMPI_SOCIAL = {
  'get-account': {},
  'get-location': {},
  'search-users': {
    'query.companyId': TIPO,
    'query.query': TIPO,
    'query.role': TIPO,
    'query.type': TIPO,
    'query.limit': NUMERO,
    'query.skip': NUMERO,
  },
  'upload-media-content': {
    'body.file': { type: 'object', description: '{ fileName, mimeType, base64 }, max 25 MB' },
    'body.name': TIPO,
    'body.parentId': TIPO,
  },
  'create-post': {
    'body.type': enumera('post', 'story', 'reel'),
    'body.accountIds': LISTA,
    'body.summary': TIPO,
    'body.media': { type: 'array', description: '[{ url, type }]' },
    'body.status': enumera('draft', 'scheduled', 'published'),
    'body.scheduleDate': { type: 'string', description: 'ISO 8601, at least one minute from now' },
    'body.userId': TIPO,
  },
};

/** Stesso formato di `LETTURE` in `connettori-ghl.mjs`. */
export const LETTURE_SOCIAL = {
  'get-location': [
    'locations',
    'The location, with the company it belongs to.',
    [],
    () => ({ location: { id: LOCATION, companyId: COMPANY, name: 'Studio Vertice Demo' } }),
  ],
  'get-account': [
    'social-media-posting',
    'The pages and accounts connected to the social planner.',
    [],
    () => ({
      success: true,
      statusCode: 200,
      message: 'Fetched Accounts',
      results: { accounts: ACCOUNT_SOCIAL, groups: [] },
    }),
  ],
  'search-users': [
    'users',
    'Search the users of the company.',
    ['query.companyId'],
    (_d, { query }) => {
      if (query.companyId !== COMPANY)
        throw new Errore(403, 'The token does not have access to this company.');
      const trovati = UTENTI.filter((u) => !query.role || u.roles.role === query.role);
      const da = Number(query.skip ?? 0);
      return { users: trovati.slice(da, da + Number(query.limit ?? 25)), count: trovati.length };
    },
  ],
};

const TIPI = { 'image/jpeg': 'ffd8ff', 'image/png': '89504e47' };

export const SCRITTURE_SOCIAL = {
  'upload-media-content': [
    'medias',
    'Upload one file to the media library.',
    ['body.file'],
    (d, { body }) => {
      const { fileName, mimeType, base64 } = body.file ?? {};
      if (!fileName) throw manca('file.fileName');
      const byte = Buffer.from(String(base64 ?? ''), 'base64');
      const giusto = TIPI[mimeType]
        ? byte.subarray(0, 4).toString('hex').startsWith(TIPI[mimeType])
        : mimeType === 'video/mp4' && byte.subarray(4, 8).toString() === 'ftyp';
      if (!giusto) throw new Errore(422, `file content is not ${mimeType}`);
      const { file } = archivio(d);
      const fileId = `file_finto_${file.length + 1}`;
      const x = {
        fileId,
        url: `https://storage.finto.example/vertice/${fileId}`,
        fileName,
        byte: byte.length,
      };
      file.push(x);
      return { fileId, url: x.url };
    },
  ],
  'create-post': [
    'social-media-posting',
    'Create a post in the social planner. With status scheduled it goes out at scheduleDate.',
    ['body.type', 'body.accountIds', 'body.status', 'body.scheduleDate', 'body.userId'],
    (d, { body }) => {
      const { file, post } = archivio(d);
      const accounts = body.accountIds.map((id) => uno(ACCOUNT_SOCIAL, id, 'Account'));
      uno(UTENTI, body.userId, 'User');
      if (!(Date.parse(body.scheduleDate) > Date.now() + 60_000))
        throw new Errore(422, 'scheduleDate must be at least one minute in the future');
      for (const m of body.media ?? [])
        if (!file.some((f) => f.url === m.url)) throw new Errore(422, `media url is not reachable: ${m.url}`);
      const id = `66d0a1b2c3d4e5f6a7b8${String(post.length + 1).padStart(4, '0')}`;
      const x = {
        _id: id,
        ...body,
        platform: accounts[0]?.platform,
        displayDate: body.scheduleDate,
        publishedAt: null,
        createdAt: new Date().toISOString(),
      };
      post.push(x);
      return { success: true, statusCode: 201, message: 'Created Post', results: { post: x } };
    },
  ],
};
