/** Ciò che usano le operazioni del server GHL finto: errori con la forma di quelli veri e pezzi degli schemi. */

export class Errore extends Error {
  constructor(statusCode, message) {
    super(message);
    this.corpo = { statusCode, message };
  }
}

export const manca = (campo) => new Errore(422, `${campo} is required`);

/** L'elemento con quell'id (pagamenti e fatture hanno `_id`), o 404. */
export const uno = (lista, id, cosa) => {
  const x = lista.find((y) => (y.id ?? y._id) === id);
  if (!x) throw new Errore(404, `${cosa} not found: ${id}`);
  return x;
};

export const enumera = (...valori) => ({ type: 'string', enum: valori });
export const TIPO = { type: 'string' };
export const SI_NO = { type: 'boolean' };
export const NUMERO = { type: 'integer' };
export const LISTA = { type: 'array' };
