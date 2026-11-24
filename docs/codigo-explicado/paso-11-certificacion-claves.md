# Código explicado · Paso 11: certificación de claves públicas

Extractos del código real del paso 11, en el orden en que se ejecutan, con
la notación de la memoria. El diagrama de secuencia está en
[diagrama-secuencia-certificacion-claves.md](../diagrama-secuencia-certificacion-claves.md)
y el cambio OpenSpec en
`openspec/changes/archive/2026-11-24-paso-11-certificacion-claves-publicas/` (archivado; spec vigente en `openspec/specs/certificacion-claves/spec.md`).

| Símbolo | Qué es | Dónde vive |
|---|---|---|
| `k_S` | Clave privada de firma del servidor (ECDSA P-256) | `server/keys/firma-privada.pem`, fuera de git |
| `K_S` | Clave pública de firma del servidor | `server/keys/firma-publica.pem` y dentro del JavaScript del cliente |
| `K_U` | Clave pública RSA-OAEP del usuario (paso 7) | `USER.publicKey` |
| `M_U` | Mensaje que se firma | Se calcula, no se guarda |
| `σ_U` | Certificado: `Sig_kS(M_U)`, 64 bytes | `USER.publicKeyCertificate` |

## Por qué estos algoritmos

### Firma digital y no cifrado ni MAC

Lo que hay que proteger de `K_U` es su **autenticidad**: que sea la que se
registró y no otra. Su confidencialidad no importa, porque es pública. Eso
lo da una **firma digital**: solo quien tiene `k_S` puede firmar, y cualquiera
que tenga `K_S` puede comprobar la firma.

- **Cifrar** `K_U` no sirve: no aporta autenticidad, y el navegador
  necesitaría una clave para descifrarla.
- **Un MAC (HMAC)** tampoco sirve. Es simétrico: la clave que verifica es la
  misma que firma. Para verificar en el navegador habría que darle esa clave,
  y entonces cualquiera podría fabricar certificados.

### ECDSA sobre la curva P-256

| Opción | Seguridad | Tamaño de la firma | ¿Lo verifica Web Crypto? | Decisión |
|---|---|---|---|---|
| **ECDSA P-256 + SHA-256** | ~128 bits | 64 bytes | Sí, en todos los navegadores | **Elegida** |
| Ed25519 | ~128 bits | 64 bytes | Solo en navegadores recientes | Descartada por compatibilidad |
| RSA-PSS 3072 | ~128 bits | 384 bytes | Sí | Descartada: firma 6 veces mayor, claves lentas de generar |
| RSA-PSS 2048 | ~112 bits | 256 bytes | Sí | Descartada: por debajo de 128 bits |

- **Seguridad de 128 bits.** Romper ECDSA P-256 exige resolver el logaritmo
  discreto en una curva de 256 bits, y el mejor ataque conocido (rho de
  Pollard) cuesta unas 2¹²⁸ operaciones. Es el mismo nivel que AES-128 y que
  `K_D` (paso 7). NIST SP 800-57 lo considera suficiente más allá de 2030.
- **Por qué una curva elíptica y no RSA.** Con RSA el mismo nivel de
  seguridad exige un módulo de 3072 bits (firmas de 384 bytes). Con curvas
  elípticas bastan 256 bits, porque el logaritmo discreto en curvas no admite
  los ataques subexponenciales que sí sirven para factorizar `n`.
- **Mismo par para el JWT.** P-256 + SHA-256 es exactamente ES256 (RFC 7518),
  el algoritmo previsto para la firma asimétrica del JWT pendiente en
  `paso-2-middleware-jwt`.
- **Su punto débil.** ECDSA necesita un número aleatorio `k` nuevo en cada
  firma: si se repite, se puede despejar `k_S` (es lo que le pasó a la PS3).
  Aquí `k` lo genera OpenSSL con el generador aleatorio del sistema, y un
  test comprueba que dos firmas del mismo mensaje son distintas. Ed25519 no
  tiene este problema, porque `k` es determinista. Si no importara la
  compatibilidad, sería la opción preferible.

### SHA-256 como resumen

ECDSA firma el resumen del mensaje, no el mensaje. SHA-256 da 128 bits de
resistencia a colisiones, el mismo nivel que la curva. Un resumen mayor
(SHA-384, SHA-512) no aumentaría la seguridad, porque la limita la curva.

### Mensaje JSON con etiqueta de contexto

`M_U = JSON.stringify(["pi-tarjetas/clave-publica/v1", id, email, K_U])`.

