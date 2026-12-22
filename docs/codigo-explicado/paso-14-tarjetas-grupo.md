# Código explicado · Paso 14: tarjetas de grupo

> Cambio OpenSpec `openspec/changes/archive/2026-12-22-paso-14-tarjetas-grupo`. Diagramas en
> [diagrama-secuencia-tarjeta-grupo.md](../diagrama-secuencia-tarjeta-grupo.md).
> Las decisiones D1 a D8 están en el `design.md` del cambio; aquí se ve cómo
> queda cada una en el código real. Revisión criptográfica en
> [revisiones/paso-14-revision-criptografica.md](../revisiones/paso-14-revision-criptografica.md).

El paso 13 dio a cada grupo una clave `K_G` que solo tienen sus miembros. Este
paso la usa por primera vez: una tarjeta de grupo se cifra igual que una
personal (paso 10), pero su clave `K_t` no se envuelve con la clave pública de
un usuario sino con `K_G`. Cualquier miembro la abre; solo el administrador
que creó el grupo la escribe. El panel añade además la **vista en claro**:
ver el número completo y el CVV de una tarjeta durante 30 segundos.

```
K_t      ← 32 bytes aleatorios (AES-256)
c_x      = AES-256-GCM(K_t, VI_x, m_x, AAD = "<id>:<campo>")     sin cambios (paso 10)
AAD_w    = "tarjeta:" ‖ id ‖ ":v" ‖ v
w_t,G    = AES-256-GCM(K_G, VI_w, K_t, AAD_w)                    48 bytes
```

## Por qué estos algoritmos

### Envolver `K_t` con `K_G`, y no con la clave de cada miembro

Es la decisión D1 del roadmap, que el paso 13 dejó preparada.

| Opción | Alta de una tarjeta | Alta de un miembro | Tamaño guardado |
|---|---|---|---|
| `K_t` envuelta con `K_U` de cada miembro (RSA-OAEP) | `n` cifrados RSA, tras verificar `n` certificados | Reenvolver todas las tarjetas del grupo | 256 bytes × miembros |
| **`K_t` envuelta con `K_G` (AES-GCM)** | Un cifrado AES | Una envoltura RSA de `K_G` (paso 13) | 48 + 12 bytes |
| Valores cifrados directamente con `K_G` | Tres cifrados AES | Igual | Sin envoltura |

La tercera parece la más sencilla, pero se descarta: al rotar `K_G` en el
paso 16 habría que recifrar los valores de todas las tarjetas, y `K_G` pasaría
a cifrar datos además de claves. Con una `K_t` por tarjeta, rotar solo exige
reenvolver 32 bytes por tarjeta, y `K_G` conserva un único uso
(`wrapKey`/`unwrapKey`, mínimo privilegio).

### Envoltura: AES-256-GCM con VI aleatorio y AAD

`K_G` ya es una clave AES-256 con usos `wrapKey` y `unwrapKey` (paso 13).
`subtle.wrapKey('raw', K_t, K_G, {name: 'AES-GCM', iv, additionalData})` es
exactamente cifrar los 32 bytes de `K_t` con GCM. El resultado son 32 bytes
cifrados más 16 de etiqueta: 48 bytes.

| Alternativa | Por qué no |
|---|---|
| AES-KW (RFC 3394), el algoritmo «de envolver claves» | Es determinista y **no admite datos asociados**: no podría ligar la envoltura al id de la tarjeta ni a la versión de `K_G`. El servidor podría intercambiar envolturas entre tarjetas sin que nadie lo notara. |
| AES-CBC + HMAC | Cifrado autenticado hecho a mano: dos claves que derivar y un orden (cifrar y luego MAC) que hay que acertar. GCM lo da en una sola primitiva de Web Crypto. |
| VI determinista o contador | `K_G` cifra muchas envolturas, en navegadores distintos, sin un contador compartido. Un VI repetido con GCM revela el XOR de los textos y permite falsificar etiquetas. Un VI aleatorio de 96 bits tiene una probabilidad de colisión despreciable para los pocos miles de tarjetas de un grupo (límite del NIST: 2³² mensajes por clave). |
| ChaCha20-Poly1305 | Igual de seguro, pero Web Crypto no lo ofrece. |

### El AAD: `tarjeta:<id>:v<v>`

El AAD no se cifra, pero entra en la etiqueta GCM. Si al abrir no es el
mismo, la apertura falla.

