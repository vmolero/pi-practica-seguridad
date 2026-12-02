import {
  TarjetaCifradaError,
  abrirClaveTarjeta,
  abrirClaveTarjetaGrupo,
  cifrarTarjeta,
  cifrarTarjetaGrupo,
  cifrarValores,
  descifrarTarjeta,
  descifrarTarjetaGrupo,
} from '../security/tarjetas-cifradas.js';
import { cargarClavesDeGrupos } from './group-keys.js';
import { SessionExpiredError, apiFetch } from './http.js';
import { clearSession, getGroupKey, getUserKeys } from './session.js';

const CARDS_PATH = '/api/private/cards';
const groupCardsPath = (groupId) => `/api/private/admin/groups/${encodeURIComponent(groupId)}/cards`;

export const CARDS_CONNECTION_ERROR = 'No se ha podido completar la operación. Inténtalo de nuevo.';
export const CARD_DAMAGED_MESSAGE = 'Tarjeta dañada: no se ha podido descifrar.';
export const GROUP_KEY_MISSING = 'No se ha podido abrir la clave de este grupo.';

// El servidor ha respondido 404: la tarjeta ya no existe (o no es del usuario).
export class CardNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CardNotFoundError';
  }
}

// Todo lo que sale hacia el servidor va cifrado con la clave de la tarjeta
// (paso 10, client/src/security/tarjetas-cifradas.js), y todo lo que llega se
// descifra aquí con la clave privada abierta en el login. El panel solo ve
// resúmenes: { id, last4, expiryMonth, expiryYear, createdAt, wrappedKey,
// encrypted } o, si la tarjeta no se puede abrir, { id, createdAt, damaged }.
// El número completo y el CVV descifrados se descartan en cuanto se calcula
// el resumen; nada se escribe en la consola ni en el almacenamiento.
//
// Tarjetas de grupo (paso 14): el resumen lleva además group, canManage y la
// envoltura (wrappedKey = w_t,G, wrappedKeyIv, keyVersion), y se abre con la
// K_G de la sesión en lugar de con k_U. La vista en claro (revealCard)
// descifra en el momento y devuelve los datos completos solo a quien llama.

// Claves del usuario; sin ellas no hay sesión que valga.
function userKeys() {
  const keys = getUserKeys();
  if (!keys) {
    clearSession();
    throw new SessionExpiredError();
  }
  return keys;
}

/**
 * Hace la petición y traduce los fallos a errores con un mensaje apto para
 * mostrar. Un 401 ya lo convierte apiFetch en SessionExpiredError.
 */
async function request(path, options = {}) {
  let response;
  try {
    response = await apiFetch(path, options);
  } catch (error) {
    if (error instanceof SessionExpiredError) throw error;
    throw new Error(CARDS_CONNECTION_ERROR);
  }

  if ([400, 403, 404, 409].includes(response.status)) {
    const body = await response.json().catch(() => ({}));
    const message = body.error || CARDS_CONNECTION_ERROR;
    throw response.status === 404 ? new CardNotFoundError(message) : new Error(message);
  }
  if (!response.ok) throw new Error(CARDS_CONNECTION_ERROR);
  return response;
}

function jsonOptions(method, body) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

// La caducidad se cifra como "MM/AAAA"; el formulario y el panel usan mes y año.
function toExpiryText(expiryMonth, expiryYear) {
  return `${String(expiryMonth).padStart(2, '0')}/${expiryYear}`;
}

function fromExpiryText(expiry) {
  const [month, year] = expiry.split('/');
  return { expiryMonth: Number(month), expiryYear: Number(year) };
}

// Valores del formulario → valores del módulo de cifrado (solo los presentes).
function toValues({ number, expiryMonth, expiryYear, cvv }) {
  const values = {};
  if (number !== undefined) values.number = number;
  if (expiryMonth !== undefined && expiryYear !== undefined) values.expiry = toExpiryText(expiryMonth, expiryYear);
  if (cvv !== undefined) values.cvv = cvv;
  return values;
}

/**
 * Descifra una tarjeta de la API y devuelve su resumen. Si no se abre o no
 * supera la comprobación de integridad, devuelve { id, createdAt, damaged }.
 */
async function toSummary(privateKey, card) {
  const { id, createdAt, wrappedKey, number, expiry, cvv } = card;
  try {
    const plain = await descifrarTarjeta(privateKey, { id, wrappedKey, number, expiry, cvv });
    return {
      id,
      last4: plain.number.slice(-4),
      ...fromExpiryText(plain.expiry),
      createdAt,
      wrappedKey,
      encrypted: { number, expiry, cvv },
    };
  } catch (error) {
    if (error instanceof TarjetaCifradaError) return { id, createdAt, damaged: true };
    throw error;
  }
}

// Resumen de una tarjeta de grupo, descifrada con la K_G de la sesión. Sin
// K_G (no se pudo abrir) o si no se descifra, queda como dañada.
async function toGroupSummary(card) {
  const { id, createdAt, group, canManage, wrappedKey, wrappedKeyIv, keyVersion, number, expiry, cvv } = card;
  const base = { id, createdAt, group, canManage, wrappedKey, wrappedKeyIv, keyVersion };
  const K_G = getGroupKey(group.id);
  if (!K_G) return { ...base, damaged: true };
  try {
    const plain = await descifrarTarjetaGrupo(K_G, { id, wrappedKey, wrappedKeyIv, keyVersion, number, expiry, cvv });
    return {
      ...base,
      last4: plain.number.slice(-4),
      ...fromExpiryText(plain.expiry),
      encrypted: { number, expiry, cvv },
    };
  } catch (error) {
    if (error instanceof TarjetaCifradaError) return { ...base, damaged: true };
    throw error;
  }
}

