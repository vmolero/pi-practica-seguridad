import { useEffect, useState } from 'react';
import { SessionExpiredError } from '../api/http.js';
import { cargarClavesDeGrupos } from '../api/group-keys.js';
import { descargarContrato } from '../api/groups.js';

export const KEY_OPEN = 'Clave del grupo abierta';
export const KEY_FAILED = 'No se ha podido abrir la clave de este grupo';
export const NO_CONTRACT = 'Sin contrato';

/**
 * Panel «Mis grupos» (pasos 12 y 13), para cualquier usuario: los grupos a
 * los que pertenece, quién los administra, sus miembros y si su clave de
 * grupo K_G se ha abierto. El servidor decide qué grupos devuelve a partir
 * del token; el cliente no envía ningún id.
 *
 * Paso 15: «Descargar contrato» abre el contrato con K_G, comprueba h_C y lo
 * descarga como .md; después muestra la huella de h_C. El texto del contrato
 * nunca se muestra en la página.
 */
export default function MyGroups({ onSessionExpired }) {
  const [groups, setGroups] = useState([]);
  const [keyState, setKeyState] = useState(() => new Map());
  const [loading, setLoading] = useState(true);
  const [alert, setAlert] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [fingerprints, setFingerprints] = useState(() => new Map());
  const [contractErrors, setContractErrors] = useState(() => new Map());

  useEffect(() => {
    let active = true;
    // Misma carga que «Mis tarjetas» (paso 14): una vez por sesión.
    cargarClavesDeGrupos()
      .then(({ groups: loaded, estado }) => {
        if (!active) return;
        setGroups(loaded);
        setKeyState(estado);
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

  async function handleDownload(groupId) {
    if (downloadingId) return;
    setDownloadingId(groupId);
    setContractErrors((current) => {
      const next = new Map(current);
      next.delete(groupId);
      return next;
    });
    try {
      const huella = await descargarContrato(groupId);
      setFingerprints((current) => new Map(current).set(groupId, huella));
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        onSessionExpired(error.message);
        return;
      }
      setContractErrors((current) => new Map(current).set(groupId, error.message));
    } finally {
      setDownloadingId(null);
    }
  }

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
                {keyState.has(group.id) && (
                  <span className="group-key" data-state={keyState.get(group.id) ? 'open' : 'failed'}>
                    {keyState.get(group.id) ? KEY_OPEN : KEY_FAILED}
                  </span>
                )}
                {!group.hasContract && <span className="group-contract" data-state="no">{NO_CONTRACT}</span>}
                {fingerprints.has(group.id) && (
                  <span className="group-contract">
                    Huella del contrato (SHA-256): <code className="fingerprint">{fingerprints.get(group.id)}</code>
                  </span>
                )}
                {contractErrors.has(group.id) && (
                  <span className="group-contract" data-state="failed" role="alert">{contractErrors.get(group.id)}</span>
                )}
              </div>
              {group.hasContract && (
                <div className="row-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => handleDownload(group.id)}
                    disabled={downloadingId !== null}
                    aria-label={`Descargar el contrato del grupo ${group.name}`}
                  >
                    {downloadingId === group.id ? 'Abriendo…' : 'Descargar contrato'}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
