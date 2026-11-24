# Código explicado · Paso 13: clave de grupo `K_G`

> Cambio OpenSpec `openspec/changes/paso-13-clave-grupo`. Diagramas en
> [diagrama-secuencia-clave-grupo.md](../diagrama-secuencia-clave-grupo.md).
> Las decisiones D1 a D7 están en el `design.md` del cambio; aquí se ve cómo
> queda cada una en el código real. Revisión criptográfica en
> [revisiones/paso-13-revision-criptografica.md](../revisiones/paso-13-revision-criptografica.md).

Cada grupo tiene ahora una clave simétrica `K_G` que solo conocen sus
miembros. El navegador del administrador la genera y la envuelve con la
clave pública certificada de cada miembro. El servidor guarda las envolturas
sin poder abrirlas, y el navegador de cada miembro abre la suya al iniciar
sesión. Este paso todavía no cifra nada con `K_G`: la dejan lista los pasos
14 (tarjetas del grupo) y 15 (contrato).

```
K_G      ← 32 bytes aleatorios (AES-256)
L_v      = "pi-tarjetas/clave-grupo/v1:v" ‖ v          v = keyVersion = 1
w_G,U    = RSA-OAEP-SHA256(K_U, K_G, label = L_v)      para cada miembro U
K_G      = RSA-OAEP-SHA256⁻¹(k_U, w_G,U, label = L_v)  en el navegador de U
```

## Por qué estos algoritmos

### Una clave de grupo y no una envoltura por tarjeta y miembro

Es la decisión D1 del roadmap. Las tarjetas del grupo (paso 14) y el contrato
(paso 15) se envolverán con `K_G`, y `K_G` se envuelve una vez por miembro.

| Opción | Coste de una tarjeta nueva | Coste de un miembro nuevo |
|---|---|---|
| Envolver cada `K_t` para cada miembro | Pedir y verificar las claves de todos y `n` cifrados RSA | Volver a envolver todas las tarjetas |
| **Clave de grupo `K_G`** | Un cifrado AES con `K_G` | Una envoltura RSA de `K_G` |

Con `K_G` el administrador solo tiene que comprobar los certificados de los
miembros una vez, al crear el grupo (y, en el paso 16, al cambiar los
miembros).

### `K_G`: AES-256 aleatoria

- **Aleatoria, de `crypto.getRandomValues`.** Es el generador criptográfico
  del navegador. `K_G` no se deriva de ninguna contraseña: eso añadiría un
  secreto que repartir y la haría adivinable con un diccionario.
- **256 bits y no 128.** AES-128 bastaría hoy, pero `K_G` protege varias
  claves durante toda la vida del grupo. 256 bits dan margen, también frente
  a la búsqueda de Grover, y es la misma longitud que `K_t` (paso 10).

### Envoltura: RSA-OAEP con SHA-256

`K_G` se cifra con la clave pública `K_U` de cada miembro, el par RSA de
2048 bits que el usuario tiene desde el paso 7 y que el servidor certifica
desde el paso 11.

| Alternativa | Por qué no |
|---|---|
| RSA PKCS#1 v1.5 | Vulnerable a ataques de oráculo de relleno (Bleichenbacher). OAEP es el relleno recomendado para cifrar con RSA. |
| ECDH / ECIES o un KEM híbrido | Más modernos y con claves más cortas, pero exigirían un segundo par de claves por usuario, con su propio certificado. El par RSA ya existe y está certificado. |
| Que el servidor reparta `K_G` | El servidor la conocería: rompe el conocimiento cero. |

Una envoltura mide exactamente lo que el módulo de `K_U`: 256 bytes con 2048
bits. El servidor lo usa para validar (sección 4).

### Etiqueta OAEP `L_v`

RSA-OAEP admite una **etiqueta** (*label*) que entra en el relleno. Si la
etiqueta al descifrar no es la misma que al cifrar, el descifrado falla. La
etiqueta no es secreta: sirve para **separar dominios**.

