# Diseño: certificación de claves públicas por el servidor

## Context

Desde el paso 7 cada usuario tiene un par RSA-OAEP `(K_U, k_U)` generado en
su navegador. `K_U` se guarda en claro en `USER.publicKey` y hoy solo la usa
su propio dueño, para envolver las claves de sus tarjetas (paso 10). En el
paso 13 el administrador envolverá la clave de grupo con la `K_U` de otros
usuarios. Por eso necesita saber que esa clave es la que se registró en el
alta y no una que alguien ha puesto después en la base de datos.

El servidor no tiene todavía ningún par de claves propio: el JWT usa HMAC
provisional (`paso-2-middleware-jwt`, tareas 3.2 a 3.4 pendientes del
equipo) y TLS usa un certificado autofirmado que no está pensado para firmar
datos de la aplicación.

## Goals / Non-Goals

**Goals**

- Que cualquier cambio de `USER.publicKey`, del email o del id de un usuario
  hecho fuera del servidor se detecte en el navegador antes de usar la clave.
- Un par de firma del servidor reutilizable después para el JWT (ES256) y
  para firmar otras cosas (registro de operaciones).
- Notación inequívoca y un ejemplo reproducible para la memoria.

**Non-Goals**

- Usar la clave verificada: eso es el paso 13.
- Firmar el JWT con `k_S`: sigue en `paso-2-middleware-jwt`.
- Revocación o caducidad de certificados: una clave nueva implica un alta nueva.
- Protegerse de un servidor comprometido (ver Riesgos).

## Decisions

### D1. ECDSA P-256 con SHA-256 para la firma del servidor

Hace falta una **firma digital**, no un cifrado: el objetivo es la
autenticidad e integridad de `K_U` (que nadie salvo el servidor pueda
producir un certificado válido y que cualquiera pueda comprobarlo), no su
confidencialidad, porque una clave pública no es secreta. Un MAC (HMAC) no
sirve: verificarlo exige la misma clave que lo genera, y esa clave tendría
que estar en el navegador.

| Opción | Seguridad | Firma | Soporte | Decisión |
|---|---|---|---|---|
| **ECDSA P-256 + SHA-256** | ~128 bits (NIST SP 800-57) | 64 bytes | Web Crypto en todos los navegadores y `node:crypto` | **Elegida** |
| Ed25519 | ~128 bits, determinista (sin riesgo de nonce repetido) | 64 bytes | Web Crypto solo en navegadores recientes | Descartada por compatibilidad |
| RSA-PSS 3072 + SHA-256 | ~128 bits | 384 bytes | Universal | Descartada: firmas 6 veces mayores y claves mucho más lentas de generar |
| RSA-PSS 2048 | ~112 bits | 256 bytes | Universal | Descartada: por debajo del nivel de 128 bits |

- **Curva P-256** (secp256r1): curva estándar NIST (FIPS 186-5), con
  seguridad de unos 128 bits, la misma que AES-128 y suficiente hasta más
  allá de 2030 según NIST SP 800-57. Es la curva de ES256 (RFC 7518), así que
  el mismo par sirve para la firma asimétrica del JWT pendiente.
- **SHA-256**: resumen de 256 bits con resistencia a colisiones de 128
  bits, a la par de la curva. Usar SHA-512 no aumentaría la seguridad, que
  la limita la curva.
- **El riesgo conocido de ECDSA** es repetir el nonce `k` de una firma, porque
  revela la clave privada (fue el caso de la PS3). Lo evitamos sin hacer nada:
  `node:crypto` (OpenSSL) genera `k` con el generador aleatorio del sistema.
  Es el motivo por el que Ed25519 sería preferible si el soporte no
  importara, y se menciona en la memoria.
- **Por qué no reutilizar el par RSA del certificado TLS**: tiene otro
  propósito (`keyUsage` de servidor TLS), se regenera con `npm run cert` y
  mezclar usos de una misma clave es una mala práctica.