// Grupos y K_G de la sesión. Si la carga falla (salvo por la sesión), las
// tarjetas propias se siguen viendo: las de grupo quedan como dañadas.
async function loadGroups() {
  try {
    return (await cargarClavesDeGrupos()).groups;
  } catch (error) {
    if (error instanceof SessionExpiredError) throw error;
    return [];
  }
}

/**
 * Devuelve { cards, groupCards, groups }: los resúmenes de las tarjetas
 * propias y de las de sus grupos, descifradas aquí, y los grupos del usuario
 * (de «Mis grupos»), para el selector «Guardar en».
 */
export async function listCards() {
  const { privateKey } = userKeys();
  const [response, groups] = await Promise.all([request(CARDS_PATH), loadGroups()]);
  const { cards, groupCards = [] } = await response.json();
  return {
    cards: await Promise.all(cards.map((card) => toSummary(privateKey, card))),
    groupCards: await Promise.all(groupCards.map(toGroupSummary)),
    groups,
  };
}

/**
 * Cifra la tarjeta con una clave nueva envuelta con la clave pública del
 * usuario, la da de alta y devuelve su resumen.
 */
export async function createCard({ number, expiryMonth, expiryYear, cvv }) {
  const { publicKey, privateKey } = userKeys();
  const id = globalThis.crypto.randomUUID();
  const body = await cifrarTarjeta(publicKey, { id, number, expiry: toExpiryText(expiryMonth, expiryYear), cvv });
  const response = await request(CARDS_PATH, jsonOptions('POST', body));
  return toSummary(privateKey, await response.json());
}

/**
 * Abre la clave de la tarjeta, cifra solo los campos de `changes` con
 * vectores nuevos, los envía y devuelve el resumen actualizado.
 */
export async function updateCard(card, changes) {
  const { privateKey } = userKeys();
  const K_t = await abrirClaveTarjeta(privateKey, card.wrappedKey);
  const body = await cifrarValores(K_t, card.id, toValues(changes));
  const response = await request(`${CARDS_PATH}/${card.id}`, jsonOptions('PATCH', body));
  return toSummary(privateKey, await response.json());
}

export async function deleteCard(id) {
  await request(`${CARDS_PATH}/${id}`, { method: 'DELETE' });
}

// K_G de la sesión para escribir en un grupo; sin ella no se puede cifrar.
function groupKey(groupId) {
  userKeys();
  const K_G = getGroupKey(groupId);
  if (!K_G) throw new Error(GROUP_KEY_MISSING);
  return K_G;
}

/**
 * Cifra una tarjeta nueva para el grupo `group` ({ id, keyVersion }): K_t
 * nueva envuelta con la K_G de la sesión. La da de alta por la ruta de
 * administración del grupo y devuelve su resumen.
 */
export async function createGroupCard(group, { number, expiryMonth, expiryYear, cvv }) {
  const K_G = groupKey(group.id);
  const id = globalThis.crypto.randomUUID();
  const body = await cifrarTarjetaGrupo(K_G, group.keyVersion, {
    id, number, expiry: toExpiryText(expiryMonth, expiryYear), cvv,
  });
  const response = await request(groupCardsPath(group.id), jsonOptions('POST', body));
  return toGroupSummary(await response.json());
}

/**
 * Abre K_t con la K_G de la sesión, cifra solo los campos de `changes` y los
 * envía por la ruta de administración del grupo.
 */
export async function updateGroupCard(card, changes) {
  const K_t = await abrirClaveTarjetaGrupo(groupKey(card.group.id), card);
  const body = await cifrarValores(K_t, card.id, toValues(changes));
  const response = await request(`${groupCardsPath(card.group.id)}/${card.id}`, jsonOptions('PATCH', body));
  return toGroupSummary(await response.json());
}

export async function deleteGroupCard(card) {
  await request(`${groupCardsPath(card.group.id)}/${card.id}`, { method: 'DELETE' });
}

/**
 * Vista en claro: descifra ahora la tarjeta del resumen `card`, propia o de
 * grupo, y devuelve { number, expiry, cvv }. Lo que devuelve no se guarda
 * aquí; el panel lo muestra y lo descarta. Lanza TarjetaCifradaError si no
 * se abre.
 */
export async function revealCard(card) {
  if (card.damaged || !card.encrypted) throw new TarjetaCifradaError();
  const values = { id: card.id, wrappedKey: card.wrappedKey, ...card.encrypted };
  const plain = card.group
    ? await descifrarTarjetaGrupo(groupKey(card.group.id), { ...values, wrappedKeyIv: card.wrappedKeyIv, keyVersion: card.keyVersion })
    : await descifrarTarjeta(userKeys().privateKey, values);
  return { number: plain.number, expiry: plain.expiry, cvv: plain.cvv };
}
