# Código explicado · Paso 15: contrato de corresponsabilidad

> Cambio OpenSpec `openspec/changes/paso-15-contrato`. Diagramas en
> [diagrama-secuencia-contrato.md](../diagrama-secuencia-contrato.md).
> Las decisiones D1 a D8 están en el `design.md` del cambio; aquí se ve cómo
> queda cada una en el código real. Revisión criptográfica en
> [revisiones/paso-15-revision-criptografica.md](../revisiones/paso-15-revision-criptografica.md).

Cada grupo tiene ahora un **contrato de corresponsabilidad**: un texto en
Markdown que fija las obligaciones de los miembros sobre las tarjetas del
grupo. Lo genera el navegador del administrador a partir de una plantilla, lo
cifra para que solo lo lean los miembros y lo guarda una vez. Cada miembro lo
descifra, comprueba su resumen y lo descarga como `.md`. El resumen `h_C`
queda guardado para la fase siguiente, en la que cada miembro lo firmará.

```
K_C      ← 32 bytes aleatorios (AES-256), uno por contrato
c_C      = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:" ‖ G)          n + 16 bytes
w_C,G    = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:" ‖ G ‖ ":v" ‖ v)    48 bytes
h_C      = SHA-256(contrato)                                                 32 bytes
```

## Por qué estos algoritmos

### Una clave propia `K_C`, envuelta con `K_G`

Es el mismo esquema que las tarjetas de grupo del paso 14: los datos se
cifran con una clave propia y esa clave se envuelve con `K_G`.

| Opción | Al rotar `K_G` (paso 16) | Usos de `K_G` | Alta de un miembro |
|---|---|---|---|
| **`K_C` envuelta con `K_G` (AES-GCM)** | Reenvolver 32 bytes | Solo `wrapKey`/`unwrapKey` | Nada: ya tiene `K_G` |
| Contrato cifrado directamente con `K_G` | Recifrar el contrato entero | Habría que añadir `encrypt`/`decrypt` | Nada |
| `K_C` envuelta con `K_U` de cada miembro (RSA-OAEP) | Nada | Sin cambios | Una envoltura más; además sería un uso nuevo de `K_U` con su propia etiqueta OAEP |

La primera mantiene `K_G` con un solo uso (mínimo privilegio) y deja la
rotación en reenvolver una clave pequeña.

### AES-256-GCM, también para la envoltura

GCM es cifrado autenticado: si cambia un bit de `c_C`, de su VI, del AAD o de
la clave, la apertura falla. Para la envoltura se usa también GCM, y no
AES-KW (RFC 3394), porque AES-KW no admite datos asociados: la envoltura no
quedaría atada al grupo ni a la versión de `K_G`.

| Alternativa | Por qué no |
|---|---|
| AES-KW | Sin AAD: un servidor malicioso podría mover envolturas entre grupos o versiones. |
| AES-CBC + HMAC | Dos claves y dos operaciones para lo que GCM da en una. |
| ChaCha20-Poly1305 | Igual de seguro, pero Web Crypto no lo ofrece. |
| VI determinista | `K_G` envuelve claves en navegadores distintos sin un contador común. Un VI aleatorio de 96 bits es seguro hasta 2³² mensajes por clave (NIST SP 800-38D), muy por encima de un contrato por grupo y versión más sus tarjetas. |

### Los dos AAD

- `c_C` lleva `"contrato:<G>"`: el contrato de un grupo no se acepta como el
  de otro.
- `w_C,G` lleva `"contrato:<G>:v<v>"`: la envoltura queda atada al grupo y a
  la versión de `K_G`, que el paso 16 cambiará al rotar.
- El prefijo `contrato:` separa este uso de `K_G` del de las tarjetas
  (`tarjeta:<id>:v<v>`). Una envoltura de tarjeta presentada como la del
  contrato no se abre (hay un test para ello).

### `h_C = SHA-256(contrato)`