- **id**: un servidor malicioso no puede poner la envoltura de una tarjeta en
  otra. Tampoco puede combinar la envoltura de una con los valores de otra:
  los valores llevan su propio AAD `"<id>:<campo>"`.
- **versión**: una envoltura hecha con la `K_G` de la versión 1 no se acepta
  como si fuera de la 2. El paso 16 (rotación) lo necesita.
- **prefijo `tarjeta:`**: separa dominios. El paso 15 envolverá la clave del
  contrato con la misma `K_G`, con otro prefijo (`contrato:`), y una
  envoltura nunca se abrirá en el sitio de la otra.
- **id en minúsculas**: el servidor guarda el id en minúsculas. Si el AAD
  usara el id tal como llega, una tarjeta enviada con un UUID en mayúsculas
  no se podría volver a abrir.

### `K_t` del miembro: no exportable

`unwrapKey` devuelve directamente una `CryptoKey` no exportable. En el
navegador de un miembro los bytes de `K_t` nunca aparecen en JavaScript. Solo
el navegador del administrador, al crear la tarjeta, los tiene un momento
(sección 1).

## 1. Cifrar una tarjeta de grupo (D1, D2)

`client/src/security/tarjetas-cifradas.js`:

```js
export const GROUP_WRAPPED_KEY_LENGTH = KEY_LENGTH + TAG_LENGTH / 8; // 48

const esVersion = (v) => Number.isSafeInteger(v) && v >= 1;

/** AAD_w: bytes UTF-8 de "tarjeta:<id en minúsculas>:v<v>". */
export function aadEnvolturaGrupo(id, keyVersion) {
  if (!esVersion(keyVersion)) throw new TypeError('Versión de clave no válida');
  return encoder.encode(`tarjeta:${String(id).toLowerCase()}:v${keyVersion}`);
}

export async function cifrarTarjetaGrupo(K_G, keyVersion, { id, number, expiry, cvv }) {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  try {
    const K_t = await importarClaveTarjeta(raw);                 // no exportable
    const values = await cifrarValores(K_t, id, { number, expiry, cvv });
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const exportable = await subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt']);
    const wrapped = await subtle.wrapKey('raw', exportable, K_G, algoritmoEnvoltura(id, keyVersion, iv));
    return { id, ...values, wrappedKey: toBase64(wrapped), wrappedKeyIv: toBase64(iv), keyVersion };
  } finally {
    raw.fill(0);
  }
}
```

- **Los valores se cifran con el código del paso 10 sin tocarlo**
  (`cifrarValores`): mismo relleno, mismos tamaños (35, 23 y 20 bytes) y
  mismo AAD. Por eso el servidor valida los valores con la misma función que
  las tarjetas personales (sección 3).
- **Dos copias de `K_t`.** `wrapKey` exige una clave `extractable: true`. Los
  valores se cifran con la copia no exportable, y la exportable se crea solo
  para la envoltura, con el único uso `encrypt`, y no sale de la función.
- **`raw.fill(0)` en un `finally`** sobrescribe los bytes de `K_t` también si
  falla el cifrado o la envoltura (test «borra los bytes de K_t al terminar,
  también si falla la envoltura»). Es un esfuerzo razonable, no una garantía: el motor de
  JavaScript puede haber copiado el buffer.
- **Un VI nuevo para la envoltura**, distinto de los tres de los valores.

## 2. Abrir y descifrar (D2)

```js
export async function abrirClaveTarjetaGrupo(K_G, { id, wrappedKey, wrappedKeyIv, keyVersion }) {
  try {
    const wrapped = fromBase64(wrappedKey);
    const iv = fromBase64(wrappedKeyIv);
    if (wrapped.length !== GROUP_WRAPPED_KEY_LENGTH || iv.length !== IV_LENGTH) throw new TarjetaCifradaError();
    return await subtle.unwrapKey(
      'raw', wrapped, K_G, algoritmoEnvoltura(id, keyVersion, iv),
      'AES-GCM', false, ['encrypt', 'decrypt'],
    );
  } catch {
    throw new TarjetaCifradaError();
  }
}

export async function descifrarTarjetaGrupo(K_G, card) {
  const K_t = await abrirClaveTarjetaGrupo(K_G, card);
  const { number, expiry, cvv } = card;
  return descifrarValores(K_t, card.id, { number, expiry, cvv });
}
```