- **JSON y no concatenación.** Con `id ‖ email ‖ K_U`, un email con
  separadores podría hacer que dos usuarios distintos dieran el mismo
  mensaje. En un array JSON cada campo va delimitado y escapado.
- **`id` y `email`.** Atan la clave a un usuario concreto: copiar la clave y
  el certificado de otro usuario no verifica.
- **La etiqueta.** Separa este uso de `k_S` de cualquier otro (el JWT, el
  futuro registro de operaciones). Una firma válida de `k_S` sobre otra cosa
  no sirve como certificado. Es separación de dominios.

## 1. Generar el par del servidor

`scripts/generar-claves-servidor.mjs`

```js
// prime256v1 es el nombre de OpenSSL para P-256 (secp256r1).
const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },   // k_S
  publicKeyEncoding: { type: 'spki', format: 'pem' },     // K_S
});

mkdirSync(KEYS_DIR, { recursive: true });
writeFileSync(PRIVATE_FILE, privateKey, { mode: 0o600 });  // solo el dueño la lee
chmodSync(PRIVATE_FILE, 0o600);
writeFileSync(PUBLIC_FILE, publicKey);
```

- `generateKeyPairSync('ec', …)` elige al azar el escalar privado
  `k_S ∈ [1, n−1]` y calcula el punto `K_S = k_S·G` de la curva.
- PKCS#8 y SPKI son los formatos estándar de clave privada y pública. Los
  leen tanto `node:crypto` como Web Crypto.
- `0o600`: solo el usuario que arranca el servidor puede leer `k_S`.
  `server/keys/` está en `.gitignore`.
- El script no sobrescribe sin `--force`. Regenerar el par invalida todos los
  certificados.

## 2. Cargar `k_S` al arrancar

`server/src/infrastructure/security/signing-service.js`

```js
export function parseSigningKey(pem) {
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new SigningKeyError('El fichero no contiene una clave privada válida');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== CURVE) {
    throw new SigningKeyError('La clave de firma debe ser ECDSA P-256');
  }
  return key;
}
```

- Se rechaza cualquier clave que no sea P-256, por ejemplo una RSA o una
  P-384. Así nadie arranca el servidor con una clave inesperada.
- Los mensajes de error **no incluyen el contenido del fichero**: solo la
  ruta. Un test lo comprueba.

`server/index.js`

```js
let signingService;
try {
  signingService = loadSigningService(config.signingKeyFile);
} catch (error) {
  console.error(error.message);   // ruta + «npm run claves:servidor», nunca la clave
  process.exit(1);
}
```

No hay clave de desarrollo por defecto, a diferencia de la pimienta del
paso 8. Una clave de firma conocida permitiría a cualquiera fabricar
certificados.

## 3. Firmar: `Sig_kS(M)`

`server/src/infrastructure/security/signing-service.js`

```js
const HASH = 'sha256';
const ENCODING = 'ieee-p1363';

sign(bytes) {
  return sign(HASH, bytes, { key: privateKey, dsaEncoding: ENCODING });
},
```

- `sign('sha256', M, k_S)` calcula `e = SHA-256(M)` y la firma ECDSA
  `(r, s)`: `r = (k·G).x mod n`, `s = k⁻¹(e + r·k_S) mod n`, con `k`
  aleatorio.
- `dsaEncoding: 'ieee-p1363'` devuelve `r ‖ s`, 32 + 32 = 64 bytes. Es el
  único formato que acepta Web Crypto. El de Node por defecto es DER (unos 70
  bytes con cabeceras ASN.1) y el navegador lo rechazaría. Un test comprueba
  que una firma DER no verifica.
- `privateKey` es un `KeyObject` dentro del cierre: el servicio no lo
  devuelve ni lo serializa.

## 4. Construir `M_U` y certificar

`server/src/infrastructure/security/certificate-message.js`

```js
export const CERTIFICATE_LABEL = 'pi-tarjetas/clave-publica/v1';

export function certificateMessage({ id, email, publicKey }) {
  if (!Number.isSafeInteger(id) || id < 1) throw new TypeError('id de usuario no válido');
  if (typeof email !== 'string' || typeof publicKey !== 'string') throw new TypeError('email o clave no válidos');
  return Buffer.from(JSON.stringify([CERTIFICATE_LABEL, id, email, publicKey]), 'utf8');
}

export function createPublicKeyCertifier(signingService) {
  return function certifyPublicKey(user) {
    return signingService.sign(certificateMessage(user)).toString('base64');  // σ_U
  };
}
```

- `id` tiene que ser un número: `"3"` y `3` darían JSON distinto. Por eso se
  exige un entero, tanto aquí como en el cliente.
