import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CARD_DAMAGED_MESSAGE, CardNotFoundError, createCard, createGroupCard, deleteCard, deleteGroupCard,
  listCards, revealCard, updateCard, updateGroupCard,
} from '../api/cards.js';
import { SessionExpiredError } from '../api/http.js';
import { formatExpiry, validateCardForm } from '../validation/card.js';

const EMPTY_FORM = { number: '', expiryMonth: '', expiryYear: '', cvv: '' };
const PERSONAL = 'personal';

/** Segundos que se ven los datos en claro de una tarjeta (paso 14, D7). */
export const REVEAL_SECONDS = 30;
export const REVEAL_ERROR = 'No se han podido descifrar los datos de esta tarjeta.';

// Los datos de las tarjetas solo viven en el estado de React: nunca se
// escriben en la consola ni en el almacenamiento del navegador. Llegan
// cifrados y cards.js los descifra; aquí solo hay resúmenes (últimos 4
// dígitos y caducidad) o, si una tarjeta no se puede abrir, `damaged`.
//
// Vista en claro (paso 14): «Ver datos» descifra en ese momento y guarda los
// datos de UNA tarjeta en `revealed`. Se vacía a los 30 s, con «Ocultar»,
// con otra «Ver datos», al editar o borrar, al ocultar la pestaña y al
// desmontar el panel (cierre de sesión). No hay botón de copiar.

/** "4111111111111111" → "4111 1111 1111 1111". */
export function groupDigits(number) {
  return number.replace(/(.{4})(?=.)/g, '$1 ');
}

const cardKey = (card) => `${card.group ? 'g' : 'p'}-${card.id}`;

/**
 * Campos de una tarjeta, compartidos por el formulario de alta y el de
 * edición. En la edición, un campo vacío significa "no cambiar".
 */