- **Tamaños antes de abrir.** Una envoltura de 256 bytes (una `w_U` del paso
  10) o un VI de 16 se rechazan sin llegar a GCM. Hay un test que intenta
  abrir una `w_U` real como `w_t,G`.
- **`extractable: false`** y usos `encrypt` y `decrypt`: `decrypt` para leer y
  `encrypt` para que el administrador pueda editar la tarjeta sin volver a
  envolverla (`updateGroupCard` en `api/cards.js`).
- **Un solo error, sin causa.** Otra `K_G`, otro id, otra versión, un byte
  cambiado o base64 roto acaban todos en `TarjetaCifradaError`. El panel
  muestra «Tarjeta dañada» y no da pistas sobre qué falló.
- **Sin datos parciales.** `descifrarValores` descifra los tres valores o
  lanza; nunca devuelve una tarjeta a medias.

## 3. Validar la forma en el servidor (D4)

El servidor no puede abrir nada, pero sí comprobar que llega **exactamente**
lo que produce `cifrarTarjetaGrupo`.
`server/src/infrastructure/http/group-card-request.js`:

```js
export const GROUP_WRAPPED_KEY_LENGTH = 48;
export const WRAPPED_KEY_IV_LENGTH = 12;

const CREATE_FIELDS = new Set(['id', 'number', 'expiry', 'cvv', 'wrappedKey', 'wrappedKeyIv', 'keyVersion']);

export function parseCreateGroupCardRequest(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  if (!Object.keys(body).every((key) => CREATE_FIELDS.has(key))) return null;
  if (base64Length(body.wrappedKey) !== GROUP_WRAPPED_KEY_LENGTH) return null;
  if (base64Length(body.wrappedKeyIv) !== WRAPPED_KEY_IV_LENGTH) return null;
  if (!Number.isSafeInteger(body.keyVersion) || body.keyVersion < 1) return null;

  const card = parseEncryptedCard(body);          // id UUID v4 + los tres valores, como el paso 10
  return card && { ...card, wrappedKey: body.wrappedKey, wrappedKeyIv: body.wrappedKeyIv, keyVersion: body.keyVersion };
}
```

- **Sin campos de más**: un cliente no puede colar `groupId`, `createdBy` ni
  `isOwner` en el cuerpo. El grupo sale de la URL y el usuario del token.
- **`base64Length`** decodifica en modo estricto y devuelve el número de
  bytes; un base64 mal formado da `null` y nunca coincide.
- **`keyVersion` entero seguro ≥ 1**: rechaza `"1"`, `1.5`, `0`, `-1` y
  `2**53`.
- La edición usa `parseUpdateCardRequest` del paso 10: solo valores, sin
  envoltura ni versión. La envoltura de una tarjeta no cambia nunca.

## 4. Autorización en capas (D5)

### Router: el grupo de la URL, el usuario del token

`admin-group-cards-router.js` se monta en `admin-groups-router.js` como
`/:groupId/cards`, así que ya está detrás del JWT y de `requireAdmin`:

```js
// Un :groupId que no es un entero positivo es un grupo que no existe.
router.use((request, _response, next) => {
  request.groupId = parseGroupId(request.params.groupId);
  next(request.groupId === null ? new GroupNotFoundError() : undefined);
});

router.post('/', async (request, response) => {
  const data = parseCreateGroupCardRequest(request.body);
  if (!data) return response.status(400).json({ error: INVALID_CARD_REQUEST });
  return response.status(201).json(await groupCardService.create(request.user, request.groupId, data));
});
```

### Repositorio: creador y versión dentro de la transacción

`server/src/infrastructure/database/group-card-repository.js`:

```js
async createForCreator(groupId, userId, { id, wrappedKey, wrappedKeyIv, keyVersion, ...values }) {
  try {
    return await knex.transaction(async (trx) => {
      const group = await trx('USER_GROUP').select('keyVersion').where({ id: groupId, createdBy: userId }).first();
      if (!group) throw new GroupNotCreatedByUserError();
      if (group.keyVersion !== keyVersion) throw new KeyVersionMismatchError();
      await trx('CARD').insert({ id, ...toColumns(values) });
      await trx('GROUP_CARD').insert({ cardId: id, groupId, wrappedKey, wrappedKeyIv, keyVersion });
      return findInCreatedGroup(trx, groupId, id, userId);
    });
  } catch (error) {
    if (isPrimaryKeyViolation(error)) throw new DuplicateCardError();
    throw error;
  }
}
```

