import { useEffect, useState } from 'react';
import { ForbiddenError, getCertifiedPublicKeys, listUsers } from '../api/admin-users.js';
import { cargarClavesDeGrupos } from '../api/group-keys.js';
import { createContract, createGroup, deleteGroup, listAdminGroups } from '../api/groups.js';
import { SessionExpiredError } from '../api/http.js';
import { getGroupKey, setGroupKey } from '../api/session.js';
import { rellenarContrato } from '../contrato/plantilla.js';
import { envolverClaveParaMiembros } from '../security/claves-grupo.js';
import { obtenerClaveServidor } from '../security/clave-servidor.js';
import { cifrarContrato } from '../security/contrato.js';

const MAX_NAME_LENGTH = 100;
export const NO_MEMBERS_SELECTED = 'Elige al menos un miembro además de ti.';
export const SELF_NOT_FOUND = 'No se ha encontrado tu usuario en la lista. Recarga la página.';
export const NO_GROUP_KEY = 'No tienes la clave de este grupo en la sesión. Vuelve a iniciar sesión.';
export const CONTRACT_FAILED = 'El grupo se ha creado, pero no se ha podido guardar su contrato';

/**
 * Genera el contrato del grupo (paso 15): rellena la plantilla con el nombre,
 * los miembros y el administrador, lo cifra con una K_C nueva envuelta con
 * K_G y envía solo el resultado cifrado. El texto en claro no sale de aquí.
 */
async function enviarContrato(group, K_G, administrador) {
  const texto = rellenarContrato({ grupo: group.name, miembros: group.members, administrador, fecha: new Date() });
  return createContract(group.id, await cifrarContrato(K_G, group.id, group.keyVersion, texto));
}

/**
 * Sección «Grupos» del panel de administración (pasos 12 y 13): crear un
 * grupo con casillas de miembros, ver los que he creado y borrarlos con
 * confirmación. Al crear, el navegador pide las claves públicas certificadas
 * de todos los miembros (yo incluido), verifica cada σ_U con K_S, genera K_G
 * y envía solo sus envolturas. Solo se monta para administradores; el
 * servidor comprueba el rol y que el grupo sea mío en cada petición.
 * `currentEmail` (yo) se excluye de las casillas porque el servidor me añade siempre.
 *
 * Paso 15: tras crear el grupo, guarda su K_G (no exportable) en la sesión y
 * envía su contrato cifrado. Si eso falla, o el grupo es anterior, ofrece
 * «Generar contrato».
 */
