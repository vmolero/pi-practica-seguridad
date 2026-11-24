// Apertura de las claves de grupo K_G tras el login (paso 13): para cada
// grupo de GET /api/private/groups, K_G = RSA-OAEP⁻¹(k_U, w_G,U, label = L_v),
// guardada solo en la memoria de la sesión (api/session.js).

import { abrirClaveGrupo } from '../security/claves-grupo.js';
import { getUserKeys, setGroupKey } from './session.js';

/**
 * Abre la K_G de cada grupo con la k_U de la sesión y la guarda en memoria.
 * Devuelve un Map groupId → true/false. Un fallo en un grupo no afecta a los
 * demás. Sin k_U (usuario sin claves) no abre nada.
 *
 * Si la sesión se cierra (o cambia de usuario) mientras se abren, no guarda
 * nada: solo guarda si la k_U de la sesión sigue siendo la misma con la que
 * empezó. Así ninguna K_G sobrevive a clearSession().
 */
export async function abrirClavesDeGrupos(groups) {
  const k_U = getUserKeys()?.privateKey;
  const estado = new Map();
  if (!k_U) return estado;
  await Promise.all(groups.map(async (group) => {
    try {
      const K_G = await abrirClaveGrupo(k_U, group);
      if (getUserKeys()?.privateKey !== k_U) return;
      setGroupKey(group.id, K_G);
      estado.set(group.id, true);
    } catch {
      estado.set(group.id, false);
    }
  }));
  return estado;
}