**Formato de firma**: Web Crypto produce y espera `r ‖ s` (IEEE P1363, 64
bytes). `node:crypto` usa DER por defecto. El servidor firmará con
`dsaEncoding: 'ieee-p1363'`, y un test cruzado comprobará que una firma de
Node se verifica con Web Crypto.

**Formato de firma**: Web Crypto produce y espera `r ‖ s` (IEEE P1363, 64
bytes). `node:crypto` usa DER por defecto. El servidor firmará con
`dsaEncoding: 'ieee-p1363'`, y un test cruzado comprobará que una firma de
Node se verifica con Web Crypto.

### D2. Mensaje firmado

```
M_U  = UTF-8( JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]) )
σ_U  = Sig_kS(M_U)          ECDSA P-256, SHA-256, 64 bytes, guardado en base64
Ver_KS(M_U, σ_U) ∈ {válida, no válida}
```

- El array JSON evita ambigüedades de concatenación: un `|` o un salto de
  línea en el email no pueden desplazar campos.
- La etiqueta `pi-tarjetas/clave-publica/v1` separa este uso de `k_S` de
  cualquier otro (JWT, registro de operaciones). Una firma de otro contexto
  nunca vale como certificado.
- `id_U` y `email_U` atan la clave a un usuario concreto: copiar la fila
  `publicKey` y `publicKeyCertificate` de un usuario a otro no verifica.
- `K_U` es el texto base64 de la SPKI tal como está en `USER.publicKey`.

El mensaje se construye en los dos extremos: `mensajeCertificado` en
`client/src/security/certificados.js` y `certificateMessage` en
`server/src/infrastructure/security/certificate-message.js`. El código del
servidor nunca importa módulos del cliente (solo lo hacen la semilla, los
tests y los scripts), así que se duplican las cuatro líneas y un test
comprueba que ambas producen exactamente los mismos bytes para varios
usuarios, incluidos emails con `|`, comillas y caracteres no ASCII.

### D3. Dónde está `k_S` y cómo llega `K_S` al cliente