- El servicio ya comprobó el creador con `findGroupCreatedBy`. El
  repositorio **lo vuelve a comprobar** dentro de la transacción, con el
  mismo filtro `createdBy = userId`: si mañana otra ruta llama al repositorio
  sin pasar por el servicio, sigue sin poder escribir en un grupo ajeno.
- **La versión se compara en la misma transacción** que el `INSERT`. En el
  paso 16 la rotación subirá `USER_GROUP.keyVersion`; un navegador que aún
  tenga la `K_G` antigua recibirá `409 «La clave del grupo ha cambiado»` en
  vez de guardar una tarjeta que los demás miembros no podrían abrir.
- **Nada a medias.** Si falla cualquier paso, la transacción deshace el
  `INSERT` de `CARD`. Un id repetido se traduce a `409 «La tarjeta ya
  existe»`.
- Editar y borrar filtran igual, con una subconsulta:

```js
function cardsOfCreatedGroup(db, groupId, userId) {
  return db('GROUP_CARD')
    .join('USER_GROUP', 'USER_GROUP.id', 'GROUP_CARD.groupId')
    .select('GROUP_CARD.cardId')
    .where({ 'GROUP_CARD.groupId': groupId, 'USER_GROUP.createdBy': userId });
}

async removeForCreator(groupId, cardId, userId) {
  const removed = await knex('CARD').where('id', cardId)
    .whereIn('id', cardsOfCreatedGroup(knex, groupId, userId)).del();
  return removed > 0;
}
```

  Una tarjeta personal, la de otro grupo o la de un grupo ajeno no está en
  esa subconsulta: `0` filas, `404 «Tarjeta no encontrada»`.

### Lectura: siempre desde el usuario y por `GROUP_MEMBER`

```js
async listForMember(userId) {
  const rows = await groupCards(knex)
    .join('GROUP_MEMBER', function joinMember() {
      this.on('GROUP_MEMBER.groupId', '=', 'GROUP_CARD.groupId').andOnVal('GROUP_MEMBER.userId', '=', userId);
    })
    .orderBy([{ column: 'CARD.createdAt' }, { column: 'CARD.rowid' }]);
  return rows.map(toGroupCardRow);
}
```

No hay ninguna consulta que liste tarjetas de grupo sin un `userId`.

### Rutas personales: `403` para el miembro, `404` para el resto

`server/src/application/card-service.js`:

```js
async function findOwned(userId, cardId) {
  const card = await cardRepository.findForUser(cardId, userId);
  if (!card) {
    if (await groupCardRepository.isVisibleTo(cardId, userId)) throw new CardForbiddenError();
    throw new CardNotFoundError();
  }
  if (!card.isOwner) throw new CardForbiddenError();
  return card;
}
```

Una tarjeta de grupo no tiene filas en `USER_CARD`, así que
`PATCH /api/private/cards/:id` nunca la modifica. Si el usuario es miembro del
grupo ya conoce la tarjeta, y se le responde `403` (tiene acceso de lectura,
no de escritura). Si no lo es, `404`, igual que una tarjeta que no existe:
no se puede sondear qué ids hay.

### Lo que sale: `toGroupCard`

`server/src/domain/card.js`:

```js
export function toGroupCard(card, user) {
  return {
    id: card.id, number: card.number, expiry: card.expiry, cvv: card.cvv,
    wrappedKey: card.wrappedKey, wrappedKeyIv: card.wrappedKeyIv, keyVersion: card.keyVersion,
    group: { id: card.group.id, name: card.group.name },
    canManage: Boolean(user.isAdmin) && card.createdBy === user.id,
    createdAt: card.createdAt,
  };
}
```

Una lista blanca de campos: no sale `createdBy` ni ninguna envoltura `w_G,U`
de `K_G`. `canManage` solo decide qué botones pinta el panel; cada escritura
se vuelve a autorizar en el servidor.

### Borrar un grupo borra sus tarjetas

La cascada de `USER_GROUP` borra las filas de `GROUP_CARD`, pero no las de
`CARD`: quedarían valores cifrados huérfanos. `group-repository.js`:

```js
async removeCreatedBy(groupId, userId) {
  return knex.transaction(async (trx) => {
    await deleteCardsOfCreatedGroup(trx, groupId, userId);
    return (await trx('USER_GROUP').where({ id: groupId, createdBy: userId }).del()) > 0;
  });
}
```

## 5. Almacenamiento (D3)

`server/migrations/20261202120000_create_group_card_table.cjs`:

```js
table.string('cardId').primary().references('id').inTable('CARD').onDelete('CASCADE');
table.integer('groupId').notNullable().references('id').inTable('USER_GROUP').onDelete('CASCADE');
table.text('wrappedKey').notNullable();
table.text('wrappedKeyIv').notNullable();
table.integer('keyVersion').notNullable();
table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
table.index(['groupId'], 'group_card_group_id');
```

- `cardId` como clave primaria: una tarjeta pertenece a un solo grupo.
- El `down` borra antes las `CARD` grupales, para no dejar valores cifrados
  que ya nadie puede abrir.

## 6. Claves de grupo compartidas en la sesión (D6)

«Mis grupos» abría las `K_G` al montarse; ahora «Mis tarjetas» también las
necesita. `client/src/api/group-keys.js`:

```js
export function cargarClavesDeGrupos() {
  let carga = getGroupKeysLoad();
  if (carga) return carga;
  carga = listMyGroups().then(async (groups) => ({ groups, estado: await abrirClavesDeGrupos(groups) }));
  setGroupKeysLoad(carga);
  carga.catch(() => {
    if (getGroupKeysLoad() === carga) setGroupKeysLoad(null);
  });
  return carga;
}
```

- **Una carga por sesión**: los dos paneles esperan a la misma promesa, y
  cada `w_G,U` se abre con RSA una sola vez.
- `clearSession()` descarta la promesa con el resto de la sesión. Una carga
  fallida también se descarta, para poder reintentar.
- Se mantiene la protección H1 del paso 13: `abrirClavesDeGrupos` no guarda
  ninguna `K_G` si la sesión ha cambiado mientras se abría.
- Si falla la carga de grupos, `listCards` sigue mostrando las tarjetas
  propias; las de grupo aparecen como dañadas.

## 7. Vista en claro (D7)

`client/src/api/cards.js` descifra **en el momento**, sin guardar nada:

```js
export async function revealCard(card) {
  if (card.damaged || !card.encrypted) throw new TarjetaCifradaError();
  const values = { id: card.id, wrappedKey: card.wrappedKey, ...card.encrypted };
  const plain = card.group
    ? await descifrarTarjetaGrupo(groupKey(card.group.id), { ...values, wrappedKeyIv: card.wrappedKeyIv, keyVersion: card.keyVersion })
    : await descifrarTarjeta(userKeys().privateKey, values);
  return { number: plain.number, expiry: plain.expiry, cvv: plain.cvv };
}
```

`client/src/components/CardDashboard.jsx` lo muestra para **una** tarjeta y
lo borra en cuanto puede:

```js
const revealRequest = useRef(0);
const hide = useCallback(() => {
  revealRequest.current += 1;   // invalida descifrados pendientes
  setRevealed(null);
}, []);

async function handleReveal(card) {
  setAlert('');
  hide();
  const request = revealRequest.current;
  try {
    const clear = await revealCard(card);
    if (request !== revealRequest.current || document.visibilityState === 'hidden') return;
    const start = Date.now();
    setNow(start);
    setRevealed({ key: cardKey(card), ...clear, expiresAt: start + REVEAL_SECONDS * 1000 });
  } catch (error) {
    if (error instanceof SessionExpiredError) handleError(error);
    else setAlert(REVEAL_ERROR);
  }
}

// Pestaña oculta → se ocultan los datos; al desmontar, también.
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
```

- **Contador de peticiones (`revealRequest`).** Descifrar es asíncrono. Sin
  el contador, si el usuario pulsa «Ver datos» en A, después en B (o
  «Ocultar») y A termina la última, se mostraría A cuando ya no se pidió.
  Lo encontró la autorrevisión y tiene su corrección aquí.
- **30 segundos.** Un intervalo de un segundo actualiza la cuenta atrás y
  llama a `hide()` al llegar a cero. 30 s dan tiempo a teclear 16 dígitos y
  un CVV, y limitan lo que se ve en una pantalla desatendida.
- **Sin rastro.** Sin botón de copiar (otras aplicaciones leen el
  portapapeles), sin `console.log`, sin `localStorage` ni URL. El mensaje de
  error es genérico y no incluye la causa.