- El cliente construye el mismo mensaje en
  `client/src/security/certificados.js`. El servidor no importa código del
  cliente, así que `server/test/certificate-message.test.js` comprueba que
  los dos producen los mismos bytes, incluso con `|`, comillas o `ñ` en el email.

## 5. El alta firma en la misma transacción

`server/src/infrastructure/database/user-repository.js`

```js
async create({ name, email, isAdmin, loginKeySalt, loginKeyHash, publicKey, encryptedPrivateKey, privateKeyIv },
             { certify } = {}) {
  return knex.transaction(async (trx) => {
    const [created] = await trx('USER')
      .insert({ name, email, isAdmin, loginKeySalt, loginKeyHash, publicKey, encryptedPrivateKey, privateKeyIv })
      .returning(ADMIN_COLUMNS);                       // aquí ya existe id_U
    if (certify && publicKey) {
      const publicKeyCertificate = await certify({ id: created.id, email: created.email, publicKey });
      await trx('USER').where({ id: created.id }).update({ publicKeyCertificate });
    }
    return created;
  });
},
```

- `M_U` necesita `id_U`, que asigna la base de datos al insertar. Por eso se
  inserta, se firma y se actualiza **dentro de una transacción**. Si la firma
  lanza un error, se deshace el `INSERT` y no queda ningún usuario sin
  certificado. Lo comprueban tests del repositorio y del servicio.
- El certificado se firma con el `email` normalizado tal como se guarda
  (`created.email`), no con el que escribió el administrador.

`server/src/application/user-admin-service.js`

```js
export function createUserAdminService({ userRepository, loginKeyService, certifyPublicKey }) {
  if (typeof certifyPublicKey !== 'function') throw new TypeError('Falta el certificador de claves públicas');
  …
  return toAdminUser(await userRepository.create({ … }, { certify: certifyPublicKey }));
```

El servicio no arranca sin certificador. Así ningún camino de alta puede
olvidarse de certificar.

## 6. Ruta de claves certificadas

`server/src/infrastructure/http/user-request.js`

```js
export const MAX_PUBLIC_KEY_IDS = 50;

export function parsePublicKeyIds(value) {
  if (typeof value !== 'string' || value.length === 0) return null;   // ?ids=1&ids=2 llega como array → null
  const parts = value.split(',');
  if (parts.length > MAX_PUBLIC_KEY_IDS) return null;                 // acota el trabajo por petición
  const ids = parts.map(parseUserId);                                 // solo /^[1-9]\d*$/
  if (ids.some((id) => id === null)) return null;
  return new Set(ids).size === ids.length ? ids : null;               // sin repetidos
}
```

`server/src/infrastructure/http/admin-router.js`

```js
router.use(requireAdmin);              // 403 si no es administrador (comprobado también en la BD)
…
router.get('/public-keys', async (request, response) => {
  const ids = parsePublicKeyIds(request.query.ids);
  if (!ids) return response.status(400).json({ error: INVALID_PUBLIC_KEY_IDS });
  return response.json({ keys: await userAdminService.publicKeys(ids) });
});
```

`server/src/infrastructure/database/user-repository.js` y `server/src/domain/user.js`

```js
knex('USER')
  .select('id', 'email', 'publicKey', 'publicKeyCertificate')   // nunca sal, hash ni c_kU
  .whereIn('id', ids)                                           // parámetros, sin SQL a mano
  .whereNotNull('publicKey')
  .whereNotNull('publicKeyCertificate')
  .orderBy('id');

export function toCertifiedPublicKey(user) {
  return { id: user.id, email: user.email, publicKey: user.publicKey, certificate: user.publicKeyCertificate };
}
```

La ruta **no verifica** nada: no tendría sentido que el servidor se
certificara a sí mismo. Solo entrega los datos, y la verificación la hace el
navegador.

## 7. `K_S` llega al navegador al compilar

`client/vite.config.js`

```js
function serverSigningKeyDefine() {
  const pem = readPem(SERVER_SIGNING_PUBLIC_KEY, 'la clave pública de firma del servidor', '… npm run claves:servidor …')
    .toString('utf8');
  return { __CLAVE_PUBLICA_SERVIDOR__: JSON.stringify(pem) };
}
```

`client/src/security/clave-servidor.js`

```js
export function obtenerClaveServidor() {
  if (typeof __CLAVE_PUBLICA_SERVIDOR__ === 'undefined') {
    return Promise.reject(new Error('Falta la clave pública del servidor en el cliente compilado'));
  }
  claveServidor ??= importarClaveServidor(__CLAVE_PUBLICA_SERVIDOR__);
  return claveServidor;
}
```

