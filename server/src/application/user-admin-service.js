import { toAdminUser, toCertifiedPublicKey } from '../domain/user.js';
import { MemberOfGroupError } from '../infrastructure/database/group-repository.js';
import {
  DuplicateEmailError, SelfDeletionError, UserInGroupError, UserNotFoundError,
} from './errors.js';

/**
 * Servicio de administración de usuarios (panel del gestor).
 * Recibe un repositorio con list, findByEmail, findById, create, rename,
 * remove y findPublicKeys, el servicio de clave de login (newSalt, hash) y
 * el certificador de claves públicas (paso 11), una función
 * ({ id, email, publicKey }) → σ_U en base64. Lo que devuelve pasa por
 * toAdminUser o toCertifiedPublicKey: nunca la sal, el hash ni la clave
 * privada cifrada.
 */
export function createUserAdminService({ userRepository, loginKeyService, certifyPublicKey }) {
  if (typeof certifyPublicKey !== 'function') throw new TypeError('Falta el certificador de claves públicas');

  return {
    async list() {
      return (await userRepository.list()).map(toAdminUser);
    },

    /**
     * Da de alta un usuario a partir de su clave de login K_L (Uint8Array de
     * 16 bytes) y su par de claves (publicKey en claro, encryptedPrivateKey y
     * privateKeyIv tal como los cifró el navegador). Guarda una sal nueva y
     * h_L = KDF(K_L ‖ pimienta, sal); K_L se descarta. En la misma
     * transacción guarda σ_U = Sig_kS(M_U), el certificado de su clave pública.
     * Lanza DuplicateEmailError si el email ya existe.
     * Espera el email ya normalizado (sin espacios y en minúsculas).
     */
    async create({ name, email, loginKey, isAdmin, publicKey, encryptedPrivateKey, privateKeyIv }) {
      if (await userRepository.findByEmail(email)) throw new DuplicateEmailError();

      const loginKeySalt = loginKeyService.newSalt();
      const loginKeyHash = await loginKeyService.hash(loginKey, loginKeySalt);

      try {
        return toAdminUser(await userRepository.create({
          name, email, isAdmin, loginKeySalt, loginKeyHash, publicKey, encryptedPrivateKey, privateKeyIv,
        }, { certify: certifyPublicKey }));
      } catch (error) {
        // Dos altas simultáneas con el mismo email: lo detecta el índice único.
        if (String(error.code).startsWith('SQLITE_CONSTRAINT')) throw new DuplicateEmailError();
        throw error;
      }
    },

    /**
     * Claves públicas certificadas de los usuarios `ids` (paso 11):
     * [{ id, email, publicKey, certificate }]. Los ids sin clave o sin
     * certificado no aparecen. La verificación la hace el cliente.
     */
    async publicKeys(ids) {
      return (await userRepository.findPublicKeys(ids)).map(toCertifiedPublicKey);
    },

    /**
     * Cambia el nombre y devuelve el usuario actualizado.
     */
    async rename(id, name) {
      if (!(await userRepository.rename(id, name))) throw new UserNotFoundError();
      return toAdminUser(await userRepository.findById(id));
    },

    /**
     * Borra un usuario. Un administrador no puede borrarse a sí mismo, y no
     * se puede borrar a quien pertenece a algún grupo (paso 12): hay que
     * borrar antes el grupo (o, desde el paso 16, sacarlo de él).
     */
    async remove(id, { actingUserId }) {
      if (id === actingUserId) throw new SelfDeletionError();
      let removed;
      try {
        removed = await userRepository.remove(id);
      } catch (error) {
        if (error instanceof MemberOfGroupError) throw new UserInGroupError();
        throw error;
      }
      if (!removed) throw new UserNotFoundError();
    },
  };
}
