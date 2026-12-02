# Diseño: tarjetas de grupo y vista en claro (paso 14)

## Context

- **Paso 10:** cada tarjeta personal tiene su `K_t` (AES-256), cifra
  `number`, `expiry` y `cvv` con AES-256-GCM (AAD `"<id>:<campo>"`, valores
  rellenados a tamaño fijo) y guarda `K_t` envuelta con RSA-OAEP para su
  propietario en `USER_CARD.wrappedKey`. El servidor valida solo formas y
  tamaños (`card-request.js`).
- **Paso 12:** existen `USER_GROUP` y `GROUP_MEMBER`. Solo el creador
  gestiona su grupo, y para cualquier otro el grupo no existe.
- **Paso 13:** cada miembro abre la `K_G` de sus grupos tras el login y la
  guarda en `api/session.js` como `CryptoKey` AES-GCM **no exportable con usos
  `wrapKey` y `unwrapKey`**. Hoy la abre `MyGroups.jsx` al montarse.
- El paso 10 está archivado (revisión 6.6 hecha), así que la spec principal
  `panel-tarjetas` ya describe las tarjetas cifradas. Este cambio añade dos
  requisitos y modifica «Acceso solo a las tarjetas propias» y «Listado de
  tarjetas enmascaradas».

## Goals / Non-Goals

**Goals:**

- Tarjetas grupales cifradas una sola vez, con `K_t` envuelta con `K_G`.
- Escritura solo por el administrador creador, lectura por los miembros, todo
  impuesto en el servidor.
- Vista en claro temporal para tarjetas propias y grupales.

**Non-Goals:**

- Contrato (paso 15), altas y bajas de miembros y rotación (paso 16), firma
  (fase siguiente). La `keyVersion` se guarda y se comprueba, pero en este paso
  siempre vale 1.
- Compartir una tarjeta personal con un grupo, o convertirla en grupal.
- Copiar al portapapeles.

## Decisions

### D1. Algoritmo de la envoltura `w_t,G`

`w_t,G = AES-256-GCM(K_G, VI_w, K_t, AAD = "tarjeta:<id>:v<v>")`, con `VI_w`
aleatorio de 12 bytes y etiqueta de 128 bits. Se hace con
`subtle.wrapKey('raw', K_t, K_G, { name: 'AES-GCM', iv, additionalData })`,
que es justo el uso que el paso 13 dejó a `K_G`. El resultado mide 32 + 16 =
48 bytes y se guarda con su VI.

- **AAD con id y versión.** El id impide que el servidor mueva la envoltura
  de una tarjeta a otra (la etiqueta GCM falla). La versión impide presentar,
  después de la rotación del paso 16, una envoltura de una `K_G` anterior. El
  prefijo `tarjeta:` separa este uso del de `K_C` en el paso 15
  (`contrato:<G>:v<v>`).
- **Alternativas descartadas:**
  - *AES-KW (RFC 3394)*: es determinista y no admite datos asociados, así que
    no puede ligar la envoltura a la tarjeta ni a la versión.
  - *Envolver `K_t` con la clave pública de cada miembro (RSA-OAEP)*: es lo
    que descarta la decisión D1 del roadmap. Cada alta de miembro exigiría
    reenvolver todas las tarjetas, y la envoltura sería de 256 bytes por
    miembro.
  - *Cifrar los valores directamente con `K_G`*: obligaría a recifrar todas
    las tarjetas en cada rotación y mezclaría usos. `K_G` solo envuelve
    claves (`wrapKey`/`unwrapKey`), nunca cifra datos.
  - *VI determinista o contador*: con una clave compartida por varias
    tarjetas, un VI repetido rompe GCM. Un VI aleatorio de 96 bits es seguro
    para los pocos miles de envolturas que hará un grupo.

### D2. `K_t` exportable solo para envolverla

`wrapKey` exige que `K_t` sea `extractable`. El paso 10 la importa como no
exportable. Para una tarjeta grupal, `cifrarTarjetaGrupo`:

1. genera los 32 bytes de `K_t`;
2. importa una copia **no exportable** para cifrar los valores (la misma
   función del paso 10, `cifrarValores`);
3. importa otra copia **exportable** solo para `wrapKey` y la suelta en
   seguida;
4. sobrescribe los bytes en un `finally`.

Al leer, `unwrapKey` devuelve directamente una `K_t` **no exportable** con usos
`encrypt` y `decrypt`, así que en el navegador del miembro nunca hay bytes de
`K_t` en claro. Los fallos (otra `K_G`, otro id, otra versión, envoltura
alterada) se traducen todos a `TarjetaCifradaError`, sin distinguir la causa.

Los valores se cifran y descifran con las funciones del paso 10 sin
cambiarlas: mismo AAD `"<id>:<campo>"`, mismo relleno y mismos tamaños. Así el
servidor reutiliza la validación de `card-request.js`.

