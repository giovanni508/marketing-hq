import type { Id, Order, OrderReply } from '@/data/types';

/** Cosa serve per accendere Zeno e rimandare l'ordine: due chiamate della DataSource, nell'ordine. */
export interface ZenoOfferApi {
  setClientAgent(workspaceId: Id, clientId: Id, agentSlug: string, enabled: boolean): Promise<void>;
  orderToFury(workspaceId: Id, order: Order): Promise<OrderReply>;
}

export type ZenoOffer = NonNullable<OrderReply['offer']>;

/**
 * Dopo la conferma della persona: accende Zeno per il cliente e rimanda lo stesso ordine. La regola di sicurezza non
 * cambia: l'accensione passa dal DB (solo Capo o Manager assegnato) e, se non riesce, l'ordine non viene rimandato.
 */
export async function enableZenoAndResend(
  api: ZenoOfferApi,
  workspaceId: Id,
  offer: ZenoOffer,
  text: string,
): Promise<OrderReply> {
  await api.setClientAgent(workspaceId, offer.clientId, 'nick-fury', true);
  return api.orderToFury(workspaceId, { text, clientId: offer.clientId });
}

export const zenoOfferLabel = (offer: ZenoOffer): string => `Accendi Zeno per ${offer.clientName}`;
export const zenoOfferQuestion = (offer: ZenoOffer): string =>
  `Accendo Zeno per ${offer.clientName} e rimando l'ordine?`;
