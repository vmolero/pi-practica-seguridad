// Sesión del navegador, solo en memoria: nunca se guarda en localStorage,
// sessionStorage ni cookies. Al recargar la página se pierde.
//
//   token  JWT de sesión que emite el servidor.
//   K_D    Clave de datos (16 bytes) derivada de la contraseña en el login.
//          Nunca sale del navegador; solo vive hasta que se abre k_U.
//   claves { publicKey: K_U, privateKey: k_U } como CryptoKey no exportables,
//          abiertas en el login y usadas mientras dura la sesión.
//   K_G    Clave de cada grupo (paso 13): groupId → CryptoKey AES-GCM no
//          exportable (wrapKey/unwrapKey), abierta con k_U tras el login.
//   carga  Promesa de la carga de grupos y K_G (paso 14), compartida por
//          «Mis tarjetas» y «Mis grupos» para hacerla una vez por sesión.
let token = null;
let dataKey = null;
let userKeys = null;
const groupKeys = new Map();
let groupKeysLoad = null;

export function setToken(value) {
  token = value;
}

export function getToken() {
  return token;
}

export function clearToken() {
  token = null;
}

export function setDataKey(value) {
  dataKey = value;
}

export function getDataKey() {
  return dataKey;
}

export function setUserKeys(value) {
  userKeys = value;
}

export function getUserKeys() {
  return userKeys;
}

export function setGroupKey(groupId, key) {
  groupKeys.set(groupId, key);
}

export function getGroupKey(groupId) {
  return groupKeys.get(groupId) ?? null;
}

export function clearGroupKeys() {
  groupKeys.clear();
}

export function setGroupKeysLoad(promise) {
  groupKeysLoad = promise;
}

export function getGroupKeysLoad() {
  return groupKeysLoad;
}

/**
 * Descarta el token, borra K_D de la memoria y suelta las claves del usuario
 * y las de sus grupos.
 */
export function clearSession() {
  token = null;
  if (dataKey) dataKey.fill(0);
  dataKey = null;
  userKeys = null;
  groupKeys.clear();
  groupKeysLoad = null;
}