`K_S` nunca se pide a la API. Si la diera el servidor, un atacante que
controlara las respuestas podría dar a la vez una `K_S` falsa y certificados
firmados con ella. Vite sustituye la constante al compilar, así que `K_S` va
dentro del JavaScript.

## 8. Verificar en el navegador: `Ver_KS(M_U, σ_U)`

`client/src/security/certificados.js`

```js
const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' };
const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' };
const LONGITUD_FIRMA = 64;

export async function importarClaveServidor(pemOBase64) {
  const base64 = String(pemOBase64).replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s+/g, '');
  return subtle.importKey('spki', fromBase64(base64), ECDSA_P256, false, ['verify']);   // solo verificar
}

export async function verificarClavePublica(K_S, { id, email, publicKey, certificate } = {}) {
  let mensaje;
  let firma;
  try {
    mensaje = mensajeCertificado({ id, email, publicKey });   // M_U reconstruido con lo recibido
    firma = fromBase64(certificate);                          // σ_U
  } catch {
    throw new CertificadoError();                             // datos que faltan o mal formados
  }
  if (firma.length !== LONGITUD_FIRMA) throw new CertificadoError();   // solo r ‖ s (P1363)

  const valida = await subtle.verify(ECDSA_SHA256, K_S, firma, mensaje);
  if (!valida) throw new CertificadoError();

  let K_U;
  try {
    K_U = await importarClavePublica(publicKey);              // K_U como RSA-OAEP, uso «encrypt»
  } catch {
    throw new CertificadoError();
  }
  if (!(K_U.algorithm.modulusLength >= BITS_MINIMOS_RSA)) throw new CertificadoError();   // ≥ 2048 bits
  return K_U;
}
```

- `subtle.verify` calcula `e = SHA-256(M_U)`, `w = s⁻¹ mod n`,
  `P = (e·w)·G + (r·w)·K_S` y acepta solo si `P.x mod n = r`.
- La función **solo devuelve `K_U` si el certificado es válido**. No hay otra
  forma prevista de obtener la clave pública de otro usuario, así que en el
  paso 13 no se puede olvidar la comprobación.
- Aunque el servidor solo certifica claves de 2048 bits o más, el cliente lo
  comprueba también (`BITS_MINIMOS_RSA`). Es defensa en profundidad, añadida
  en la [revisión criptográfica](../revisiones/paso-11-revision-criptografica.md#h2-el-cliente-no-comprobaba-el-tamaño-de-k_u-defensa-en-profundidad-corregido).
- `subtle.verify` acepta también `(r, n − s)`, porque ECDSA es maleable.
  Solo vale para el mismo `M_U`, así que no tiene impacto; hay un test que
  lo fija.
- Todos los fallos lanzan el mismo `CertificadoError`, con el mensaje «La
  clave pública de este usuario no está certificada por el servidor.».

## 9. Tests de seguridad

| Qué se comprueba | Test |
|---|---|
| Clave sustituida por otra válida, certificado de otro usuario, email o id cambiados, byte alterado, firma de otro contexto, otra clave de firma, formato DER, datos mal formados, RSA de menos de 2048 bits, firma maleable `(r, n − s)` | `client/src/security/certificados.test.js` |
| Mismo `M_U` en servidor y cliente; firma de Node verificada con Web Crypto | `server/test/certificate-message.test.js` |
| Solo P-256; firmas distintas en cada llamada; el error no filtra la clave | `server/test/signing-service.test.js` |
| `401`, `403`, `400`; respuesta sin sal, hash ni `c_kU`; alta certificada; clave cambiada en la BD detectada; renombrar no rompe el certificado | `server/test/admin-users.test.js` |
| Transacción del alta: si la firma falla no queda usuario | `server/test/user-repository.test.js`, `server/test/user-admin-service.test.js` |
| La migración y la semilla certifican | `server/test/database.test.js` |

La revisión criptográfica completa (20 comprobaciones, hallazgos y evidencias)
está en [revisiones/paso-11-revision-criptografica.md](../revisiones/paso-11-revision-criptografica.md).

## 10. Reprodúcelo tú

```bash
npm run claves:servidor                          # crea server/keys/
npm run db:migrate --workspace=server            # añade USER.publicKeyCertificate
node scripts/certificar-usuarios.mjs             # certifica a los usuarios existentes
node scripts/certificado-clave.mjs empleado@empresa.com             # → válida
node scripts/certificado-clave.mjs empleado@empresa.com --alterar   # → NO válida
```
