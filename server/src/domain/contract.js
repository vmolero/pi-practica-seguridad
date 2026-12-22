// Contrato de grupo (paso 15) tal como sale hacia el cliente. Todo va
// cifrado o es un resumen: el servidor no puede leer el contrato.

/** Respuesta del alta: sin el contrato cifrado, que el cliente ya tiene. */
export function toCreatedContract(row) {
  return { groupId: row.groupId, hash: row.hash, keyVersion: row.keyVersion, createdAt: row.createdAt };
}

/** Respuesta de la lectura para un miembro. */
export function toMemberContract(row) {
  return {
    groupId: row.groupId,
    contract: { iv: row.contractIv, ciphertext: row.contractCiphertext },
    wrappedKey: row.wrappedKey,
    wrappedKeyIv: row.wrappedKeyIv,
    keyVersion: row.keyVersion,
    hash: row.hash,
    createdAt: row.createdAt,
  };
}