- **Propósito.** La clave de una tarjeta del paso 10 se envuelve con la misma
  `K_U` y **sin etiqueta**. Sin `L_v`, una envoltura de grupo se podría hacer
  pasar por la de una tarjeta, o al revés. Con `L_v` ninguna de las dos se
  abre en el sitio de la otra (tests en la sección 8).
- **Versión.** `L_v` termina en `:v<keyVersion>`. Una envoltura de la versión
  1 no se abre como si fuera de la 2. El paso 16 lo necesitará al rotar `K_G`.
- **No lleva el id del grupo.** El id lo asigna la base de datos al insertar,
  después de envolver. Se acepta que un servidor malicioso pueda dar a un
  usuario la envoltura de otro de sus grupos: solo reetiquetaría datos que ese
  usuario ya puede leer (design D3).

### `K_G` en memoria: `CryptoKey` AES-GCM no exportable, solo `wrapKey`/`unwrapKey`

| Alternativa | Por qué no |
|---|---|
| Usos `encrypt`/`decrypt` | Permitirían cifrar datos directamente con `K_G`. `K_G` solo debe envolver claves (`K_t`, `K_C`): mínimo privilegio. |
| Exportable | Un XSS podría sacar los bytes con `exportKey`. |
| Guardarla en `sessionStorage` o `localStorage` | Quedaría en disco y al alcance de cualquier script de la página. |

Se elige AES-GCM porque es el algoritmo con el que el paso 14 envolverá
`K_t` (cifrado autenticado: una envoltura alterada no se abre).

## 1. Generar y envolver `K_G` (D1, D2)

`client/src/security/claves-grupo.js`:

```js
export const ETIQUETA_CLAVE_GRUPO = 'pi-tarjetas/clave-grupo/v1';
export const LONGITUD_CLAVE_GRUPO = 32; // AES-256
export const USOS_CLAVE_GRUPO = ['wrapKey', 'unwrapKey'];

/** L_v: bytes UTF-8 de "pi-tarjetas/clave-grupo/v1:v<v>". */
export function etiquetaClaveGrupo(keyVersion) {
  if (!esVersion(keyVersion)) throw new ClaveGrupoError();
  return encoder.encode(`${ETIQUETA_CLAVE_GRUPO}:v${keyVersion}`);
}

/** w = RSA-OAEP(K_U, raw, label = L_v), en base64. */
export async function envolverClaveGrupo(K_U, raw, keyVersion) {
  const label = etiquetaClaveGrupo(keyVersion);
  return toBase64(await subtle.encrypt({ name: 'RSA-OAEP', label }, K_U, raw));
}

export async function generarClaveGrupo(miembros, keyVersion = 1) {
  if (!Array.isArray(miembros) || miembros.length === 0) throw new ClaveGrupoError();
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(LONGITUD_CLAVE_GRUPO));
  try {
    const envolturas = [];
    for (const { id, K_U } of miembros) {
      envolturas.push({ id, wrappedKey: await envolverClaveGrupo(K_U, raw, keyVersion) });
    }
    return envolturas;
  } finally {
    raw.fill(0);
  }
}
```

- `K_G` solo existe como bytes dentro de `generarClaveGrupo`. Nunca se
  devuelve: solo salen las envolturas.
- `finally { raw.fill(0) }` sobrescribe los bytes **también si falla** una
  envoltura (test «borra los bytes de K_G aunque falle una envoltura»). En
  JavaScript esto es un esfuerzo razonable, no una garantía: el motor puede
  haber copiado el buffer.
- `keyVersion` se valida antes de construir la etiqueta: una versión que no
  sea un entero ≥ 1 no produce ninguna envoltura.

## 2. Solo para claves certificadas (D2)

El administrador **no se fía de la `K_U` que le da el servidor**: la verifica
con el certificado `σ_U` del paso 11. Si falta la clave de alguien o su
certificado no verifica, no se genera `K_G` y se dice de quién se trata.

