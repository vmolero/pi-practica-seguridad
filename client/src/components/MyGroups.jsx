import { useEffect, useState } from 'react';
import { listMyGroups } from '../api/groups.js';
import { SessionExpiredError } from '../api/http.js';

/**
 * Panel «Mis grupos» (paso 12), para cualquier usuario: los grupos a los que
 * pertenece, quién los administra y sus miembros. El servidor decide qué
 * grupos devuelve a partir del token; el cliente no envía ningún id.
 */
export default function MyGroups({ onSessionExpired }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [alert, setAlert] = useState('');

  useEffect(() => {
    let active = true;
    listMyGroups()
      .then((loaded) => {
        if (active) setGroups(loaded);
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof SessionExpiredError) onSessionExpired(error.message);
        else setAlert(error.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onSessionExpired]);

  return (
    <section className="service-panel" aria-labelledby="my-groups-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Grupos</p>
          <h2 id="my-groups-title">Mis grupos</h2>
        </div>
      </div>

      <div className="form-alert" role="alert" aria-live="assertive">
        {alert}
      </div>

      {loading && <p className="admin-empty">Cargando grupos…</p>}
      {!loading && !alert && groups.length === 0 && (
        <p className="admin-empty">No perteneces a ningún grupo</p>
      )}
      {!loading && groups.length > 0 && (
        <ul className="card-list group-list">
          {groups.map((group) => (
            <li key={group.id} className="card-row group-row">
              <div className="group-info">
                {/* React escapa el texto: el nombre del grupo no se interpreta como HTML. */}
                <strong>{group.name}</strong>
                <span className="group-meta">Administra: {group.createdBy.name}</span>
                <span className="group-members">
                  Miembros: {group.members.map((member) => member.name).join(', ')}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