- Identifica el texto exacto. Es lo que firmará cada miembro con ECDSA P-256
  en la fase siguiente, y ECDSA en Web Crypto usa SHA-256.
- Al abrir, el navegador lo recalcula y lo compara con el guardado. Si el
  servidor devolviera un `h_C` distinto del contrato cifrado, la apertura
  falla.
- No es un HMAC a propósito: cualquiera con el texto, también un tercero,
  tiene que poder comprobarlo sin una clave.
- SHA3-256 no está en Web Crypto.

## 1. Rellenar la plantilla sin que los nombres cambien su estructura (D4)

Los nombres de usuario solo se recortan de espacios al darlos de alta
(`user-request.js#parseName`). Un nombre puede contener un salto de línea,
Markdown, HTML o un `{{campo}}`. `client/src/contrato/plantilla.js`:

```js
// Caracteres de control (C0, DEL, C1) y separadores de línea y párrafo de Unicode.
const CONTROL = /[\p{Cc}\u2028\u2029]/gu;
// Caracteres con significado en Markdown o HTML dentro de una línea.
const MARKDOWN = /[\\`*_{}[\]<>()#!|~&]/g;

export function textoSeguro(valor) {
  return String(valor ?? '')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(MARKDOWN, (c) => `\\${c}`);
}
```

1. Los caracteres de control y los separadores de línea de Unicode pasan a
   ser espacios: un nombre no puede abrir una línea nueva, así que no puede
   crear un título (`# …`), un elemento de lista ni una cláusula.