```js
export async function envolverClaveParaMiembros(K_S, miembros, clavesCertificadas, keyVersion = 1) {
  const porId = new Map((clavesCertificadas ?? []).map((clave) => [clave.id, clave]));
  const verificados = [];
  for (const { id, name } of miembros) {
    const clave = porId.get(id);
    if (!clave) throw new MiembroNoCertificadoError(name);
    try {
      verificados.push({ id, K_U: await verificarClavePublica(K_S, clave) });
    } catch (error) {
      if (error instanceof CertificadoError) throw new MiembroNoCertificadoError(name);
      throw error;
    }
  }
  return generarClaveGrupo(verificados, keyVersion);
}
```

- Primero se verifican **todas** y después se genera `K_G`. Si la tercera
  falla, no hay ninguna envoltura a medio hacer.
- `verificarClavePublica` (paso 11) solo devuelve `K_U` si `Ver_KS(M_U, σ_U)`
  es válida y la clave tiene 2048 bits o más. `M_U` lleva el `id`, así que el
  servidor no puede dar el certificado de un usuario con la clave de otro
  (test «rechaza una clave sustituida»).
- El nombre del mensaje sale de la lista de usuarios que ya tiene el panel.
  React lo pinta como texto, sin HTML.

El panel (`GroupAdminPanel.jsx`) junta las piezas:

```js
const self = users.find((user) => user.email === currentEmail);
// …
const miembros = [self, ...users.filter((user) => selected.has(user.id))];
const [K_S, claves] = await Promise.all([
  obtenerClaveServidor(),
  getCertifiedPublicKeys(miembros.map((user) => user.id)),
]);
// Verifica σ_U de cada uno y envuelve K_G; si alguno falla, no se envía nada.
const members = await envolverClaveParaMiembros(K_S, miembros, claves);
const group = await createGroup({ name: name.trim(), members });
```

- El administrador se incluye a sí mismo (`self`) y verifica también su
  propio certificado: el camino es el mismo para todos.
- `K_S` llega en el código compilado (paso 11), no por la API.
- `createGroup` envía solo `{ name, members: [{ id, wrappedKey }] }`
  (`client/src/api/groups.js`).

## 3. Validar la forma en el servidor (D3)

`server/src/infrastructure/http/group-request.js`:

```js
export const MIN_GROUP_MEMBERS = 2;
export const MAX_GROUP_MEMBERS = 50;
// w_G,U = RSA-OAEP(K_U, K_G) mide lo que el módulo de K_U: de 2048 a 4096 bits.
export const MIN_WRAPPED_GROUP_KEY_BYTES = 256;
export const MAX_WRAPPED_GROUP_KEY_BYTES = 512;

const CREATE_FIELDS = new Set(['name', 'members']);
const MEMBER_FIELDS = new Set(['id', 'wrappedKey']);

function parseMember(member) {
  if (!isPlainObject(member) || !hasOnlyFields(member, MEMBER_FIELDS)) return null;
  if (!isPositiveId(member.id)) return null;
  const bytes = base64Length(member.wrappedKey);
  if (bytes < MIN_WRAPPED_GROUP_KEY_BYTES || bytes > MAX_WRAPPED_GROUP_KEY_BYTES) return null;
  return { id: member.id, wrappedKey: member.wrappedKey };
}
```

- **Lista blanca de campos** en el cuerpo y en cada miembro: no se puede
  colar `createdBy`, `keyVersion` ni nada más.
- **Base64 estricto** (`base64.js`, compartido con las tarjetas del paso 10):
  alfabeto estándar, longitud múltiplo de 4, relleno solo al final. Rechaza
  base64url, espacios y basura antes de decodificar.
- **De 2 a 50 miembros con ids distintos.** 50 es el límite de la ruta de
  claves certificadas que usa el navegador antes de envolver.