### D3. Almacenamiento

```
GROUP_CARD
  cardId       TEXT  PK, FK → CARD.id         ON DELETE CASCADE
  groupId      INT   FK → USER_GROUP.id       ON DELETE CASCADE, índice
  wrappedKey   TEXT  NOT NULL   (w_t,G, 48 bytes en base64)
  wrappedKeyIv TEXT  NOT NULL   (VI_w, 12 bytes en base64)
  keyVersion   INT   NOT NULL
  createdAt    TEXT  NOT NULL   por defecto ahora
```

- `cardId` como clave primaria: una tarjeta pertenece a un solo grupo.
- Personal o grupal, nunca las dos: lo garantiza el repositorio (el alta
  grupal no inserta en `USER_CARD` y las escrituras personales filtran por
  `USER_CARD.isOwner`). Un `CHECK` entre tablas no existe en SQLite, y un
  disparador añadiría complejidad sin proteger más frente a quien ya escribe
  en la base de datos.
- La cascada de `USER_GROUP` solo borra las filas de `GROUP_CARD`, no las de
  `CARD`. Por eso `removeCreatedBy` borra primero las `CARD` del grupo y
  después el grupo, en una transacción (como el borrado de usuarios del
  paso 5).
- La migración solo añade la tabla. No toca datos y su `down` la elimina.

### D4. API

| Ruta | Quién | Respuesta |
|---|---|---|
| `GET /api/private/cards` | cualquier usuario | `{ cards, groupCards }` |
| `POST /api/private/admin/groups/:groupId/cards` | administrador creador | `201` tarjeta grupal |
| `PATCH /api/private/admin/groups/:groupId/cards/:cardId` | administrador creador | `200` tarjeta grupal |
| `DELETE /api/private/admin/groups/:groupId/cards/:cardId` | administrador creador | `204` |

- El router nuevo se monta en `admin-groups-router.js` como
  `/:groupId/cards`, detrás de `requireAdmin`. Empleado → `403`; grupo ajeno
  o inexistente → `404 Grupo no encontrado`; tarjeta que no es de ese grupo →
  `404 Tarjeta no encontrada`.
- El alta comprueba la `keyVersion` dentro de la transacción, contra
  `USER_GROUP.keyVersion`, y responde `409` si no coincide. Es lo que usará el
  paso 16 para que un cliente con la clave antigua no guarde una tarjeta que
  los demás no podrán abrir.
- `groupCards` es un campo nuevo, así que el cliente actual sigue
  funcionando. `canManage` sirve solo para la interfaz: el servidor vuelve a
  comprobarlo en cada escritura.
- `group-card-request.js` reutiliza de `card-request.js` la validación de los
  valores y del id, y añade la de `wrappedKey` (48 bytes), `wrappedKeyIv`
  (12 bytes) y `keyVersion` (entero positivo). La modificación usa
  `parseUpdateCardRequest` tal cual.

### D5. Autorización en capas

1. `requireAdmin` en `/admin` (ya existe).
2. El servicio busca el grupo con `createdBy = request.user.id`. Si no está,
   lanza `GroupNotFoundError`.
3. El repositorio vuelve a filtrar cada escritura por
   `GROUP_CARD.groupId = :groupId` **y** `USER_GROUP.createdBy = userId`, como
   las escrituras personales filtran por propietario.
4. En las rutas personales, `card-service.findOwned` consulta, cuando no hay
   relación en `USER_CARD`, si la tarjeta es de un grupo del usuario
   (`group-card-repository.isVisibleTo`). Si lo
   es, responde `403`; si no, `404`.

La lectura (`group-card-repository.listForMember`) parte siempre del usuario y pasa por
`GROUP_MEMBER`, como la personal pasa por `USER_CARD`.

### D6. Claves de grupo compartidas en la sesión

Hoy `MyGroups` abre las `K_G` al montarse. `CardDashboard` las necesita
también y no sabe cuándo están listas. `api/group-keys.js` pasa a tener
`cargarClavesDeGrupos()`, que hace `GET /api/private/groups` y la apertura
**una vez por sesión** y guarda la promesa en `session.js`. Los dos paneles
esperan a la misma promesa. `clearSession()` la descarta, y la protección H1
del paso 13 (no guardar nada si la sesión cambia mientras se abren) se
mantiene.

### D7. Vista en claro

- El resumen de cada tarjeta sigue guardando solo `last4`, la caducidad y los
  valores **cifrados** (como hoy, para editar). «Ver datos» llama a
  `revealCard(card)`, que abre `K_t` (con `k_U` o con `K_G`) y descifra en ese
  momento.