- **Lo que no se puede evitar.** Las cadenas de JavaScript son inmutables:
  `setRevealed(null)` suelta la referencia, pero la memoria la libera el
  recolector de basura cuando quiere. Una captura de pantalla o una
  extensión maliciosa pueden leer el DOM; están fuera del modelo de amenazas.

## 8. Tests de seguridad

| Qué se intenta | Dónde |
|---|---|
| Envoltura de 48 bytes y VI de 12; AAD exacta; versión no válida | `client/src/security/tarjetas-cifradas.test.js` |
| Dos miembros con la misma `K_G` descifran lo mismo; `K_t` abierta no exportable | `tarjetas-cifradas.test.js` |
| Abrir con otro id, otra versión, la `K_G` de otro grupo, un byte cambiado en la envoltura, su VI o un valor; tamaños incorrectos; una `w_U` del paso 10 | `tarjetas-cifradas.test.js` |
| Bytes de `K_t` sin borrar, también si falla `wrapKey` | `tarjetas-cifradas.test.js` |
| Carga de `K_G` compartida, descartada al cerrar sesión o al fallar | `client/src/api/group-keys.test.js`, `session.test.js` |
| Tarjeta de grupo sin `K_G` o dañada; vista en claro de una dañada | `client/src/api/cards.test.js` |
| Cuerpos con campos de más, tamaños, base64 roto, versión no entera | `server/test/group-card-request.test.js` |
| Grupo ajeno (también siendo miembro), versión antigua, id repetido: nada guardado | `server/test/group-card-repository.test.js`, `group-card-service.test.js` |
| Empleado `403`, sin token `401`, grupo ajeno `404`, tarjeta de otro grupo o personal por la ruta del grupo `404`, `PATCH`/`DELETE` personales `403`/`404`, grupo ajeno invisible, borrado del grupo con sus tarjetas | `server/test/group-cards.test.js` |
| `canManage` y lista blanca de campos | `server/test/card.test.js`, `card-service.test.js` |
| Migración: `NOT NULL`, clave primaria, cascadas, `down` | `server/test/database.test.js` |

## 9. Reprodúcelo tú

```bash
node scripts/tarjeta-grupo.mjs
node scripts/tarjeta-grupo.mjs --id-mal
node scripts/tarjeta-grupo.mjs --version-mal
```

El script usa las mismas funciones que el navegador, no toca la base de datos
e imprime `K_G` y `K_t` **solo para la demostración**. Salida real
(02/12/2026):

```text
K_G                c06a6b62ad5426a7cd884f274c94010a03f08f8d1a3bbec2cb821317d7031db8
id                 3f2b6c1a-8d4e-4f7a-9b2c-5e6d7f8a9b0c
AAD_w              tarjeta:3f2b6c1a-8d4e-4f7a-9b2c-5e6d7f8a9b0c:v1
VI_w   (12 bytes)  74912a4e14e6dc79ebd10fa8
w_t,G  (48 bytes)  b7dcfe1e66de938b2def1ecc494674735308a7b1a2acf24672cac776870959be6f5c28f2fd5fe81c625f76052e9d000a
c_number (35 B)    3791a4a55b9d04aeb4f9b40f2b59914c8dc66a7b8c9c6ca6aec5fb290ea4365d7068e5
c_expiry (23 B)    2642cc4619fd828f1263747bf36408f7deb4b161bec94d
c_cvv    (20 B)    f80bb5a82f6402268aad17feb61c82d46576456a
K_t                a0daff59695ec1c4bf64235cbca14f12a4de36f12b35983a9bcc0ad828a6c624
K_t abierta: exportable = false | usos = encrypt, decrypt

Descifrada: 5555555555554444 06/2029 321
```

Con `--id-mal`: «No se abre con id 0a1b2c3d-…: No se ha podido descifrar la
tarjeta.» Con `--version-mal`: «No se abre con versión 2: …». Las dos fallan
en la etiqueta GCM de la envoltura, antes de tocar los valores.

En la aplicación, la semilla crea el grupo «Viajes de empresa» (administrador
y empleado de prueba) con una tarjeta grupal: al entrar como el empleado se
ve en «Mis tarjetas» con la etiqueta «Grupo: Viajes de empresa», sin
«Editar» ni «Eliminar», y «Ver datos» la muestra en claro 30 segundos.