- El servicio (`group-service.js`) añade que el creador esté entre los
  miembros. Si no, `400 «Datos de grupo no válidos»`.

## 4. Tamaño exacto y transacción (D3)

En `group-repository.js`, dentro de la transacción del alta:

```js
function rsaModulusBytes(publicKey) {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'rsa') return null;
    return key.asymmetricKeyDetails.modulusLength / 8;
  } catch {
    return null;
  }
}

// …
const keys = await trx('USER')
  .select('id', 'publicKey')
  .whereIn('id', ids)
  .whereNotNull('publicKey')
  .whereNotNull('publicKeyCertificate');
if (keys.length !== ids.length) throw new MissingMembersError();

const modulusById = new Map(keys.map(({ id, publicKey }) => [id, rsaModulusBytes(publicKey)]));
for (const { id, wrappedKey } of members) {
  if (Buffer.from(wrappedKey, 'base64').length !== modulusById.get(id)) throw new InvalidWrappedKeysError();
}

const [{ id }] = await trx('USER_GROUP').insert({ name, createdBy, keyVersion: INITIAL_KEY_VERSION }).returning('id');
await trx('GROUP_MEMBER').insert(members.map((member) => ({
  groupId: id,
  userId: member.id,
  wrappedGroupKey: member.wrappedKey,
  keyVersion: INITIAL_KEY_VERSION,
})));
```

- Un cifrado RSA mide exactamente el módulo. Una envoltura de otro tamaño no
  puede ser `RSA-OAEP(K_U, ·)` de **ese** miembro: `400 «Alguna clave de
  grupo envuelta no es válida»`, sin guardar nada.
- **Lo que el servidor no puede comprobar:** si la envoltura contiene de
  verdad la misma `K_G` para todos. No tiene ninguna `k_U`. Si el
  administrador envía basura, el miembro lo verá al abrirla (sección 6).
- Todo va en una transacción: o se guardan el grupo y todas las envolturas, o
  nada.

## 5. Almacenamiento y migración (D4)

`server/migrations/20261125120000_add_group_member_keys.cjs`:

```js
exports.up = async function(knex) {
  const { count } = await knex('USER_GROUP').count({ count: 'id' }).first();
  if (Number(count) > 0) throw new Error(exports.PENDING_GROUPS_MESSAGE);

  await knex.schema.dropTable('GROUP_MEMBER');
  await knex.schema.createTable('GROUP_MEMBER', function(table) {
    memberColumns(table, knex, { withKeys: true }); // + wrappedGroupKey, keyVersion NOT NULL
    table.index(['userId'], INDEX);
  });
};
```

- SQLite no deja añadir una columna `NOT NULL` sin valor por defecto. Como la
  tabla tiene que estar vacía, se vuelve a crear con las mismas claves
  foráneas (`CASCADE` con el grupo, `RESTRICT` con el usuario), la clave
  primaria y el índice.
- **Si quedan grupos del paso 12, se niega** y pide borrarlos desde el panel.
  Un grupo antiguo no tiene `K_G`, y solo el navegador de su administrador
  podría generarla. Borrar datos en silencio desde una migración sería peor.
- `down` vuelve a la tabla del paso 12, conserva la pertenencia y descarta
  las envolturas.

## 6. Reparto y apertura (D5, D6)

El miembro recibe **solo su propia envoltura**. En `listForMember`, la unión
con `GROUP_MEMBER` se hace sobre su fila:

```js
.join('GROUP_MEMBER as mine', function joinMine() {
  this.on('mine.groupId', '=', 'USER_GROUP.id').andOnVal('mine.userId', '=', userId);
})
.select([...GROUP_COLUMNS, 'creator.name as creatorName', 'mine.wrappedGroupKey as wrappedKey'])
```

`andOnVal` pasa `userId` como parámetro, no lo concatena en el SQL. La lista
de miembros (`withMembers`) solo lleva `id`, `name` y `email`.

