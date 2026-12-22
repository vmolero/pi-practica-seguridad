import { toCreatedContract, toMemberContract } from '../domain/contract.js';
import { ContractExistsError } from '../infrastructure/database/group-contract-repository.js';
import {
  GroupNotCreatedByUserError, KeyVersionMismatchError,
} from '../infrastructure/database/group-card-repository.js';
import {
  GroupContractExistsError, GroupContractNotFoundError, GroupKeyVersionError, GroupNotFoundError,
} from './errors.js';

/**
 * Servicio de contratos de grupo (paso 15).
 * - create: solo el administrador que creó el grupo (las rutas ya exigen el
 *   rol; el repositorio comprueba el creador en la transacción). Para
 *   cualquier otro, el grupo no existe.
 * - findForMember: cualquier miembro. Para quien no lo es, igual que si no
 *   hubiera contrato.
 * El contrato llega y sale cifrado.
 */
export function createGroupContractService({ groupContractRepository }) {
  return {
    async create(user, groupId, data) {
      try {
        return toCreatedContract(await groupContractRepository.createForCreator(groupId, user.id, data));
      } catch (error) {
        if (error instanceof GroupNotCreatedByUserError) throw new GroupNotFoundError();
        if (error instanceof KeyVersionMismatchError) throw new GroupKeyVersionError();
        if (error instanceof ContractExistsError) throw new GroupContractExistsError();
        throw error;
      }
    },

    async findForMember(user, groupId) {
      const row = await groupContractRepository.findForMember(groupId, user.id);
      if (!row) throw new GroupContractNotFoundError();
      return toMemberContract(row);
    },
  };
}
