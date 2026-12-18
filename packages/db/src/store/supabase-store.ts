import type { HqStore } from '@hq/core';
import { createStore } from './repositories.ts';
import { type SupabaseClientLike, SupabaseGateway } from './supabase-gateway.ts';

/**
 * DataStore su Supabase (supabase-js, chiave anon + sessione della persona): valgono le RLS.
 * Non testabile dal vivo senza un progetto: coperto da test dei tipi e da un client simulato.
 */
export class SupabaseDataStore implements HqStore {
  declare workspaces: HqStore['workspaces'];
  declare clients: HqStore['clients'];
  declare runs: HqStore['runs'];
  declare drafts: HqStore['drafts'];
  declare jobs: HqStore['jobs'];
  declare memory: HqStore['memory'];
  declare learning: HqStore['learning'];
  declare collaboration: HqStore['collaboration'];
  declare costs: HqStore['costs'];
  declare social: HqStore['social'];
  declare agents: HqStore['agents'];
  declare clientExtras: HqStore['clientExtras'];
  declare socialReader: HqStore['socialReader'];

  /**
   * @param client client creato con `createSupabaseClient` (chiave anon).
   * @param userId se omesso, si legge dalla sessione corrente a ogni operazione.
   */
  constructor(client: unknown, userId?: string) {
    Object.assign(this, createStore(new SupabaseGateway(client as SupabaseClientLike, userId)));
  }
}