2. Los espacios seguidos se colapsan.
3. Cada carácter con significado en Markdown o HTML se escapa con `\`: un
   nombre como `[pulsa](https://…) <img src=x>` queda como texto literal, sin
   enlace ni etiqueta. La barra invertida se escapa la primera, dentro de la
   misma clase, así que no se puede «deshacer» un escape.

```js
export function rellenarContrato({ grupo, miembros, administrador, fecha }, plantilla = PLANTILLA_CONTRATO) {
  if (!Array.isArray(miembros) || miembros.length === 0) throw new TypeError('El contrato necesita miembros');
  const valores = {
    grupo: textoSeguro(grupo),
    miembros: [...miembros].sort((a, b) => a.id - b.id).map((m) => `- ${persona(m)}`).join('\n'),
    administrador: persona(administrador ?? {}),
    fecha: fechaContrato(fecha),
  };
  return plantilla.replace(/\{\{(\w+)\}\}/g, (_, campo) => {
    if (!CAMPOS.has(campo)) throw new Error(`Campo desconocido en la plantilla del contrato: ${campo}`);
    return valores[campo];
  });
}
```

- **Una sola pasada.** `String.prototype.replace` con una expresión global
  recorre la plantilla una vez; lo que se inserta no se vuelve a examinar.
  Un grupo llamado `{{fecha}}` además llega escapado (`\{\{fecha\}\}`), así
  que no se sustituiría ni en una segunda pasada.
- **Campo desconocido = error**, nunca un `{{…}}` sin rellenar.
- **Miembros ordenados por id**: el mismo grupo produce el mismo texto, y por
  tanto el mismo `h_C`, sea cual sea el orden en que lleguen.
- **Fecha** con `Intl.DateTimeFormat('es-ES', { dateStyle: 'long' })`:
  «22 de diciembre de 2026».

La plantilla no tiene ningún campo de tarjeta, así que el contrato no puede
llevar números, caducidades ni CVV.

## 2. Cifrar el contrato (D1)

`client/src/security/contrato.js`:

```js
export async function cifrarContrato(K_G, groupId, keyVersion, texto) {
  const aadW = aadEnvolturaContrato(groupId, keyVersion);
  const aadC = aadContrato(groupId);
  if (typeof texto !== 'string' || texto.length === 0) throw new TypeError('Contrato vacío');
  const claro = encoder.encode(texto);
  if (claro.length > MAX_CONTRATO_BYTES) throw new RangeError('Contrato demasiado largo');

  const raw = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  try {
    const K_C = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const ivC = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const ciphertext = await subtle.encrypt(gcm(ivC, aadC), K_C, claro);

    const exportable = await subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt']);
    const ivW = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const wrapped = await subtle.wrapKey('raw', exportable, K_G, gcm(ivW, aadW));

    return {
      contract: { iv: toBase64(ivC), ciphertext: toBase64(ciphertext) },
      wrappedKey: toBase64(wrapped),
      wrappedKeyIv: toBase64(ivW),
      keyVersion,
      hash: toBase64(await resumen(claro)),
    };
  } finally {
    raw.fill(0);
  }
}
```

- **Todo se valida antes de generar `K_C`**: grupo y versión (los dos AAD
  lanzan `TypeError` si no son enteros ≥ 1), texto no vacío y como mucho
  32 KiB. Con una entrada no válida no se genera ninguna clave (es el
  hallazgo H2 del paso 14, aplicado desde el principio).
- **`K_C` para cifrar no es exportable.** `wrapKey` exige una clave
  exportable, así que se importa una segunda copia solo para envolverla.
- **`raw.fill(0)` en un `finally`**: los bytes de `K_C` se borran también si
  `wrapKey` falla (hay un test que lo provoca con una `K_G` sin el uso
  `wrapKey`).
- Dos VI distintos, uno por operación GCM y cada uno con su clave.

## 3. Abrir y comprobar (D1, D7)

```js
export async function abrirContrato(K_G, groupId, { contract, wrappedKey, wrappedKeyIv, keyVersion, hash } = {}) {
  try {
    const wrapped = fromBase64(wrappedKey);
    const ivW = fromBase64(wrappedKeyIv);
    const ivC = fromBase64(contract?.iv);
    const esperado = fromBase64(hash);
    if (wrapped.length !== CONTRATO_WRAPPED_KEY_LENGTH || ivW.length !== IV_LENGTH
      || ivC.length !== IV_LENGTH || esperado.length !== CONTRATO_HASH_LENGTH) {
      throw new ContratoError();
    }
    const K_C = await subtle.unwrapKey(
      'raw', wrapped, K_G, gcm(ivW, aadEnvolturaContrato(groupId, keyVersion)),
      'AES-GCM', false, ['decrypt'],
    );
    const claro = new Uint8Array(await subtle.decrypt(gcm(ivC, aadContrato(groupId)), K_C, fromBase64(contract.ciphertext)));
    if (!iguales(await resumen(claro), esperado)) throw new ContratoError();
    return decoder.decode(claro);
  } catch {
    throw new ContratoError();
  }
}
```

- **`groupId` lo pone quien llama** (el id del grupo en el que el usuario
  pulsó), no la respuesta del servidor: un contrato de otro grupo no se abre.
- `K_C` sale de `unwrapKey` **no exportable y solo con `decrypt`**: en el
  navegador del miembro sus bytes nunca están en JavaScript.
- El `TextDecoder` es `fatal: true`: bytes que no son UTF-8 válido también
  fallan.
- **Un único error** («No se ha podido abrir el contrato.») para cualquier
  causa, sin texto parcial.
- La comparación de `h_C` no es de tiempo constante: `h_C` no es secreto.

## 4. Validar la forma en el servidor (D6)

`server/src/infrastructure/http/group-contract-request.js` comprueba que llega
exactamente lo que produce `cifrarContrato`:

```js
export function parseCreateContractRequest(body) {
  if (!isPlainObject(body) || !hasOnlyFields(body, FIELDS)) return null;
  const { contract } = body;
  if (!isPlainObject(contract) || !hasOnlyFields(contract, CONTRACT_FIELDS)) return null;

  if (base64Length(contract.iv) !== CONTRACT_IV_LENGTH) return null;
  const ciphertext = base64Length(contract.ciphertext);
  if (ciphertext < MIN_CONTRACT_CIPHERTEXT || ciphertext > MAX_CONTRACT_CIPHERTEXT) return null;
  if (base64Length(body.wrappedKey) !== CONTRACT_WRAPPED_KEY_LENGTH) return null;
  if (base64Length(body.wrappedKeyIv) !== CONTRACT_WRAPPED_KEY_IV_LENGTH) return null;
  if (base64Length(body.hash) !== CONTRACT_HASH_LENGTH) return null;
  if (!Number.isSafeInteger(body.keyVersion) || body.keyVersion < 1) return null;
  …
}
```

- **Sin campos de más**: un cliente que enviara por error el texto en claro
  (`plaintext`) o `K_C` recibe `400` y no se guarda nada.
- **Base64 estricto** (`base64Length` del paso 10): ida y vuelta exacta.
- **Tamaños**: VI 12; `c_C` de 17 (1 byte + etiqueta) a 32 784 (32 KiB +
  etiqueta); `w_C,G` 48; `VI_w` 12; `h_C` 32. Limita también lo que un
  cliente puede escribir en la base de datos.

## 5. Autorización y unicidad (D2, D5)

### Router: el usuario del token, el grupo de la URL

`admin-group-contract-router.js` se monta en `/admin/groups/:groupId/contract`,
detrás de la autenticación y de `requireAdmin` (un empleado recibe `403` antes
de que se lea nada). Un `:groupId` que no es un entero positivo es `404`, como
un grupo inexistente.

### Repositorio: creador, versión y contrato existente en una transacción

`server/src/infrastructure/database/group-contract-repository.js`:

```js
async createForCreator(groupId, userId, { contract, wrappedKey, wrappedKeyIv, keyVersion, hash }) {
  try {
    return await knex.transaction(async (trx) => {
      const group = await trx('USER_GROUP').select('keyVersion').where({ id: groupId, createdBy: userId }).first();
      if (!group) throw new GroupNotCreatedByUserError();
      if (group.keyVersion !== keyVersion) throw new KeyVersionMismatchError();
      if (await trx('GROUP_CONTRACT').select('groupId').where({ groupId }).first()) throw new ContractExistsError();
      await trx('GROUP_CONTRACT').insert({ groupId, contractIv: contract.iv, … });
      return trx('GROUP_CONTRACT').select(CONTRACT_COLUMNS).where({ groupId }).first();
    });
  } catch (error) {
    if (isPrimaryKeyViolation(error)) throw new ContractExistsError();
    throw error;
  }
}
```

- **Creador**: otro administrador recibe `404` «Grupo no encontrado», igual
  que si el grupo no existiera.
- **Versión**: si `K_G` ha cambiado, `409` «La clave del grupo ha cambiado».
- **Un contrato por grupo**: `groupId` es la clave primaria de
  `GROUP_CONTRACT`. Si ya existe, `409` «El grupo ya tiene contrato» y el
  guardado no cambia. Dos altas simultáneas: una gana y la otra choca con la
  clave primaria, que también se traduce a `409` (hay un test).

El servicio (`group-contract-service.js`) traduce estos errores a los de la
aplicación y devuelve solo `{ groupId, hash, keyVersion, createdAt }`.

### Lectura: siempre desde el usuario y por `GROUP_MEMBER`

```js
async findForMember(groupId, userId) {
  return knex('GROUP_CONTRACT')
    .join('GROUP_MEMBER', function joinMember() {
      this.on('GROUP_MEMBER.groupId', '=', 'GROUP_CONTRACT.groupId').andOnVal('GROUP_MEMBER.userId', '=', userId);
    })
    .select(CONTRACT_COLUMNS)
    .where('GROUP_CONTRACT.groupId', groupId)
    .first();
}
```

Si quien pregunta no es miembro no hay fila, y la respuesta es `404`
«Contrato no encontrado», la misma que para un grupo inexistente, sin
contrato o con un id no válido: no revela qué grupos existen.

### `hasContract` en los listados

`group-repository.js` añade a los dos listados de grupos:

```js
const HAS_CONTRACT = 'EXISTS (SELECT 1 FROM GROUP_CONTRACT WHERE GROUP_CONTRACT.groupId = USER_GROUP.id) AS hasContract';
```

Es solo un booleano: ningún dato del contrato sale en los listados.

## 6. Almacenamiento (D5)

`server/migrations/20261222120000_create_group_contract_table.cjs` crea
`GROUP_CONTRACT`: `groupId` (clave primaria y foránea a `USER_GROUP` con
`ON DELETE CASCADE`), `contractIv`, `contractCiphertext`, `wrappedKey`,
`wrappedKeyIv`, `keyVersion`, `hash` (todos `NOT NULL`) y `createdAt`. Sin
texto en claro ni claves.

## 7. `K_G` del grupo recién creado (D3)

`generarClaveGrupoYClave` (en `claves-grupo.js`) importa `K_G` no exportable
**antes** de borrar sus bytes y la devuelve junto a las envolturas. El panel
la guarda en la sesión con el id que asigna el servidor y la usa para el
contrato:

```js
const { envolturas, K_G } = await envolverClaveParaMiembros(K_S, miembros, claves);
const group = await createGroup({ name: name.trim(), members: envolturas });
setGroupKey(group.id, K_G);
…
try {
  await enviarContrato(group, K_G, self);
  markContract(group.id);
} catch (error) {
  if (error instanceof SessionExpiredError) throw error;
  setAlert(`${CONTRACT_FAILED} (…). Usa «Generar contrato».`);
}
```

Si el contrato falla, el grupo ya existe: la alerta lo explica y el grupo
muestra «Generar contrato». `createGroup` descarta la carga de grupos de la
sesión para que «Mis grupos» y «Mis tarjetas» vean el grupo nuevo.

## 8. Descarga (D7)

`client/src/api/groups.js`:

```js
export async function descargarContrato(groupId, { document = globalThis.document, URL = globalThis.URL } = {}) {
  const datos = await getContract(groupId);
  const K_G = getGroupKey(groupId);
  if (!K_G) throw new ContratoError();
  const texto = await abrirContrato(K_G, groupId, datos);

  const url = URL.createObjectURL(new Blob([texto], { type: 'text/markdown;charset=utf-8' }));
  try {
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `contrato-grupo-${groupId}.md`;
    …
    enlace.click();
    enlace.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return huellaHex(datos.hash);
}
```

- El texto solo va al `Blob`: no se renderiza, no se escribe en la consola,
  en `localStorage`, en la URL ni en el portapapeles.
- La URL `blob:` se revoca en un `finally`, también si falla el clic.
- Si la apertura falla, no se crea ni el `Blob` ni el enlace.
- «Mis grupos» muestra después la huella de `h_C` en grupos de 4 caracteres
  hexadecimales, para comparar copias entre miembros.

## 9. Tests de seguridad

| Qué se intenta | Dónde |
|---|---|
| Markdown, HTML, saltos de línea, control, `{{campo}}` en un nombre; campo desconocido; sin datos de tarjeta | `client/src/contrato/plantilla.test.js` |
| Tamaños; `h_C`; VI y envolturas distintas; texto en claro ausente de lo que se envía | `client/src/security/contrato.test.js` |
| Abrir con otro grupo, otra versión, otra `K_G`, una envoltura de tarjeta, un byte cambiado en `c_C`, `w_C,G` o sus VI, otro `h_C`, datos ausentes o con otro tamaño | `contrato.test.js` |
| `K_C` abierta no exportable; nada generado con entradas no válidas; bytes de `K_C` borrados si falla `wrapKey` | `contrato.test.js` |
| `generarClaveGrupoYClave`: `K_G` no exportable que abre lo que envuelve otra copia | `client/src/security/claves-grupo.test.js` |
| Solo los campos cifrados viajan; sin `K_G` no se descarga; apertura fallida sin `Blob`, enlace ni consola; URL revocada aunque falle el clic | `client/src/api/groups-contract.test.js` |
| Cada límite de tamaño, campos de más, base64 no estricto, `keyVersion` no entera | `server/test/group-contract-request.test.js` |
| Errores del repositorio traducidos; solo los campos previstos en las respuestas | `server/test/group-contract-service.test.js` |
| Grupo ajeno, versión antigua, contrato existente, alta simultánea: nada guardado; lectura solo para miembros | `server/test/group-contract-repository.test.js` |
| HTTP: `401`, `403` del empleado, `404` de grupo ajeno o inexistente, `409`, `400` por forma, ausencia de texto en claro en la base de datos, envoltura de tarjeta rechazada | `server/test/group-contracts.test.js` |
| `hasContract` sin datos del contrato | `server/test/groups.test.js`, `group.test.js` |
| Migración: `NOT NULL`, clave primaria, cascada, `down` | `server/test/database.test.js` |

## 10. Reprodúcelo tú

```bash
node scripts/contrato-grupo.mjs
node scripts/contrato-grupo.mjs --grupo-mal
node scripts/contrato-grupo.mjs --version-mal
node scripts/contrato-grupo.mjs --alterado
```

El script usa las mismas funciones que el navegador, no toca la base de datos
e imprime `K_G` y `K_C` **solo para la demostración**. Salida real
(22/12/2026):

```text
K_G                 e5df7b8a36ea06c75adb310fc39bd2ed1e0cb01c898b8028645ac5ea74a76777
contrato            1860 bytes UTF-8, empieza por «# Contrato de corresponsabilidad del grupo «Viajes de empresa»»
AAD_C               contrato:1
AAD_w               contrato:1:v1
VI_C   (12 bytes)   3e277b6797de528313800dda
c_C    (1876 bytes)  b981ac9bfc824897266c29291f479285…d475202fddaee560f0ebd4aaa6f7583d
VI_w   (12 bytes)   8a4d6bf9b24e660240d7b0ab
w_C,G  (48 bytes)   fea963972fee7aed414421dc55eef8d21b8f479ee33ebdef409f477c41a41b93cd8511e4585e880f5078f66ab8483b64
h_C    (32 bytes)   b4d3fe9275ffbf03724b368688986d81622e13d3883995b5bc4dc9092406ba07
huella              b4d3 fe92 75ff bf03 724b 3686 8898 6d81 622e 13d3 8839 95b5 bc4d c909 2406 ba07
K_C                 09b560b8779d86abfade10640a1f29992a0b401fbff0bde277c422281e5daaec

Abierto: h_C coincide y el texto es el mismo = true
```

`c_C` mide 1 860 + 16 = 1 876 bytes. `K_G`, `K_C`, los VI, `c_C` y `w_C,G`
cambian en cada ejecución; **`h_C` no**, porque el texto (datos de prueba y
fecha fijos) es siempre el mismo. El contrato que siembra
`01_usuarios_demo.cjs` usa los mismos datos y la misma fecha, así que su
huella también es `b4d3 fe92 …`.

Con `--grupo-mal`, `--version-mal` o `--alterado` la salida termina en
«No se abre con … : No se ha podido abrir el contrato.» y el código de salida
es 1. Los dos primeros fallan en la etiqueta GCM de `w_C,G` (AAD distinto);
el tercero, en la de `c_C`.

En la aplicación, al entrar como el empleado de prueba, «Mis grupos» muestra
«Descargar contrato» en «Viajes de empresa». Al pulsarlo se descarga
`contrato-grupo-<G>.md` y aparece la huella.
