// Validación de las peticiones de grupos (pasos 12 y 13). Solo forma: que los
// miembros existan, tengan clave certificada y que cada envoltura mida lo
// mismo que el módulo RSA de su clave lo comprueba el repositorio dentro de
// la transacción del alta. El contenido de las envolturas (K_G cifrada) el
// servidor no lo puede comprobar.

import { base64Length } from './base64.js';
import { parseUserId } from './user-request.js';

const MAX_NAME_LENGTH = 100;
// Miembros, creador incluido. 50 es el límite de la consulta de claves
// públicas certificadas (paso 11) que hace el navegador antes de envolver.
export const MIN_GROUP_MEMBERS = 2;
export const MAX_GROUP_MEMBERS = 50;
// w_G,U = RSA-OAEP(K_U, K_G) mide lo que el módulo de K_U: de 2048 a 4096 bits.
export const MIN_WRAPPED_GROUP_KEY_BYTES = 256;
export const MAX_WRAPPED_GROUP_KEY_BYTES = 512;

const CREATE_FIELDS = new Set(['name', 'members']);
const MEMBER_FIELDS = new Set(['id', 'wrappedKey']);

const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPositiveId = (value) => Number.isSafeInteger(value) && value >= 1;
const hasOnlyFields = (object, allowed) => Object.keys(object).every((key) => allowed.has(key));

// { id, wrappedKey } con id entero positivo y wrappedKey base64 de 256 a 512 bytes, o null.
function parseMember(member) {
  if (!isPlainObject(member) || !hasOnlyFields(member, MEMBER_FIELDS)) return null;
  if (!isPositiveId(member.id)) return null;
  const bytes = base64Length(member.wrappedKey);
  if (bytes < MIN_WRAPPED_GROUP_KEY_BYTES || bytes > MAX_WRAPPED_GROUP_KEY_BYTES) return null;
  return { id: member.id, wrappedKey: member.wrappedKey };
}

/**
 * Comprueba el cuerpo de un alta de grupo: solo `name` (1 a 100 caracteres
 * sin espacios en los extremos) y `members` (array de 2 a 50 { id,
 * wrappedKey } con ids distintos). Devuelve { name, members } o null.
 * Que el creador esté entre los miembros lo comprueba el servicio.
 */
export function parseCreateGroupRequest(body) {
  if (!isPlainObject(body) || !hasOnlyFields(body, CREATE_FIELDS)) return null;

  if (typeof body.name !== 'string') return null;
  const name = body.name.trim();
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) return null;

  const { members } = body;
  if (!Array.isArray(members) || members.length < MIN_GROUP_MEMBERS || members.length > MAX_GROUP_MEMBERS) return null;
  const parsed = members.map(parseMember);
  if (parsed.includes(null)) return null;
  if (new Set(parsed.map((member) => member.id)).size !== parsed.length) return null;

  return { name, members: parsed };
}

/** Parámetro :id de la ruta → entero positivo, o null. */
export const parseGroupId = parseUserId;
