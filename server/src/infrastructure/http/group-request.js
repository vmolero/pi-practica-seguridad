// Validación de las peticiones de grupos (paso 12). Solo forma: que los
// miembros existan y tengan clave certificada lo comprueba el repositorio
// dentro de la transacción del alta.

import { parseUserId } from './user-request.js';

const MAX_NAME_LENGTH = 100;
// Otros miembros, sin contar al creador. Con él, como mucho 50: el límite de
// la consulta de claves públicas que usará el paso 13.
export const MAX_GROUP_MEMBER_IDS = 49;
const CREATE_FIELDS = new Set(['name', 'memberIds']);

const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPositiveId = (value) => Number.isSafeInteger(value) && value >= 1;

/**
 * Comprueba el cuerpo de un alta de grupo: solo `name` (1 a 100 caracteres
 * sin espacios en los extremos) y `memberIds` (array de 1 a 49 enteros
 * positivos distintos). Devuelve { name, memberIds } o null.
 */
export function parseCreateGroupRequest(body) {
  if (!isPlainObject(body)) return null;
  if (!Object.keys(body).every((key) => CREATE_FIELDS.has(key))) return null;

  if (typeof body.name !== 'string') return null;
  const name = body.name.trim();
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) return null;

  const { memberIds } = body;
  if (!Array.isArray(memberIds) || memberIds.length === 0 || memberIds.length > MAX_GROUP_MEMBER_IDS) return null;
  if (!memberIds.every(isPositiveId)) return null;
  if (new Set(memberIds).size !== memberIds.length) return null;

  return { name, memberIds: [...memberIds] };
}

/** Parámetro :id de la ruta → entero positivo, o null. */
export const parseGroupId = parseUserId;