- El panel guarda `{ cardId, number, expiry, cvv, expiresAt }` para **una**
  tarjeta en el estado de React. Un temporizador de 30 segundos, «Ocultar»,
  «Editar», otra «Ver datos», el cierre de sesión, el desmontaje y el evento
  `visibilitychange` (pestaña oculta) lo vacían.
- 30 segundos dan tiempo a leer y teclear 16 dígitos y un CVV, y limitan la
  exposición en una pantalla desatendida.
- Sin botón de copiar: el portapapeles lo leen otras aplicaciones y el
  historial del sistema.
- Las cadenas de JavaScript son inmutables y no se pueden sobrescribir. Que
  desaparezcan de la memoria depende del recolector de basura. Se documenta
  como limitación, igual que en el paso 10.

### D8. Script de ejemplo

`scripts/tarjeta-grupo.mjs` reproduce la operación con valores fijos: genera
`K_G` y `K_t`, envuelve, abre y descifra, e imprime cada valor en hexadecimal
para `docs/criptografia-implementada.md`. Con `--id-mal` y `--version-mal`
demuestra que la apertura falla. Avisa de que imprime claves solo para la
demostración.

## Consideraciones de seguridad

- **Conocimiento cero.** El servidor recibe valores cifrados, `w_t,G` y su VI.
  No tiene `K_G` (paso 13), así que no puede abrir `w_t,G` ni los valores.
  Ningún registro del servidor incluye cuerpos de peticiones.
- **Autorización y aislamiento.**
  - Escritura: administrador y creador, comprobado en el servicio y otra vez
    en el repositorio.
  - Lectura: solo grupos del usuario, vía `GROUP_MEMBER`.
  - Las rutas personales no escriben tarjetas grupales (`403`).
  - Los ids ajenos se tratan como inexistentes (`404`), así que no se puede
    sondear qué grupos o tarjetas existen.
- **Integridad.** GCM con AAD en la envoltura (id y versión) y en cada valor
  (id y campo): un servidor que mueva o cambie bytes produce «tarjeta
  dañada», nunca datos falsos descifrados. Lo que GCM no impide:
  - que el servidor oculte una tarjeta;
  - que sirva una versión anterior de los valores de la misma tarjeta y
    versión de clave (no hay contador por tarjeta);
  - que un administrador malicioso cifre datos falsos.
  Queda para la firma de la fase siguiente.
- **Validación de entrada.** Tamaños exactos y base64 estricto, UUID v4,
  versión entera positiva, sin campos de más. JSON ilegible → `400`. Nada se
  guarda si algo falla.
- **Vista en claro.** Es la mayor superficie nueva: datos completos en el DOM.
  Se acota con una sola tarjeta a la vez, ocultación a los 30 segundos y al
  ocultar la pestaña, y nada fuera de la memoria de la página (ni consola, ni
  almacenamiento, ni URL, ni portapapeles). Una extensión maliciosa del
  navegador o una captura de pantalla pueden leerlos; está fuera del modelo
  de amenazas.
- **Secretos.** No hay secretos nuevos. El script solo imprime claves
  generadas para la demostración.
- **Lo que un miembro ya vio.** No se puede deshacer. La rotación del paso 16
  protege los cambios posteriores, no lo que ya se vio.

## Risks / Trade-offs

- **Dos caminos al mismo `403`** → «Acceso solo a las tarjetas propias» de
  `panel-tarjetas` remite a `tarjetas-grupo` para la excepción de las
  tarjetas grupales, que se prueba en los dos sitios.
- **Carga de `K_G` compartida** → si falla la carga de grupos, las tarjetas
  propias se tienen que seguir viendo. La carga de grupos no bloquea el
  listado personal: las grupales se marcan como dañadas.
- **Tarjetas visibles para el creador por dos caminos** → el creador es
  miembro, así que ve sus tarjetas grupales en `groupCards`, con
  `canManage`. No hay duplicados porque no tienen fila en `USER_CARD`.
- **`keyVersion` siempre 1 en este paso** → el `409` solo se puede probar con
  una versión forzada en los tests. Se prueba igualmente.

## Migration Plan

1. Copia de `server/data/*.sqlite`.
2. `npm run db:migrate --workspace=server`: crea `GROUP_CARD`, sin tocar
   datos.
3. Rollback: `npm run db:rollback --workspace=server` la elimina, y con ella
   las tarjetas grupales. Las filas de `CARD` que queden huérfanas se borran
   en el `down` antes de soltar la tabla.

## Open Questions

- ~~¿La semilla debe crear un grupo de demostración con una tarjeta grupal?~~
  **Decidido: sí** (tarea 3.3). La semilla crea un grupo de demostración con
  el administrador y el empleado de prueba, su `K_G` envuelta para los dos y
  una tarjeta grupal cifrada con las mismas funciones que usa el navegador.