En el navegador, `client/src/security/claves-grupo.js`:

```js
export async function abrirClaveGrupo(k_U, { wrappedKey, keyVersion } = {}) {
  let raw;
  try {
    const label = etiquetaClaveGrupo(keyVersion);
    raw = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP', label }, k_U, fromBase64(wrappedKey)));
    if (raw.length !== LONGITUD_CLAVE_GRUPO) throw new ClaveGrupoError();
    return await subtle.importKey('raw', raw, 'AES-GCM', false, USOS_CLAVE_GRUPO);
  } catch {
    throw new ClaveGrupoError();
  } finally {
    if (raw) raw.fill(0);
  }
}
```

- **Cualquier fallo es el mismo error**, sin causa: base64 roto, otra `k_U`,
  otra versión, envoltura alterada o un contenido que no mide 32 bytes.
- `importKey(…, false, ['wrapKey', 'unwrapKey'])`: no exportable y sin
  `encrypt`/`decrypt`.
- Los bytes se borran pase lo que pase.

`client/src/api/group-keys.js` abre todas las del usuario al cargar «Mis
grupos», justo después del login:

```js
export async function abrirClavesDeGrupos(groups) {
  const k_U = getUserKeys()?.privateKey;
  const estado = new Map();
  if (!k_U) return estado;
  await Promise.all(groups.map(async (group) => {
    try {
      const K_G = await abrirClaveGrupo(k_U, group);
      if (getUserKeys()?.privateKey !== k_U) return;
      setGroupKey(group.id, K_G);
      estado.set(group.id, true);
    } catch {
      estado.set(group.id, false);
    }
  }));
  return estado;
}
```

- Un grupo que falla no afecta a los demás. El panel muestra «Clave del grupo
  abierta» o «No se ha podido abrir la clave de este grupo».
- **La comprobación `getUserKeys()?.privateKey !== k_U`** salió de la
  revisión criptográfica (H1). Abrir es asíncrono: si el usuario cierra
  sesión mientras tanto, `clearSession()` ya ha vaciado las claves, y sin esta
  línea la `K_G` se guardaría después en una sesión cerrada.
- `api/session.js` guarda las `K_G` en un `Map` en memoria que
  `clearSession()` vacía. Nunca en `localStorage`, `sessionStorage`, cookies
  ni la URL.

## 7. Errores y respuestas

| Situación | Respuesta |
|---|---|
| Cuerpo con campos de más, `memberIds` del paso 12, menos de 2 o más de 50 miembros, ids repetidos, base64 roto, envoltura de menos de 256 o más de 512 bytes, creador ausente | `400 «Datos de grupo no válidos»` |
| Algún miembro no existe o no tiene clave certificada | `400 «Algún miembro no existe o no tiene clave certificada»` |
| Una envoltura no mide el módulo RSA de su miembro | `400 «Alguna clave de grupo envuelta no es válida»` |
| En el navegador, un certificado que falta o no verifica | «La clave de <nombre> no está certificada por el servidor.»; no se envía nada |

## 8. Tests de seguridad

| Riesgo | Test |
|---|---|
| Una `K_G` por grupo, la misma para todos sus miembros, no exportable y solo para envolver | `client/src/security/claves-grupo.test.js` |
| Abrir con otra `k_U`, con otra versión, sin etiqueta (como una tarjeta), una tarjeta como `K_G`, una envoltura alterada, base64 roto, contenido de otra longitud | `claves-grupo.test.js` |
| Envolver para una clave no certificada o sustituida | `claves-grupo.test.js` (`envolverClaveParaMiembros`) |
| Bytes de `K_G` sin borrar si algo falla | `claves-grupo.test.js` |
| `K_G` guardada tras cerrar sesión o en la sesión de otro usuario (H1) | `client/src/api/group-keys.test.js` |
| `clearSession` deja claves de grupo | `client/src/api/session.test.js` |
| Forma del cuerpo, base64url, tamaños, ids repetidos, campos extra | `server/test/group-request.test.js` |
| Tamaño distinto del módulo, miembro sin certificado: nada guardado | `server/test/group-repository.test.js`, `server/test/groups.test.js` |
| Un miembro recibe envolturas ajenas; el alta o la lista de administración devuelven envolturas | `groups.test.js`, `group.test.js`, `group-repository.test.js` |
| Migración: `NOT NULL`, `RESTRICT`, `CASCADE`, se niega con grupos, rollback | `server/test/database.test.js` |

