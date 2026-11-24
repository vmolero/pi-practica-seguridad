import { deleteCardsOwnedBy } from './card-repository.js';
import { MemberOfGroupError, isGroupMember } from './group-repository.js';

const ADMIN_COLUMNS = ['id', 'name', 'email', 'isAdmin'];

/**
 * Repositorio de usuarios sobre la tabla USER.
 * El email se guarda siempre en minúsculas, así que se busca por igualdad exacta.
 */
export function createUserRepository(knex) {
  return {
    /**
     * Para el login: trae la sal y el hash de la clave de login y el material
     * de claves del usuario (K_U, VI, c_kU), que se devuelve al propio
     * usuario una vez verificada su clave de login.
     */
    async findByEmail(email) {
      return knex('USER')
        .select(
          'id', 'name', 'email', 'isAdmin', 'loginKeySalt', 'loginKeyHash',
          'publicKey', 'encryptedPrivateKey', 'privateKeyIv',
        )
        .where({ email })
        .first();
    },

    async findById(id) {
      return knex('USER').select(ADMIN_COLUMNS).where({ id }).first();
    },

    /**
     * Todos los usuarios ordenados por id, sin la contraseña.
     */
    async list() {
      return knex('USER').select(ADMIN_COLUMNS).orderBy('id');
    },

    /**
     * Inserta un usuario con la sal y el hash de su clave de login y su
     * material de claves, y lo devuelve sin nada de eso. Si el email ya
     * existe, propaga el error de restricción única de SQLite.
     *
     * `certify(user)` (paso 11) recibe { id, email, publicKey } con el id ya
     * asignado y devuelve el certificado σ_U en base64; se guarda en la misma
     * transacción, así que si falla no queda ningún usuario sin certificar.
     */
    async create({
      name, email, isAdmin, loginKeySalt, loginKeyHash, publicKey, encryptedPrivateKey, privateKeyIv,
    }, { certify } = {}) {
      return knex.transaction(async (trx) => {
        const [created] = await trx('USER')
          .insert({
            name, email, isAdmin, loginKeySalt, loginKeyHash, publicKey, encryptedPrivateKey, privateKeyIv,
          })
          .returning(ADMIN_COLUMNS);
        if (certify && publicKey) {
          const publicKeyCertificate = await certify({ id: created.id, email: created.email, publicKey });
          await trx('USER').where({ id: created.id }).update({ publicKeyCertificate });
        }
        return created;
      });
    },

    /**
     * Claves públicas certificadas de los usuarios `ids` que tienen clave y
     * certificado, ordenadas por id. Solo id, email, publicKey y
     * publicKeyCertificate.
     */
    async findPublicKeys(ids) {
      return knex('USER')
        .select('id', 'email', 'publicKey', 'publicKeyCertificate')
        .whereIn('id', ids)
        .whereNotNull('publicKey')
        .whereNotNull('publicKeyCertificate')
        .orderBy('id');
    },

    /**
     * Cambia el nombre. Devuelve true si el usuario existía.
     */
    async rename(id, name) {
      return (await knex('USER').where({ id }).update({ name })) > 0;
    },

    /**
     * Borra el usuario y, en la misma transacción, las tarjetas de las que es
     * propietario (la cascada elimina sus filas de USER_CARD). Devuelve true
     * si existía. Si pertenece a algún grupo (paso 12) lanza
     * MemberOfGroupError sin borrar nada; la comprobación va dentro de la
     * transacción para que no la adelante un alta de grupo simultánea.
     */
    async remove(id) {
      return knex.transaction(async (trx) => {
        if (await isGroupMember(trx, id)) throw new MemberOfGroupError();
        await deleteCardsOwnedBy(trx, id);
        return (await trx('USER').where({ id }).del()) > 0;
      });
    },
  };
}
