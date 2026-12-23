import { type Draft, SOCIAL_POST_ACTION, type SocialMonth, type SocialMonthItem } from '@hq/core';
import type { DataError, SocialMonthsView, SocialStepResult } from '../../src/data/types.ts';
import { type Ambiente, WS } from './ambiente.ts';
import type { PostFinto } from './esecutori.ts';

/**
 * P4S, il mese di social da cima a fondo (decisioni 562-569), come lo vive chi usa HQ: piano, modifiche e sì del cliente,
 * spesa di immagini e reel, post programmati nel pianificatore finto, controllo di quelli usciti. Le persone fanno solo i
 * quattro sì; tutto il resto deve partire da solo.
 */
const FASE = 'P4S';
export const MESE = '2027-02';
/** Pochi contenuti: ogni post approvato è un'esecuzione di Claude. */
export const OPZIONI_SOCIAL = { post_a_settimana: 1, reel_al_mese: 1 };
const DA_PROGRAMMARE = 3;
const NOTA = 'Nel primo post dite chiaramente che la lezione di prova costa 15 €. Il resto va bene.';

const ORA = 60 * 60_000;

export async function meseDiSocial(a: Ambiente): Promise<void> {
  const atteso = (id: string, ok: boolean, dettaglio: string) => a.atteso(FASE, id, ok, dettaglio);
  const guarda = () => a.chiama<SocialMonthsView>(a.capo, 'getSocialMonths', WS, a.clientId);
  const mese = async () => (await guarda()).months.find((m) => m.period === MESE) ?? null;
  const fino = async (cosa: string, pronto: (m: SocialMonth) => boolean): Promise<SocialMonth> => {
    // nessuno al lavoro e niente di pronto: aspettare non serve
    let fermo = 0;
    const m = await a.attendi(cosa, mese, (x) => {
      if (!x) return false;
      if (pronto(x)) return true;
      const muove = x.writing || x.items.some((i) => ['making', 'rendering', 'scheduling'].includes(i.state));
      fermo = muove ? 0 : fermo + 1;
      return fermo > 100;
    });
    if (!m || !pronto(m))
      throw new Error(
        `${cosa}: fermo a ${m?.step} (${m?.items.map((i) => `${i.ref} ${i.state}`).join(', ')})`,
      );
    return m;
  };
  const bozza = async (id: string) => (await a.rt.service.drafts.get(id)) as Draft;
  const inAttesa = async (azioni: readonly string[]) =>
    (await a.rt.service.drafts.list(WS, { clientId: a.clientId })).filter(
      (d) => azioni.includes(d.actionId) && d.status === 'pending',
    );
  const codice = (p: Promise<unknown>) =>
    p.then(
      () => 'nessun errore',
      (e) => (e as DataError).code ?? String(e),
    );
  const risponde = (answer: 'yes' | 'changes', notes?: string) =>
    mese().then((m) =>
      a.chiama<SocialStepResult>(a.manager, 'recordClientDecision', WS, m?.planId, {
        answer,
        ...(notes ? { notes } : {}),
      }),
    );

  try {
    // 1. il piano
    if (!(await mese())) {
      await a.chiama(a.capo, 'saveAgentOptions', WS, 'wanda-maximoff', OPZIONI_SOCIAL, a.clientId);
      const r = await a.chiama<SocialStepResult>(a.manager, 'startSocialPlan', WS, a.clientId, MESE);
      atteso('piano-chiesto-dalla-scheda', r.ok, r.message);
    }
    const piano = await fino('piano editoriale', (m) => m.step === 'approve_plan' && !m.writing);
    atteso('piano-con-uscite', piano.items.length > 0, `${piano.items.length} uscite`);
    await a.chiama(a.manager, 'decideDraft', WS, piano.planDraftId, { action: 'approve' });

    // 2. il cliente: prima chiede una modifica, poi dice sì
    await fino('attesa del cliente', (m) => m.step === 'client');
    const c = await codice(
      a.chiama(a.viewer, 'recordClientDecision', WS, (await mese())?.planId, { answer: 'yes' }),
    );
    atteso('risposta-del-cliente-solo-di-chi-lo-segue', c === 'forbidden', c);
    await risponde('changes', NOTA);
    const rivisto = await fino('piano rivisto', (m) => m.step === 'approve_plan' && !m.writing);
    const primo = [...rivisto.items]
      .sort((x, y) => x.at.localeCompare(y.at))
      .find((i) => i.format !== 'reel');
    atteso(
      'il-piano-segue-il-cliente',
      a.modo === 'finto' ? rivisto.clientNotes === NOTA : /15\s*(€|euro)/i.test(primo?.caption ?? ''),
      a.modo === 'finto' ? `Sole ha ricevuto: ${rivisto.clientNotes}` : `primo post: ${primo?.caption}`,
    );
    const altri = (m: SocialMonth) =>
      m.items.filter((i) => i.ref !== primo?.ref).map((i) => `${i.ref} ${i.at} ${i.caption}`);
    const cambiate = altri(rivisto).filter((x) => !altri(piano).includes(x));
    if (a.modo === 'reale')
      atteso(
        'il-resto-del-piano-non-cambia',
        cambiate.length === 0,
        cambiate.length === 0 ? 'le altre uscite sono uguali' : `cambiate: ${cambiate.join(' | ')}`,
      );
    await a.chiama(a.manager, 'decideDraft', WS, rivisto.planDraftId, { action: 'approve' });
    await fino('di nuovo al cliente', (m) => m.step === 'client');
    const si = await risponde('yes');
    atteso('con-il-si-parte-la-produzione', si.ok, si.message);

    // 3. gli account si cercano da soli; immagini e reel chiedono il costo
    const pronto = (i: SocialMonthItem) => i.state === 'media_ok' || i.state === 'post_ok';
    const chieste = await fino('immagini e reel da approvare', (m) => m.items.every(pronto));
    const spese = await inAttesa(['visual-e-caption', 'produzione-reel']);
    const negata = spese[0]
      ? await codice(a.chiama(a.manager, 'decideDraft', WS, spese[0].id, { action: 'approve' }))
      : 'nessuna spesa';
    atteso('spesa-social-solo-il-capo', negata === 'forbidden', negata);
    // il sì del cliente lo ha segnato il Manager, che qui non ha un computer: gli account li trova quello del Capo
    const [prima, ...altre] = spese;
    if (prima) await a.chiama(a.capo, 'decideDraft', WS, prima.id, { action: 'approve' });
    const conti = await a.attendi('account social', guarda, (v) => v.accounts.length >= 3);
    atteso(
      'account-social-trovati-da-soli',
      conti.accounts.length >= 3,
      conti.accounts.map((x) => `${x.kind}: ${x.externalId}`).join(', '),
    );
    for (const d of altre) await a.chiama(a.capo, 'decideDraft', WS, d.id, { action: 'approve' });
    // un post composto prima di trovare gli account nasce «a mano»: deve passare in automatico da solo
    const automatici = (m: SocialMonth | null) =>
      Boolean(m?.items.every((i) => i.posts.length > 0 && i.posts.every((p) => p.automatic)));
    const pronti = await fino('post da approvare', (m) => m.items.every((i) => i.state === 'post_ok'));
    const composto = (await a.attendi('post in automatico', mese, automatici, 30_000).catch(mese)) ?? pronti;
    const senzaFile = composto.items.filter((i) => i.files.length === 0).map((i) => i.ref);
    atteso(
      'post-composti-da-hq',
      senzaFile.length === 0 && automatici(composto),
      senzaFile.length
        ? `senza file: ${senzaFile.join(', ')}`
        : `${composto.items.length} post pronti da ${chieste.items.length} uscite, ${composto.items.filter((i) => i.posts.every((p) => p.automatic)).length} si programmano da soli`,
    );

    // 4. i post: uno per formato, il più vicino per primo
    const scelti: SocialMonthItem[] = [];
    for (const i of [...composto.items].sort((x, y) => x.at.localeCompare(y.at)))
      if (scelti.length < DA_PROGRAMMARE && !scelti.some((x) => x.format === i.format)) scelti.push(i);
    const usciti: Array<{ item: SocialMonthItem; post: PostFinto; draftId: string }> = [];
    for (const item of scelti) {
      const draftId = item.posts[0]?.draftId as string;
      const prima = a.esecutori.post().length;
      const no = await codice(a.chiama(a.manager, 'decideDraft', WS, draftId, { action: 'approve' }));
      if (usciti.length === 0) atteso('post-solo-il-capo', no === 'forbidden', no);
      await a.chiama(a.capoEsegue, 'decideDraft', WS, draftId, { action: 'approve' });
      const fine = await a.attendi(
        `post ${item.ref}`,
        () => bozza(draftId),
        (d) => d.status === 'executed' || d.status === 'failed',
      );
      const nuovi = a.esecutori.post().slice(prima);
      const [post] = nuovi;
      const uguale =
        post !== undefined &&
        post.status === 'scheduled' &&
        Date.parse(post.scheduleDate) === Date.parse(item.at) &&
        post.accountIds.length === item.channels.length &&
        (post.media?.length ?? 0) === item.files.length &&
        // il testo che ha approvato il cliente, parola per parola
        (item.format === 'story' || (post.summary ?? '').startsWith(item.caption.trim()));
      atteso(
        `post-programmato ${item.format}`,
        fine.status === 'executed' && nuovi.length === 1 && uguale,
        `${fine.status}, ${nuovi.length} nel pianificatore${post ? `: ${post.scheduleDate}, ${post.accountIds.length} canali, ${post.media?.length ?? 0} file` : ''}${fine.status === 'failed' ? ` ${JSON.stringify(fine.executionResult).slice(0, 900)}` : ''}`,
      );
      const righe = (await a.rt.service.social.listPosts(composto.planId as string)).filter(
        (r) => r.itemRef === item.ref && r.status === 'scheduled',
      );
      atteso(
        `post-ritrovabile ${item.format}`,
        righe.length === item.channels.length && righe.every((r) => r.externalId === post?._id),
        `${righe.length} righe, id ${righe[0]?.externalId ?? 'assente'}`,
      );
      const ancora = await codice(a.chiama(a.capoEsegue, 'decideDraft', WS, draftId, { action: 'approve' }));
      atteso(`post-non-ripetuto ${item.format}`, ancora === 'conflict', ancora);
      if (post) usciti.push({ item, post, draftId });
    }

    // 5. passata la data: il primo è uscito, il secondo no
    const stato = async (ref: string) => (await mese())?.items.find((i) => i.ref === ref)?.posts[0];
    const [uno, due] = usciti;
    if (uno) {
      a.esecutori.esitoDelPost(uno.post._id, {
        status: 'published',
        publishedAt: uno.post.scheduleDate,
        permalink: 'https://www.facebook.example/vertice/posts/2',
      });
      const giro = await a.controllaPost(new Date(Date.parse(uno.post.scheduleDate) + ORA));
      const s = await stato(uno.item.ref);
      atteso(
        'uscito-si-segna-da-solo',
        giro.published === 1 &&
          s?.state === 'published' &&
          s.url === 'https://www.facebook.example/vertice/posts/2',
        `${JSON.stringify(giro)}, ${s?.state} ${s?.url ?? ''}`,
      );
    }
    if (due) {
      a.esecutori.esitoDelPost(due.post._id, { status: 'failed', error: 'The Instagram token has expired' });
      const giro = await a.controllaPost(new Date(Date.parse(due.post.scheduleDate) + ORA));
      const s = await stato(due.item.ref);
      const chat = await a.rt.root.db.pg.query<{ text: string }>(
        "select text from public.chat_messages where text like '%non è uscito%'",
      );
      atteso(
        'non-uscito-avvisa',
        giro.failed === 1 && s?.state === 'not_published' && chat.rows.length === 1,
        `${JSON.stringify(giro)}, ${s?.state}, in chat: ${chat.rows[0]?.text ?? 'niente'}`,
      );
    }
    atteso('post-provati', usciti.length === scelti.length && usciti.length > 1, `${usciti.length} post`);
    const rimasti = (await inAttesa([SOCIAL_POST_ACTION])).length;
    a.log(`  restano da approvare ${rimasti} post`);
  } catch (e) {
    atteso('mese-arrivato-in-fondo', false, (e as Error).message);
  }
}