## 9. Reprodúcelo tú

Con la base de datos de desarrollo migrada y sin grupos del paso 12:

```bash
# 1. Verifica los certificados, genera K_G y saca el cuerpo del alta.
node scripts/clave-grupo.mjs envolver "Equipo de prueba" admin@empresa.com empleado@empresa.com
# 2. Envía ese cuerpo con el token del administrador ($A, ver README).
curl -s --cacert server/certs/cert.pem -X POST https://localhost:3000/api/private/admin/groups \
  -H "Authorization: Bearer $A" -H 'Content-Type: application/json' -d "$CUERPO"
# 3. Cada miembro abre su envoltura con su contraseña.
node scripts/clave-grupo.mjs abrir empleado@empresa.com demo1234 3
node scripts/clave-grupo.mjs abrir admin@empresa.com admin1234 3
node scripts/clave-grupo.mjs abrir empleado@empresa.com demo1234 3 --etiqueta-mal
```

El script imprime `K_G` en hexadecimal **solo para la demostración**; la
aplicación nunca la muestra, guarda ni envía. Salida real (24/11/2026,
grupo 3):

```text
Ver_KS(M_U, σ_U) de admin@empresa.com (id 42) = válida
Ver_KS(M_U, σ_U) de empleado@empresa.com (id 41) = válida

K_G = e6e5b1164876d218850d24137d49b6ba1dda6a285fe08c0a4670b0c284227883   (32 bytes; solo para la demostración)
L_v = "pi-tarjetas/clave-grupo/v1:v1"
w_G,U de admin@empresa.com = WrJpmN+AQ3k4RX8V9uUTyWChLvF/BOX5TBcj2L9P…D3KE2iLSpd21MQ== (344 caracteres), 256 bytes
w_G,U de empleado@empresa.com = VHVzlcBbrQQ2P2HrM40KCxUo9sWMWoDJOFjt6Y3x…k6xU3tkZc5FAAQ== (344 caracteres), 256 bytes

--- POST con el cuerpo del script → 201, grupo 3
--- POST con { name, memberIds } (paso 12) → 400 {"error":"Datos de grupo no válidos"}
--- POST con una envoltura de 384 bytes → 400 {"error":"Alguna clave de grupo envuelta no es válida"}

--- abrir (empleado)
Grupo 3 («Equipo de prueba»), keyVersion = 1
w_G,U = VHVzlcBbrQQ2P2HrM40KCxUo9sWMWoDJOFjt6Y3x…k6xU3tkZc5FAAQ== (344 caracteres)
L_v usada al abrir = "pi-tarjetas/clave-grupo/v1:v1"

K_G = e6e5b1164876d218850d24137d49b6ba1dda6a285fe08c0a4670b0c284227883   (32 bytes; solo para la demostración)
abrirClaveGrupo → CryptoKey AES-GCM-256, exportable: false, usos: wrapKey, unwrapKey

--- abrir (administrador): la misma K_G
--- abrir --etiqueta-mal
L_v usada al abrir = "pi-tarjetas/clave-grupo/v1:v2"   (otra versión, a propósito)

RSA-OAEP⁻¹ falla: la envoltura no se abre con esta etiqueta → «No se ha podido abrir la clave de este grupo».
```

Las dos envolturas son distintas aunque cifran la misma `K_G`: OAEP es
aleatorio. Las dos personas obtienen la misma `K_G` con su propia `k_U`.