function CardFields({ idPrefix, values, errors, onChange, disabled, editing = false }) {
  const describedBy = (field) => (errors[field] ? `${idPrefix}-${field}-error` : undefined);
  const fieldError = (field) => errors[field] && (
    <p className="field-error" id={`${idPrefix}-${field}-error`}>{errors[field]}</p>
  );

  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-number`}>
          Número de tarjeta{editing && <span className="field-hint"> (déjalo vacío para no cambiarlo)</span>}
        </label>
        <input
          id={`${idPrefix}-number`}
          name="number"
          value={values.number}
          onChange={onChange}
          inputMode="numeric"
          autoComplete="cc-number"
          maxLength={32}
          placeholder="1234 5678 9012 3456"
          aria-invalid={Boolean(errors.number)}
          aria-describedby={describedBy('number')}
          disabled={disabled}
        />
        {fieldError('number')}
      </div>

      <fieldset className="field expiry-field">
        <legend>Caducidad</legend>
        <div className="expiry-inputs">
          <label className="visually-hidden" htmlFor={`${idPrefix}-month`}>Mes de caducidad</label>
          <input
            id={`${idPrefix}-month`}
            name="expiryMonth"
            value={values.expiryMonth}
            onChange={onChange}
            inputMode="numeric"
            autoComplete="cc-exp-month"
            maxLength={2}
            placeholder="MM"
            aria-invalid={Boolean(errors.expiry)}
            aria-describedby={describedBy('expiry')}
            disabled={disabled}
          />
          <span aria-hidden="true">/</span>
          <label className="visually-hidden" htmlFor={`${idPrefix}-year`}>Año de caducidad</label>
          <input
            id={`${idPrefix}-year`}
            name="expiryYear"
            value={values.expiryYear}
            onChange={onChange}
            inputMode="numeric"
            autoComplete="cc-exp-year"
            maxLength={4}
            placeholder="AAAA"
            aria-invalid={Boolean(errors.expiry)}
            aria-describedby={describedBy('expiry')}
            disabled={disabled}
          />
        </div>
        {fieldError('expiry')}
      </fieldset>

      <div className="field cvv-field">
        <label htmlFor={`${idPrefix}-cvv`}>
          CVV{editing && <span className="field-hint"> (déjalo vacío para no cambiarlo)</span>}
        </label>
        <input
          id={`${idPrefix}-cvv`}
          name="cvv"
          type="password"
          value={values.cvv}
          onChange={onChange}
          inputMode="numeric"
          autoComplete="cc-csc"
          maxLength={4}
          aria-invalid={Boolean(errors.cvv)}
          aria-describedby={describedBy('cvv')}
          disabled={disabled}
        />
        {fieldError('cvv')}
      </div>

      {errors.form && <p className="field-error">{errors.form}</p>}
    </>
  );
}

/**
 * Dashboard de tarjetas del propio usuario: lista enmascarada, alta,
 * modificación y borrado. Lo ven todos los usuarios; el servidor solo
 * devuelve y deja cambiar las tarjetas propias, y nunca puede leerlas.
 */
export default function CardDashboard({ user, onSessionExpired }) {
  const [cards, setCards] = useState([]);
  const [groupCards, setGroupCards] = useState([]);
  const [groups, setGroups] = useState([]);
  const [target, setTarget] = useState(PERSONAL); // «Guardar en»: PERSONAL o el id de un grupo
  const [revealed, setRevealed] = useState(null); // { key, number, expiry, cvv, expiresAt }
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [alert, setAlert] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [creating, setCreating] = useState(false);
  // Tarjeta en edición (una a la vez) y tarjeta pendiente de confirmar el borrado.
  const [editing, setEditing] = useState(null); // { id, values, errors }
  const [confirmingId, setConfirmingId] = useState(null);
  const [busyId, setBusyId] = useState(null);

  // Trata el fallo de cualquier operación: sesión caducada → vuelta al login;
  // tarjeta inexistente → se quita de la lista; resto → mensaje en la alerta.
  function handleError(error, cardId) {
    if (error instanceof SessionExpiredError) {
      onSessionExpired(error.message);
      return;
    }
    if (error instanceof CardNotFoundError && cardId) {
      setCards((current) => current.filter((card) => card.id !== cardId));
      setGroupCards((current) => current.filter((card) => card.id !== cardId));
      setEditing(null);
      setConfirmingId(null);
    }
    setAlert(error.message);
  }

  // Cada «Ver datos» u ocultación invalida los descifrados aún pendientes:
  // si se pulsa otra tarjeta (u «Ocultar») antes de que termine, el
  // resultado anterior se descarta y no llega a mostrarse.
  const revealRequest = useRef(0);
  const hide = useCallback(() => {
    revealRequest.current += 1;
    setRevealed(null);
  }, []);

  useEffect(() => {
    let active = true;
    listCards()
      .then((loaded) => {
        if (!active) return;
        setCards(loaded.cards);
        setGroupCards(loaded.groupCards);
        setGroups(loaded.groups);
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

  // Cuenta atrás de la vista en claro: al llegar a cero se ocultan los datos.
  useEffect(() => {
    if (!revealed) return undefined;
    const tick = () => {
      const current = Date.now();
      if (current >= revealed.expiresAt) hide();
      else setNow(current);
    };
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [revealed, hide]);

  // Pestaña oculta → se ocultan los datos. Al desmontar (cierre de sesión),
  // el estado desaparece con el componente.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hide();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      hide();
    };
  }, [hide]);

  async function handleReveal(card) {
    setAlert('');
    hide();
    const request = revealRequest.current;
    try {
      const clear = await revealCard(card);
      // Otra petición, «Ocultar» o la pestaña oculta mientras se descifraba:
      // no se muestra nada.
      if (request !== revealRequest.current || document.visibilityState === 'hidden') return;
      const start = Date.now();
      setNow(start);
      setRevealed({ key: cardKey(card), ...clear, expiresAt: start + REVEAL_SECONDS * 1000 });
    } catch (error) {
      if (error instanceof SessionExpiredError) handleError(error);
      else setAlert(REVEAL_ERROR);
    }
  }

  // Grupos en los que el usuario puede guardar: los que ha creado siendo
  // administrador. Si su K_G no se abrió, el alta avisa con un error. El
  // servidor vuelve a comprobarlo todo.
  const writableGroups = user?.isAdmin
    ? groups.filter((group) => group.createdBy?.id === user.id)
    : [];
  const replaceIn = (setter, updated) => setter((current) => current.map((c) => (c.id === updated.id ? updated : c)));

  function updateField(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  }

  async function handleCreate(event) {
    event.preventDefault();
    if (creating) return;
    setAlert('');
    const { errors, data } = validateCardForm(form);
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setCreating(true);
    try {
      const group = writableGroups.find((candidate) => String(candidate.id) === String(target));
      if (group) {
        const created = await createGroupCard(group, data);
        setGroupCards((current) => [...current, created]);
      } else {
        const created = await createCard(data);
        setCards((current) => [...current, created]);
      }
      setForm(EMPTY_FORM);
    } catch (error) {
      // Se conservan el número y la caducidad; el CVV se borra siempre.
      setForm((current) => ({ ...current, cvv: '' }));
      handleError(error);
    } finally {
      setCreating(false);
    }
  }

  function startEditing(card) {
    setAlert('');
    setConfirmingId(null);
    hide();
    setEditing({
      key: cardKey(card),
      id: card.id,
      values: { number: '', expiryMonth: String(card.expiryMonth), expiryYear: String(card.expiryYear), cvv: '' },
      errors: {},
    });
  }

  function updateEditingField(event) {
    const { name, value } = event.target;
    setEditing((current) => ({ ...current, values: { ...current.values, [name]: value } }));
  }

  async function handleUpdate(event, card) {
    event.preventDefault();
    if (!editing || busyId) return;
    setAlert('');

    // La caducidad viene rellenada: si no ha cambiado, no se envía.
    const values = { ...editing.values };
    if (Number(values.expiryMonth) === card.expiryMonth && Number(values.expiryYear) === card.expiryYear) {
      values.expiryMonth = '';
      values.expiryYear = '';
    }
    const { errors, data } = validateCardForm(values, new Date(), { partial: true });
    if (Object.keys(errors).length > 0) {
      setEditing((current) => ({ ...current, errors }));
      return;
    }

    setBusyId(card.id);
    try {
      if (card.group) replaceIn(setGroupCards, await updateGroupCard(card, data));
      else replaceIn(setCards, await updateCard(card, data));
      setEditing(null);
    } catch (error) {
      setEditing((current) => current && { ...current, values: { ...current.values, cvv: '' }, errors: {} });
      handleError(error, card.id);
    } finally {
      setBusyId(null);
    }
  }

  function startConfirming(card) {
    setAlert('');
    setEditing(null);
    hide();
    setConfirmingId(cardKey(card));
  }

  async function handleDelete(card) {
    if (busyId) return;
    setAlert('');
    setBusyId(card.id);
    try {
      if (card.group) {
        await deleteGroupCard(card);
        setGroupCards((current) => current.filter((candidate) => candidate.id !== card.id));
      } else {
        await deleteCard(card.id);
        setCards((current) => current.filter((candidate) => candidate.id !== card.id));
      }
      setConfirmingId(null);
    } catch (error) {
      handleError(error, card.id);
    } finally {
      setBusyId(null);
    }
  }

  // Fila de una tarjeta, propia o de grupo.
  function renderCard(card) {
    const key = cardKey(card);
    const isEditing = editing?.key === key;
    const isConfirming = confirmingId === key;
    const busy = busyId === card.id;
    const canManage = !card.group || card.canManage;
    const shown = revealed?.key === key ? revealed : null;
    const label = card.damaged ? 'Tarjeta dañada' : `Tarjeta terminada en ${card.last4}`;
    const secondsLeft = shown ? Math.max(0, Math.ceil((shown.expiresAt - now) / 1000)) : 0;

    return (
      <li key={key} className="card-row" data-kind={card.group ? 'group' : 'personal'}>
        <div className="card-summary">
          {card.damaged ? (
            <span className="card-number card-damaged" role="status">{CARD_DAMAGED_MESSAGE}</span>
          ) : shown ? (
            <>
              <span className="card-number card-revealed" aria-label={`Número completo de la ${label.toLowerCase()}`}>
                {groupDigits(shown.number)}
              </span>
              <span className="card-expiry">Caduca {shown.expiry} · CVV <span className="card-cvv">{shown.cvv}</span></span>
              <span className="card-countdown" aria-live="polite">Se ocultará en {secondsLeft} s</span>
            </>
          ) : (
            <>
              <span className="card-number" aria-label={label}>
                •••• {card.last4}
              </span>
              <span className="card-expiry">Caduca {formatExpiry(card.expiryMonth, card.expiryYear)}</span>
            </>
          )}
          {/* React escapa el texto: el nombre del grupo no se interpreta como HTML. */}
          {card.group && <span className="card-group">Grupo: {card.group.name}</span>}
        </div>

        {isEditing ? (
          <form className="card-edit-form" onSubmit={(event) => handleUpdate(event, card)} noValidate>
            <CardFields
              idPrefix={`edit-${card.id}`}
              values={editing.values}
              errors={editing.errors}
              onChange={updateEditingField}
              disabled={busy}
              editing
            />
            <div className="row-actions">
              <button type="submit" disabled={busy}>Guardar</button>
              <button type="button" className="secondary" onClick={() => setEditing(null)} disabled={busy}>
                Cancelar
              </button>
            </div>
          </form>
        ) : (
          <div className="row-actions">
            {isConfirming ? (
              <>
                <span className="confirm-text">
                  {card.damaged ? '¿Eliminar la tarjeta dañada?' : `¿Eliminar la tarjeta •••• ${card.last4}?`}
                </span>
                <button type="button" className="danger" onClick={() => handleDelete(card)} disabled={busy}>
                  Confirmar
                </button>
                <button type="button" className="secondary" onClick={() => setConfirmingId(null)} disabled={busy}>
                  Cancelar
                </button>
              </>
            ) : (
              <>
                {!card.damaged && (shown ? (
                  <button type="button" className="secondary" onClick={hide} aria-label={`Ocultar los datos de la ${label.toLowerCase()}`}>
                    Ocultar
                  </button>
                ) : (
                  <button type="button" className="secondary" onClick={() => handleReveal(card)} aria-label={`Ver los datos de la ${label.toLowerCase()}`}>
                    Ver datos
                  </button>
                ))}
                {canManage && !card.damaged && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => startEditing(card)}
                    aria-label={`Editar la ${label.toLowerCase()}`}
                  >
                    Editar
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => startConfirming(card)}
                    aria-label={`Eliminar la ${label.toLowerCase()}`}
                  >
                    Eliminar
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <section className="service-panel card-panel" aria-labelledby="cards-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Tu cartera</p>
          <h2 id="cards-title">Mis tarjetas</h2>
        </div>
      </div>

      <div className="form-alert" role="alert" aria-live="assertive">
        {alert}
      </div>

      {loading && <p className="admin-empty">Cargando tarjetas…</p>}
      {!loading && cards.length === 0 && groupCards.length === 0 && (
        <p className="admin-empty">Todavía no has guardado ninguna tarjeta.</p>
      )}
      {!loading && cards.length + groupCards.length > 0 && (
        <ul className="card-list" aria-label="Tus tarjetas">
          {cards.map(renderCard)}
          {groupCards.map(renderCard)}
        </ul>
      )}

      {!loading && (
        <form className="login-form admin-form" onSubmit={handleCreate} noValidate>
          <h3>Añadir una tarjeta</h3>
          {writableGroups.length > 0 && (
            <div className="field">
              <label htmlFor="new-card-target">Guardar en</label>
              <select
                id="new-card-target"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                disabled={creating}
              >
                <option value={PERSONAL}>Mis tarjetas</option>
                {writableGroups.map((group) => (
                  <option key={group.id} value={String(group.id)}>Grupo: {group.name}</option>
                ))}
              </select>
            </div>
          )}
          <CardFields
            idPrefix="new-card"
            values={form}
            errors={formErrors}
            onChange={updateField}
            disabled={creating}
          />
          <button type="submit" disabled={creating}>
            {creating ? 'Guardando…' : 'Guardar tarjeta'}
          </button>
        </form>
      )}
    </section>
  );
}
