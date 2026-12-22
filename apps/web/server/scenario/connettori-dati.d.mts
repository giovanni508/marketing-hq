/** I tipi di ciò che i `.ts` usano dei dati finti: il resto dell'account è `unknown`. */
export interface Persona {
  id: string;
  contactName: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  address1: string;
  dateAdded: string;
}
export interface Crm {
  contacts: Persona[];
  opportunities: Array<{ id: string; contactId: string; createdAt: string }>;
  events: Array<{
    id: string;
    contactId: string;
    startTime: string;
    endTime: string;
    appointmentStatus: string;
  }>;
  transactions: Array<{ _id: string; contactId: string; createdAt: string; amount: number }>;
  invoices: Array<{ _id: string; status: string; dueDate: string; amountDue: number; amountPaid: number }>;
  conversations: Array<{ id: string; contactId: string; lastMessageType: string; unreadCount: number }>;
  messages: Array<{ id: string; contactId: string; body: string; dateAdded: string }>;
  [altro: string]: unknown;
}
/** Il netto dell'ultima settimana chiusa e le fatture scadute. */
export interface Conti {
  incassato: number;
  scadute: Array<{ numero: string; importo: number }>;
}
export const LOCATION: string;
export function giornoDiRoma(istante: number | string): string;
export function settimanaChiusa(adesso: number): { dal: string; al: string };
export function ghl(adesso?: number): Crm;
export function contiAttesi(crm: Crm, adesso: number): Conti;
