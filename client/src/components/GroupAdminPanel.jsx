import { useEffect, useState } from 'react';
import { ForbiddenError, getCertifiedPublicKeys, listUsers } from '../api/admin-users.js';
import { createGroup, deleteGroup, listAdminGroups } from '../api/groups.js';
import { SessionExpiredError } from '../api/http.js';
import { envolverClaveParaMiembros } from '../security/claves-grupo.js';
import { obtenerClaveServidor } from '../security/clave-servidor.js';

const MAX_NAME_LENGTH = 100;
export const NO_MEMBERS_SELECTED = 'Elige al menos un miembro además de ti.';
export const SELF_NOT_FOUND = 'No se ha encontrado tu usuario en la lista. Recarga la página.';

/**
 * Sección «Grupos» del panel de administración (pasos 12 y 13): crear un
 * grupo con casillas de miembros, ver los que he creado y borrarlos con
 * confirmación. Al crear, el navegador pide las claves públicas certificadas
 * de todos los miembros (yo incluido), verifica cada σ_U con K_S, genera K_G
 * y envía solo sus envolturas. Solo se monta para administradores; el
 * servidor comprueba el rol y que el grupo sea mío en cada petición.
 * `currentEmail` (yo) se excluye de las casillas porque el servidor me añade siempre.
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
      const members = await envolverClaveParaMiembros(K_S, miembros, claves);
      const group = await createGroup({ name: name.trim(), members });
      setGroups((current) => [...current, group]);
      setName('');
      setSelected(new Set());
    } catch (error) {
      handleError(error);
    } finally {
      setCreating(false);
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
                </div>
                {!forbidden && (
                  <div className="row-actions">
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
