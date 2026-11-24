# Revisión criptográfica del paso 11: certificación de claves públicas

Tarea 7.6 del cambio `paso-11-certificacion-claves-publicas`. La planificación
la reservaba al equipo; por decisión del equipo la hace Claude, con el objetivo
de que la revisión quede documentada y justificada. Fecha: 24-nov-2026.

**Conclusión: aprobada.** El diseño y la implementación cumplen la spec
`certificacion-claves`.

La revisión ha dado lugar a dos cambios en el código y tres tests nuevos (ver
[Hallazgos](#hallazgos)):

- El cliente exige ahora que `K_U` tenga 2048 bits o más (H2).
- Hay un test que fija la maleabilidad de ECDSA (H1).
- Hay un test que comprueba que renombrar a un usuario no rompe su
  certificado (H4).

Ningún hallazgo permite aceptar una clave pública que el servidor no haya
certificado.

## 1. Alcance y método

| Qué se revisa | Ficheros |
|---|---|
| Firma en el servidor | `server/src/infrastructure/security/signing-service.js` |
| Mensaje firmado y certificador | `server/src/infrastructure/security/certificate-message.js` |
| Verificación en el navegador | `client/src/security/certificados.js`, `client/src/security/clave-servidor.js` |
| Dónde se firma y quién puede pedir claves | `user-repository.js` (alta), `admin-router.js` y `user-request.js` (ruta `public-keys`) |
| Gestión de `k_S` | `scripts/generar-claves-servidor.mjs`, `server/src/config.js`, `server/index.js`, `.gitignore` |
| Documentación | Sección «Certificación de claves públicas (paso 11)» de `docs/primera-memoria/implementacion-y-seguridad.md` |

Método:

1. Lectura del código contra la spec y el diseño (D1 a D7).
2. Ejecución de los tests.
3. Experimentos con la clave real de desarrollo, que se repiten con los
   comandos del [apartado 6](#6-reprodúcelo-tú).

La pregunta que guía la revisión es una sola: **¿puede el navegador aceptar
como de U una clave pública que el servidor no ha certificado para U?**

## 2. Lista de comprobación

| # | Comprobación | Resultado | Evidencia |
|---|---|---|---|
| 1 | El servidor solo firma con ECDSA P-256 y rechaza RSA y otras curvas | ✅ | `signing-service.js:41`; tests de `parseSigningKey`. Con la clave de desarrollo: `tipo ec prime256v1` |
| 2 | La firma usa SHA-256 y formato P1363 de 64 bytes, el único que acepta Web Crypto | ✅ | `signing-service.js:61`; medido: P1363 = 64 bytes, DER = 71 |
| 3 | Cada firma usa un nonce `k` nuevo | ✅ | Dos firmas del mismo mensaje tienen distinta `r` (`r distinto true`); test «dos firmas del mismo mensaje son distintas» |
| 4 | `k_S` no sale del servicio: ni en el objeto, ni en errores, ni en logs | ✅ | El objeto solo tiene `publicKeyPem`, `sign` y `verify`; los errores llevan la ruta, no el contenido; tests de `loadSigningService` |
| 5 | `k_S` está fuera de git y protegida en disco | ✅ | `git check-ignore` la da por ignorada; ningún commit toca `server/keys/`; permisos `600` |
| 6 | `M_U` no es ambiguo: ningún email puede desplazar campos | ✅ | Array JSON (`certificate-message.js`); test con `"\|"`, comillas y barras |
| 7 | `M_U` ata la clave a un usuario concreto | ✅ | Lleva `id` y `email`; tests «certificado de otro usuario» y «cambian el email o el id» |
| 8 | Separación de dominios: una firma de `k_S` para otra cosa no vale como certificado | ✅ | Etiqueta `pi-tarjetas/clave-publica/v1`; test «firma válida de k_S sobre un mensaje sin la etiqueta» |
| 9 | Servidor y cliente construyen exactamente los mismos bytes | ✅ | Test cruzado en `certificate-message.test.js` (cuatro usuarios, con Unicode e id máximo) |
| 10 | El cliente verifica **antes** de importar o usar `K_U` | ✅ | `certificados.js:78` (verificar) va antes de `:83` (importar) |
| 11 | Cualquier fallo, sea de formato, firma o clave, acaba en `CertificadoError`, sin devolver la clave | ✅ | `certificados.js:70-88`; test «datos que faltan o mal formados» |
| 12 | `K_U` queda importada solo para cifrar, como RSA-OAEP, y no exportable | ✅ | `importarClavePublica`; test «devuelve K_U para cifrar» (`usages = ['encrypt']`) |
| 13 | `K_S` llega al navegador por el código compilado, no por la API | ✅ | `vite.config.js` y `clave-servidor.js`; ninguna ruta devuelve `K_S` |
| 14 | `K_S` solo sirve para verificar en el navegador | ✅ | `importKey(..., ['verify'])` (`certificados.js:58`) |
| 15 | El alta y la firma son atómicas: no quedan usuarios sin certificado | ✅ | Transacción en `user-repository.js:49-57`; test «si la firma falla no se guarda el usuario» |
| 16 | La ruta de claves solo la usa un administrador y no filtra secretos | ✅ | `router.use(requireAdmin)` (`admin-router.js:18`); tests 401, 403 y «no incluye sal, hash ni clave privada cifrada» |
| 17 | `ids` acotado y validado: no hay inyección ni consultas sin límite | ✅ | Como mucho 50 enteros distintos (`parsePublicKeyIds`); test con `1' OR 1=1` y 51 ids |
| 18 | Sin dependencias nuevas | ✅ | Solo `node:crypto` y Web Crypto; `package.json` solo añade el script |
| 19 | Los cambios permitidos en un usuario no rompen su certificado | ✅ | `PATCH` solo cambia `name`, que no forma parte de `M_U`; test nuevo (H4) |
| 20 | La memoria usa la notación de clase y explica los límites | ✅ | `K_S`, `k_S`, `Sig`/`Ver`, `σ_U` en la memoria y el glosario; «Lo que este paso no protege» |

## 3. Justificación de las decisiones revisadas

### 3.1 ¿Por qué una firma digital?

Lo que hay que proteger es la **asociación** entre `K_U` y el usuario U, no la
confidencialidad de `K_U`, que es pública. La comprobación la hace el
navegador. Hay tres opciones:

| Opción | Problema |
|---|---|
| Nada, confiar en HTTPS | HTTPS protege el canal, no lo guardado. Una `K_U` cambiada en la base de datos llega por un canal perfectamente seguro. |
| MAC (HMAC) | Para verificar, el navegador necesitaría la clave del MAC, y con ella podría fabricar certificados. |
| **Firma digital** | Verificar no permite firmar: `K_S` puede ir en el código del cliente sin riesgo. |

Es la idea del certificado X.509 del tema 7, con el servidor como autoridad
de certificación y sin el formato ASN.1.

### 3.2 ¿Por qué ECDSA P-256?

| Criterio | ECDSA P-256 | Ed25519 | RSA-PSS 3072 | RSA-PSS 2048 |
|---|---|---|---|---|
| Seguridad (bits) | 128 | ~128 | 128 | 112 |
| Tamaño de la firma | 64 B | 64 B | 384 B | 256 B |
| Tamaño de la clave pública | 65 B (91 en SPKI) | 32 B | 384 B | 256 B |
| Web Crypto en todos los navegadores | Sí | No en todos | Sí | Sí |
| `node:crypto` | Sí | Sí | Sí | Sí |
| Depende de un nonce aleatorio | **Sí** (ver H3) | No (determinista) | Sí (sal), pero sin riesgo de clave | Ídem |
| Reutilizable para el JWT (ES256) | Sí | EdDSA, menos soportado | PS256 | PS256 |

ECDSA P-256 es la única opción que reúne los 128 bits de seguridad, las firmas
cortas y el soporte universal en Web Crypto. Ed25519 sería técnicamente mejor,
porque no depende de un nonce, pero el soporte en navegadores no es todavía
universal. Queda como mejora futura en la memoria.

### 3.3 ¿Por qué SHA-256?

ECDSA firma el resumen `e = SHA-256(M)`. La seguridad frente a colisiones de
SHA-256 es de 128 bits, la misma que el logaritmo discreto en P-256. Un
resumen mayor no sube el nivel de seguridad, porque el eslabón débil sería la
curva, y uno menor lo bajaría. Es además la combinación estándar (ES256).

### 3.4 ¿Por qué formato P1363 y longitud fija?

Web Crypto solo acepta `r ‖ s` (32 + 32 bytes). Node usa DER por defecto
(70 a 72 bytes), así que el servidor fija `dsaEncoding: 'ieee-p1363'`. El
cliente exige exactamente 64 bytes antes de verificar. Así rechaza firmas DER
o truncadas sin pasarlas a la primitiva y deja un único formato válido.

### 3.5 ¿Por qué ese mensaje?

`M_U = JSON.stringify(["pi-tarjetas/clave-publica/v1", id, email, K_U])`:

- **Array JSON y no concatenación.** Con `id|email|K_U`, un email que contenga
  `|` podría producir los mismos bytes que otro usuario con otra clave. JSON
  escapa y delimita cada campo.
- **`id` y `email`.** Atan la clave a una fila concreta y a una identidad
  visible. Copiar la clave y el certificado de una fila a otra no verifica.
- **Etiqueta versionada.** Es separación de dominios: si `k_S` firma mañana
  el JWT u otra cosa, esas firmas no valen como certificado. Con `v1`, un
  formato futuro no se confunde con este.

### 3.6 ¿Por qué verificar antes de importar?

El orden *verificar, y después usar* garantiza que una `K_U` no certificada no
llega nunca a una `CryptoKey`. Si se importara antes, un fallo de
programación posterior, como olvidar comprobar el resultado, podría acabar
usándola.

### 3.7 ¿Por qué `K_S` va en el código compilado?

Si el navegador pidiera `K_S` a la API, quien controlara las respuestas
podría darle su propia `K_S` junto con certificados hechos por él. Al ir
dentro del JavaScript, cambiarla exige cambiar el código servido. Ese caso es
«servidor comprometido» y queda fuera del alcance (ver H6).

## 4. Hallazgos

Ordenados por relevancia para la seguridad. Ninguno es explotable para hacer
aceptar una clave no certificada.

### H1. Maleabilidad de ECDSA (informativo; test añadido)

Si `(r, s)` es una firma válida, `(r, n − s)` también lo es para el mismo
mensaje. Web Crypto no exige la forma «s baja», y se ha comprobado que acepta
las dos.

- **Impacto:** ninguno. La firma alternativa solo vale para el **mismo**
  `M_U`, así que no permite certificar otra clave ni otro usuario.
- **Lo que obliga:** a no usar `σ_U` como identificador único, porque hay dos
  valores válidos. No se usa así en ninguna parte.
- **Acción:** test en `certificados.test.js`, «acepta la firma maleable
  (r, n − s) del mismo M_U, pero no le sirve a otro usuario», que fija este
  comportamiento.

### H2. El cliente no comprobaba el tamaño de `K_U` (defensa en profundidad; corregido)

El servidor solo da de alta claves RSA de 2048 bits o más, y el certificado
cubre la clave entera. Aun así, el cliente aceptaba cualquier RSA que
verificara. Si un día se certificara una clave corta por un error del
servidor, el navegador envolvería claves de grupo con ella.

- **Acción:** `verificarClavePublica` rechaza ahora con `CertificadoError` una
  `K_U` de menos de 2048 bits (`certificados.js:87`), con el mismo mínimo que
  el servidor. Test: «rechaza una clave RSA de menos de 2048 bits aunque esté
  certificada».

### H3. El nonce de ECDSA depende del generador aleatorio (riesgo aceptado)

Si dos firmas usan el mismo `k`, o un `k` predecible, se puede despejar `k_S`
de las dos ecuaciones `s = k⁻¹(e + r·k_S) mod n`. Es el fallo de la PS3.

- **Situación:** Node 24 con OpenSSL 3.5 genera `k` con el generador
  criptográfico del sistema. Se ha comprobado que dos firmas del mismo
  mensaje tienen distinta `r`. Node no expone el modo determinista de
  RFC 6979.
- **Acción:** riesgo aceptado y documentado. La mitigación definitiva es
  Ed25519, que es determinista, cuando el soporte en navegadores lo permita.
  Está en «Trabajo futuro».

### H4. Cambios futuros de email o clave invalidan el certificado (salvaguarda; test añadido)

Hoy `PATCH /users/:id` solo cambia el nombre, que no forma parte de `M_U`.
Si en el futuro se permite cambiar el email o regenerar las claves, habrá que
volver a certificar en la misma transacción. Si no, el usuario quedará sin
certificado válido. El fallo sería seguro (su clave no se usa), pero
inesperado.

- **Acción:** test «renombrar a un usuario no invalida su certificado» en
  `admin-users.test.js`, y esta nota para quien amplíe el `PATCH`.

### H5. `clave-servidor.js` guarda en caché también un fallo de importación (sin cambios)

Si `K_S` no se pudiera importar, la promesa rechazada se queda en caché y no
se reintenta. Es lo correcto: `K_S` es una constante del código compilado y
reintentar daría el mismo error. Sin cambios.

### H6. Límites conocidos (fuera de alcance, documentados en la memoria)

- **Servidor comprometido.** Quien tenga `k_S`, o sirva otro JavaScript,
  puede certificar claves falsas.
- **Confianza en el primer uso.** Se certifica la clave que llega en el alta.
- **Sin revocación ni caducidad.** Si se regenera `k_S`, hay que volver a
  certificar a todos con `certificar-usuarios.mjs --todos` y recompilar el
  cliente.

## 5. Revisión de la memoria

La sección «Certificación de claves públicas (paso 11)» de
`implementacion-y-seguridad.md`:

- Usa la notación de clase (`K_S`/`k_S` como `KA`/`kA`, `Sig`/`Ver`, `h(M)`).
  El glosario la relaciona con los temas 4 a 7.
- Escribe las ecuaciones de firma y verificación de ECDSA.
- Justifica cada elección: firma frente a MAC, P-256, SHA-256, P1363 y el
  mensaje con etiqueta.
- Enumera lo que no protege.

Se completa con este documento, el [código explicado](../codigo-explicado/paso-11-certificacion-claves.md)
y los [diagramas de secuencia](../diagrama-secuencia-certificacion-claves.md).

## 6. Reprodúcelo tú

Desde la raíz del repositorio:

```bash
# Tests: servidor 277 y cliente 51, todos en verde
npm test --workspace=server
npm test --workspace=client

# Certificado real del empleado y prueba de alteración
node scripts/certificado-clave.mjs empleado@empresa.com
node scripts/certificado-clave.mjs empleado@empresa.com --alterar

# k_S: curva, formato de firma y nonce distinto en cada firma
node --input-type=module -e '
import { createPrivateKey, sign } from "node:crypto"; import { readFileSync } from "node:fs";
const k = createPrivateKey(readFileSync("server/keys/firma-privada.pem"));
console.log(k.asymmetricKeyType, k.asymmetricKeyDetails.namedCurve);
const m = Buffer.from("x");
const a = sign("sha256", m, { key: k, dsaEncoding: "ieee-p1363" });
const b = sign("sha256", m, { key: k, dsaEncoding: "ieee-p1363" });
console.log("P1363", a.length, "DER", sign("sha256", m, k).length, "r distinta", !a.subarray(0, 32).equals(b.subarray(0, 32)));'

# k_S fuera de git y con permisos 600
git check-ignore -v server/keys/firma-privada.pem
ls -l server/keys/
```
