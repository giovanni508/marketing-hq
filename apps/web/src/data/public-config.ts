/**
 * Configurazione pubblica di Supabase nel browser (docs/PRODUZIONE.md §4.1): l'indirizzo del progetto e la chiave
 * PUBBLICA (publishable/anon). Non sono segreti: senza una sessione la chiave non legge nulla. Con entrambe presenti
 * l'app è in produzione: niente persone finte, niente `?dati=fixture` (decisione 220).
 *
 * Gli accessi a `process.env.NEXT_PUBLIC_*` devono restare letterali: Next li sostituisce al momento della build.
 */
export interface PublicSupabase {
  url: string;
  anonKey: string;
}

export function publicSupabase(): PublicSupabase | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  return url && anonKey ? { url, anonKey } : null;
}
