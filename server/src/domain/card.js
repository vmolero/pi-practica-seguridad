// Tarjeta tal como la ve un usuario a través de su relación en USER_CARD:
// { id, number, expiry, cvv, wrappedKey, isOwner, createdAt, updatedAt },
// donde number, expiry y cvv son { iv, ciphertext } en base64 (AES-256-GCM
// con la clave de la tarjeta) y wrappedKey es esa clave envuelta con la clave
// pública de ese usuario. El servidor no puede abrir nada de esto.
//
// Tarjeta de grupo (paso 14): los mismos valores cifrados, pero K_t va
// envuelta con la clave del grupo (wrappedKey = w_t,G, wrappedKeyIv = VI_w,
// keyVersion = versión de K_G) en GROUP_CARD, no en USER_CARD.

export const ENCRYPTED_FIELDS = ['number', 'expiry', 'cvv'];

/** Columnas de CARD que guardan cada valor cifrado: { iv, ciphertext }. */
export function columnsOf(field) {
  return { iv: `${field}Iv`, ciphertext: `${field}Ciphertext` };
}

/**
 * Convierte una fila de CARD (unida a USER_CARD) a la forma anterior, para no
 * depender de cómo devuelve SQLite los booleanos.
 */
export function toCard(row) {
  const card = { id: row.id };
  for (const field of ENCRYPTED_FIELDS) {
    const columns = columnsOf(field);
    card[field] = { iv: row[columns.iv], ciphertext: row[columns.ciphertext] };
  }
  return {
    ...card,
    wrappedKey: row.wrappedKey,
    isOwner: Boolean(row.isOwner),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Tarjeta que se envía al cliente: los valores cifrados y la clave envuelta
 * tal como están guardados. El servidor no conoce el número, así que ya no
 * puede devolver los 4 últimos dígitos: los calcula el navegador.
 */
export function toEncryptedCard(card) {
  return {
    id: card.id,
    number: card.number,
    expiry: card.expiry,
    cvv: card.cvv,
    wrappedKey: card.wrappedKey,
    createdAt: card.createdAt,
  };
}

function encryptedValues(row) {
  const values = {};
  for (const field of ENCRYPTED_FIELDS) {
    const columns = columnsOf(field);
    values[field] = { iv: row[columns.iv], ciphertext: row[columns.ciphertext] };
  }
  return values;
}

/**
 * Convierte una fila de CARD unida a GROUP_CARD y USER_GROUP a
 * { id, number, expiry, cvv, wrappedKey, wrappedKeyIv, keyVersion,
 *   group: { id, name }, createdBy, createdAt, updatedAt }.
 */
export function toGroupCardRow(row) {
  return {
    id: row.id,
    ...encryptedValues(row),
    wrappedKey: row.wrappedKey,
    wrappedKeyIv: row.wrappedKeyIv,
    keyVersion: row.keyVersion,
    group: { id: row.groupId, name: row.groupName },
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Tarjeta de grupo que se envía a `user` ({ id, isAdmin }). canManage solo
 * sirve a la interfaz: el servidor vuelve a comprobarlo en cada escritura.
 * No incluye createdBy ni updatedAt, ni ninguna envoltura de K_G.
 */
export function toGroupCard(card, user) {
  return {
    id: card.id,
    number: card.number,
    expiry: card.expiry,
    cvv: card.cvv,
    wrappedKey: card.wrappedKey,
    wrappedKeyIv: card.wrappedKeyIv,
    keyVersion: card.keyVersion,
    group: { id: card.group.id, name: card.group.name },
    canManage: Boolean(user.isAdmin) && card.createdBy === user.id,
    createdAt: card.createdAt,
  };
}