- `npm run claves:servidor` (`scripts/generar-claves-servidor.mjs`) genera
  con `node:crypto` `server/keys/firma-privada.pem` (PKCS#8, permisos `600`)
  y `server/keys/firma-publica.pem` (SPKI). No sobrescribe sin `--force`.
  `server/keys/` entra en `.gitignore`.
- `loadConfig` añade `signingKeyFile` (`SERVER_SIGNING_KEY_FILE` o la ruta por
  defecto). `index.js` lee el fichero al arrancar. Si no existe, el servidor
  termina con un mensaje que dice qué comando ejecutar. No hay alternativa de
  desarrollo, a diferencia de la pimienta, porque una clave de firma conocida
  anularía la medida.
- `vite.config.js` lee `server/keys/firma-publica.pem` y la expone como
  constante de compilación (`define: { __CLAVE_PUBLICA_SERVIDOR__: … }`).
  Vite ya lee `server/certs/cert.pem` de la misma forma. El módulo
  `certificados.js` recibe `K_S` como parámetro, así que los tests en Node le
  pasan la del par de prueba.

### D4. Esquema y certificación de los usuarios existentes

- Migración `…_add_public_key_certificate.cjs`: `USER.publicKeyCertificate`
  (`text`, `nullable`). Puede ser NULL porque las filas anteriores no lo tienen.
- Alta: `user-admin-service.create` inserta el usuario, firma `M_U` con el
  `id` recién asignado y actualiza la fila, todo en una transacción. Si la
  firma falla no queda ningún usuario sin certificado.
- `scripts/certificar-usuarios.mjs` firma a todos los usuarios con
  `publicKey` y sin certificado (o a todos con `--todos`), para bases ya
  existentes. La semilla certifica a sus dos usuarios.

### D5. Ruta de claves certificadas

`GET /api/private/admin/public-keys?ids=1,2,3`, solo para administradores:

- `ids`: entre 1 y 50 enteros positivos distintos. Si falta el parámetro o
  tiene otra forma, responde `400`.
- Respuesta `200`: `{ "keys": [{ "id", "email", "publicKey", "certificate" }] }`,
  solo de los usuarios que existen y tienen clave y certificado. Si un id no
  aparece, el cliente lo trata como «sin clave certificada». No se distingue
  entre usuario inexistente y usuario sin clave.
- Nunca devuelve `loginKeySalt`, `loginKeyHash`, `encryptedPrivateKey` ni
  `privateKeyIv`.

### D6. Módulo del cliente `client/src/security/certificados.js`

- `mensajeCertificado({ id, email, publicKey })` → `Uint8Array` (D2).
- `importarClaveServidor(pemOSpki)` → `CryptoKey` ECDSA de verificación.
- `verificarClavePublica(K_S, { id, email, publicKey, certificate })` →
  `CryptoKey` RSA-OAEP de cifrado (la `K_U` importada) si `σ_U` es válida.
  Si no, lanza `CertificadoError`. Es la **única** forma prevista de obtener
  la `K_U` de otro usuario a partir de aquí.
- `client/src/api/admin-users.js` añade `getCertifiedPublicKeys(ids)`, que
  pide la ruta de D5 y devuelve los datos sin verificar. La verificación la
  hace quien vaya a usarlos (paso 13).

### D7. Script de ejemplo

`scripts/certificado-clave.mjs <email>` lee de `server/data/app.sqlite` el
usuario y `server/keys/firma-publica.pem`, e imprime `M_U`, `σ_U` y el
resultado de `verificarClavePublica`. Con `--alterar`, cambia un byte de
`K_U` en memoria y muestra que deja de verificar.

## Consideraciones de seguridad

- **Amenaza mitigada:** sustitución de `K_U`, del email o del id en la base
  de datos, y copia de un certificado de un usuario a otro (D2). Se detecta
  en el navegador del administrador antes de envolver nada.
- **Amenaza que no se mitiga:** un servidor comprometido (código o `k_S`)
  puede certificar claves falsas. El cliente confía en `K_S` porque viene con
  el código que sirve el propio servidor. Las alternativas, como la huella de
  la clave comprobada en persona o un certificado del usuario firmado por el
  administrador, se mencionan como trabajo futuro.
- **Gestión de secretos:** `k_S` en `server/keys/` fuera de git, con
  permisos `600`, sin valor por defecto y nunca en logs ni respuestas. Si se
  regenera, todos los certificados dejan de valer y hay que volver a ejecutar
  `certificar-usuarios.mjs`. El script lo avisa.
- **Autorización:** la ruta de D5 cuelga de la sección de administración
  (`requireAdmin`). Para un empleado responde `403` y sin token `401`.
- **Validación de entradas:** `ids` acotado en número y forma (D5). Nada
  de la petición llega a SQL sin pasar por Knex con parámetros.
- **Datos sensibles en logs:** ni `k_S` ni el contenido de la base de datos
  se registran. Los mensajes de error de arranque solo dan la ruta.

## Risks / Trade-offs

- **DER frente a P1363**: si alguien firma sin `dsaEncoding`, el navegador
  rechazará todas las firmas. Lo cubre el test cruzado (D1).
- **Un paso más en la puesta en marcha** (`npm run claves:servidor`): se
  documenta junto a `npm run cert` y el servidor falla con un mensaje claro.
- **Confianza en el primer uso**: el alta la hace el administrador desde su
  navegador. Si el servidor ya estaba comprometido en ese momento, certifica
  lo que recibe. Es aceptable para la práctica y se dice en la memoria.

## Migration Plan

1. `npm run claves:servidor`.
2. `npm run db:migrate --workspace=server`, que añade la columna vacía.
3. `node scripts/certificar-usuarios.mjs`, o volver a sembrar.

Para deshacerlo: el `down` de la migración borra la columna y basta con no
usar la ruta nueva.

## Open Questions

- ~~¿El equipo quiere escribir a mano `firmar` y `verificar` (capa de
  seguridad) o revisar la versión de Claude, como en el paso 10?~~ Resuelta
  el 24-nov-2026: el equipo delega también la revisión en Claude, que queda
  documentada en `docs/revisiones/paso-11-revision-criptografica.md`.