export default function GroupAdminPanel({ currentEmail, onSessionExpired }) {
  const [groups, setGroups] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [alert, setAlert] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [creating, setCreating] = useState(false);
  const [confirmingId, setConfirmingId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [contractId, setContractId] = useState(null);

  function handleError(error) {
    if (error instanceof SessionExpiredError) {
      onSessionExpired(error.message);
      return;
    }
    if (error instanceof ForbiddenError) {
      setForbidden(true);
      setConfirmingId(null);
    }
    setAlert(error.message);
  }

  useEffect(() => {
    let active = true;
    Promise.all([listAdminGroups(), listUsers()])
      .then(([loadedGroups, loadedUsers]) => {
        if (!active) return;
        setGroups(loadedGroups);
        setUsers(loadedUsers);
      })
      .catch((error) => {
        if (active) handleError(error);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // handleError solo usa setters y onSessionExpired, que es estable.
  }, [onSessionExpired]);

  function toggleMember(id) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleCreate(event) {
    event.preventDefault();
    if (creating) return;
    setAlert('');
    if (selected.size === 0) {
      setAlert(NO_MEMBERS_SELECTED);
      return;
    }
    const self = users.find((user) => user.email === currentEmail);
    if (!self) {
      setAlert(SELF_NOT_FOUND);
      return;
    }
    setCreating(true);
    try {
      const miembros = [self, ...users.filter((user) => selected.has(user.id))];
      const [K_S, claves] = await Promise.all([
        obtenerClaveServidor(),
        getCertifiedPublicKeys(miembros.map((user) => user.id)),
      ]);
      // Verifica σ_U de cada uno y envuelve K_G; si alguno falla, no se envía nada.
      const { envolturas, K_G } = await envolverClaveParaMiembros(K_S, miembros, claves);
      const group = await createGroup({ name: name.trim(), members: envolturas });
      setGroupKey(group.id, K_G);
      setGroups((current) => [...current, group]);
      setName('');
      setSelected(new Set());
      try {
        await enviarContrato(group, K_G, self);
        markContract(group.id);
      } catch (error) {
        if (error instanceof SessionExpiredError) throw error;
        setAlert(`${CONTRACT_FAILED} (${error.message.replace(/\.$/, '')}). Usa «Generar contrato».`);
      }
    } catch (error) {
      handleError(error);
    } finally {
      setCreating(false);
    }
  }

  function markContract(id) {
    setGroups((current) => current.map((group) => (group.id === id ? { ...group, hasContract: true } : group)));
  }

  /** «Generar contrato» para un grupo propio que no lo tiene. */
  async function handleGenerateContract(group) {
    if (contractId) return;
    setAlert('');
    const self = users.find((user) => user.email === currentEmail);
    if (!self) {
      setAlert(SELF_NOT_FOUND);
      return;
    }
    setContractId(group.id);
    try {
      // K_G puede no estar aún en la sesión si «Mis grupos» no ha terminado de cargar.
      if (!getGroupKey(group.id)) await cargarClavesDeGrupos();
      const K_G = getGroupKey(group.id);
      if (!K_G) {
        setAlert(NO_GROUP_KEY);
        return;
      }
      await enviarContrato(group, K_G, self);
      markContract(group.id);
    } catch (error) {
      handleError(error);
    } finally {
      setContractId(null);
    }
  }

  async function handleDelete(id) {
    setAlert('');
    setBusyId(id);
    try {
      await deleteGroup(id);
      setGroups((current) => current.filter((group) => group.id !== id));
      setConfirmingId(null);
    } catch (error) {
      handleError(error);
    } finally {
      setBusyId(null);
    }
  }

  const candidates = users.filter((user) => user.email !== currentEmail);

  return (
    <section className="service-panel admin-panel" aria-labelledby="group-admin-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Administración</p>
          <h2 id="group-admin-title">Grupos</h2>
        </div>
      </div>

      <div className="form-alert" role="alert" aria-live="assertive">
        {alert}
      </div>

      {loading && <p className="admin-empty">Cargando grupos…</p>}
      {!loading && !forbidden && groups.length === 0 && (
        <p className="admin-empty">Todavía no has creado ningún grupo</p>
      )}
      {!loading && groups.length > 0 && (
        <ul className="card-list group-list">
          {groups.map((group) => {
            const isConfirming = confirmingId === group.id;
            const busy = busyId === group.id;
            return (
              <li key={group.id} className="card-row group-row">
                <div className="group-info">
                  <strong>{group.name}</strong>
                  <span className="group-members">
                    Miembros: {group.members.map((member) => member.name).join(', ')}
                  </span>
                  <span className="group-contract" data-state={group.hasContract ? 'yes' : 'no'}>
                    {group.hasContract ? 'Con contrato' : 'Sin contrato'}
                  </span>
                </div>
                {!forbidden && (
                  <div className="row-actions">
                    {!group.hasContract && !isConfirming && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => handleGenerateContract(group)}
                        disabled={contractId !== null}
                        aria-label={`Generar el contrato del grupo ${group.name}`}
                      >
                        {contractId === group.id ? 'Generando…' : 'Generar contrato'}
                      </button>
                    )}
                    {isConfirming ? (
                      <>
                        <span className="confirm-text">¿Eliminar el grupo {group.name}?</span>
                        <button type="button" className="danger" onClick={() => handleDelete(group.id)} disabled={busy}>
                          Confirmar
                        </button>
                        <button type="button" className="secondary" onClick={() => setConfirmingId(null)} disabled={busy}>
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="danger"
                        onClick={() => setConfirmingId(group.id)}
                        aria-label={`Eliminar el grupo ${group.name}`}
                      >
                        Eliminar
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!forbidden && !loading && (
        <form className="login-form admin-form" onSubmit={handleCreate}>
          <h3>Crear un grupo</h3>
          <div className="field">
            <label htmlFor="new-group-name">Nombre del grupo</label>
            <input id="new-group-name" value={name} onChange={(event) => setName(event.target.value)}
              maxLength={MAX_NAME_LENGTH} required disabled={creating} />
            <span className="field-hint">Se guarda sin cifrar: no pongas datos sensibles en el nombre.</span>
          </div>
          <fieldset className="member-picker" disabled={creating}>
            <legend>Miembros (tú se te añade siempre)</legend>
            {candidates.length === 0 && <p className="admin-empty">No hay otros usuarios</p>}
            {candidates.map((user) => (
              <label key={user.id} className="checkbox-field">
                <input type="checkbox" checked={selected.has(user.id)} onChange={() => toggleMember(user.id)} />
                {user.name} ({user.email})
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={creating}>
            {creating ? 'Verificando claves…' : 'Crear grupo'}
          </button>
        </form>
      )}
    </section>
  );
}
