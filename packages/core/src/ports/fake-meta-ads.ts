import type { Id, InsightRow, JsonObject, MetaAdsPort } from '../contracts/index.ts';

export interface FakeMetaAdsOptions {
  now?: () => Date;
  /** Ad account e pagina per cui esistono dati (default quelli del cliente pilota). */
  adAccountId?: string;
  pageOrIgId?: string;
}

const dayStr = (d: Date): string => d.toISOString().slice(0, 10);

/** Insight giornalieri d'esempio: la campagna "Prova gratuita" ha un calo di CTR negli ultimi 3 giorni. */
export function sampleInsights(
  since: string,
  until: string,
  level: 'account' | 'campaign' | 'ad',
): InsightRow[] {
  const rows: InsightRow[] = [];
  const end = new Date(`${until}T00:00:00Z`);
  for (let d = new Date(`${since}T00:00:00Z`); d <= end; d = new Date(d.getTime() + 86_400_000)) {
    const daysFromEnd = Math.round((end.getTime() - d.getTime()) / 86_400_000);
    const drop = daysFromEnd < 3;
    const impressions = 5200 + ((d.getUTCDate() * 137) % 900);
    const ctr = drop ? 0.0092 : 0.0188;
    const clicks = Math.round(impressions * ctr);
    const spend = 18 + (d.getUTCDate() % 5);
    const leads = drop ? 2 : 6;
    rows.push({
      date: dayStr(d),
      campaignId: level === 'account' ? null : 'cmp_prova_gratuita',
      adId: level === 'ad' ? 'ad_video_01' : null,
      spendEur: spend,
      impressions,
      clicks,
      ctr,
      cpl: Math.round((spend / leads) * 100) / 100,
      roas: drop ? 1.4 : 3.1,
      frequency: drop ? 3.4 : 1.9,
    });
  }
  return rows;
}

/** Porta Meta Ads simulata. Le azioni reali si registrano in `calls` e non partono mai verso Meta. */
export class FakeMetaAdsPort implements MetaAdsPort {
  readonly calls: Array<{ method: string; input: unknown }> = [];
  private readonly adAccountId: string;
  private readonly pageOrIgId: string;
  private readonly published = new Map<string, { externalId: string; url: string }>();

  constructor(options: FakeMetaAdsOptions = {}) {
    this.adAccountId = options.adAccountId ?? 'act_demo_001';
    this.pageOrIgId = options.pageOrIgId ?? 'page_demo_001';
  }

  async getInsights(input: {
    adAccountId: string;
    since: string;
    until: string;
    level: 'account' | 'campaign' | 'ad';
  }) {
    if (input.adAccountId !== this.adAccountId)
      throw new Error(`ad account sconosciuto (simulato): ${input.adAccountId}`);
    return sampleInsights(input.since, input.until, input.level);
  }

  async listCampaigns(adAccountId: string) {
    if (adAccountId !== this.adAccountId)
      throw new Error(`ad account sconosciuto (simulato): ${adAccountId}`);
    return [
      { id: 'cmp_prova_gratuita', name: 'Prova gratuita - Lead', status: 'ACTIVE', dailyBudgetEur: 20 },
      { id: 'cmp_corsi_autunno', name: 'Corsi di gruppo - Autunno', status: 'PAUSED', dailyBudgetEur: 12 },
    ];
  }

  async createPausedCampaign(input: { adAccountId: string; draftId: Id; spec: JsonObject }) {
    this.calls.push({ method: 'createPausedCampaign', input });
    return { campaignId: `cmp_sim_${input.draftId.slice(0, 8)}` };
  }

  /** Idempotente: la stessa `idempotencyKey` restituisce lo stesso post, mai duplicati. */
  async publishPost(input: {
    channel: 'facebook' | 'instagram';
    pageOrIgId: string;
    caption: string;
    mediaUrls: string[];
    idempotencyKey: string;
  }) {
    const existing = this.published.get(input.idempotencyKey);
    if (existing) return existing;
    this.calls.push({ method: 'publishPost', input });
    const n = this.published.size + 1;
    const result = {
      externalId: `sim_${input.channel}_${String(n).padStart(4, '0')}`,
      url: `https://example.com/simulato/${input.channel}/${n}`,
    };
    this.published.set(input.idempotencyKey, result);
    return result;
  }

  async listComments(input: { pageOrIgId: string; since: string }) {
    if (input.pageOrIgId !== this.pageOrIgId)
      throw new Error(`pagina sconosciuta (simulata): ${input.pageOrIgId}`);
    return [
      {
        id: 'cmt_001',
        text: 'Bellissima iniziativa! Posso portare un amico?',
        author: 'Elisa R.',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'cmt_002',
        text: "Quanto costa l'abbonamento annuale?",
        author: 'Paolo V.',
        createdAt: new Date().toISOString(),
      },
    ].filter((c) => c.createdAt >= input.since);
  }
}
