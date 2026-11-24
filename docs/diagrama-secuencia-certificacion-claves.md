# Diagrama de secuencia: certificación de claves públicas (paso 11)

> **Estado:** implantado en el paso 11 (`paso-11-certificacion-claves-publicas`).
> El código está en `server/src/infrastructure/security/signing-service.js`
> (firma), `certificate-message.js` (mensaje y certificador),
> `user-admin-service.js` y `user-repository.js` (alta en una transacción),
> `admin-router.js` (ruta `public-keys`) y
> `client/src/security/certificados.js` (verificación en el navegador).
> El código comentado está en
> [codigo-explicado/paso-11-certificacion-claves.md](codigo-explicado/paso-11-certificacion-claves.md).

## Idea

El servidor tiene su propio par de firma `(K_S, k_S)` (ECDSA P-256). Cuando
da de alta a un usuario, firma un mensaje que ata su clave pública `K_U` a su
`id` y a su `email`:

```
M_U = UTF-8( JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]) )
σ_U = Sig_kS(M_U)
```

`σ_U` es el **certificado** de `K_U`. El navegador conoce `K_S` porque va
incluida en su código al compilarlo, no porque se la dé la API. Antes de usar la
clave pública de otro usuario (a partir del paso 13, para envolverle la clave
de grupo), el navegador comprueba `Ver_KS(M_U, σ_U)`. Si alguien ha cambiado
`K_U`, el email o el id en la base de datos, o ha copiado el certificado de otro
usuario, la firma no verifica y la clave no se usa.

Es la «firma de claves públicas» que pide el enunciado: la misma idea que un
certificado X.509 (tema 7), con el servidor como autoridad de certificación,
pero sin el formato ASN.1.

## 0. Puesta en marcha: par de firma del servidor

```mermaid
sequenceDiagram
    autonumber
    actor Op as Operador
    participant Scr as scripts/generar-claves-servidor.mjs
    participant FS as server/keys/
    participant V as Vite (vite.config.js)
    participant API as Servidor (index.js)

    Op->>Scr: npm run claves:servidor
    Note over Scr: (K_S, k_S) ← ECDSA P-256 (node:crypto)
    Scr->>FS: firma-privada.pem = k_S (PKCS#8, permisos 600, fuera de git)
    Scr->>FS: firma-publica.pem = K_S (SPKI)
    API->>FS: lee k_S (SERVER_SIGNING_KEY_FILE o la ruta por defecto)
    alt falta o no es ECDSA P-256
        API-->>Op: «No se puede leer la clave de firma… npm run claves:servidor» y termina
    end
    V->>FS: lee K_S al compilar
    Note over V: define __CLAVE_PUBLICA_SERVIDOR__ = K_S<br/>(va dentro del JavaScript del cliente)
```

## 1. Alta de un usuario con certificado

Continúa el [alta de usuario](diagrama-secuencia-alta-usuario.md): el
navegador del administrador ya ha generado `(K_U, k_U)` y `c_kU`.

```mermaid
sequenceDiagram
    autonumber
    participant C as Cliente del administrador
    participant I as API: infraestructura<br/>(admin-router, user-request)
    participant S as Aplicación<br/>(user-admin-service)
    participant R as Repositorio de usuarios
    participant F as Capa de seguridad<br/>(certificate-message, signing-service)
    participant BD as Base de datos (USER)

    C->>I: POST /api/private/admin/users<br/>{ name, email, loginKey, isAdmin, publicKey: K_U, privateKeyIv, encryptedPrivateKey }
    I->>I: requireAdmin; parseCreateUserRequest (K_U RSA ≥ 2048 bits)
    I->>S: create(datos)
    S->>S: sal ← aleatoria; h_L = KDF(K_L ‖ pimienta, sal)
    S->>R: create(usuario, { certify })
    R->>BD: BEGIN
    R->>BD: INSERT USER (…, publicKey = K_U) → id_U
    R->>F: certify({ id_U, email_U, K_U })
    F->>F: M_U = UTF-8(JSON["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U])
    F->>F: σ_U = Sig_kS(M_U)  (ECDSA P-256, SHA-256, r ‖ s = 64 bytes)
    F-->>R: base64(σ_U)
    R->>BD: UPDATE USER SET publicKeyCertificate = σ_U WHERE id = id_U
    alt la firma falla
        R->>BD: ROLLBACK (no queda ningún usuario sin certificado)
    else todo bien
        R->>BD: COMMIT
    end
    R-->>S: { id, name, email, isAdmin }
    S-->>I: usuario (sin sal, hash, claves ni certificado)
    I-->>C: 201 { id, name, email, isAdmin }
```

## 2. El administrador pide claves certificadas y las verifica

Es lo que hará el paso 13 al crear un grupo. En el paso 11 se ejercita con
los tests y con `scripts/certificado-clave.mjs`.

```mermaid
sequenceDiagram
    autonumber
    participant C as Cliente del administrador<br/>(admin-users.js, certificados.js)
    participant I as API: infraestructura<br/>(auth-middleware, requireAdmin, admin-router)
    participant S as Aplicación<br/>(user-admin-service)
    participant BD as Base de datos (USER)

    C->>I: GET /api/private/admin/public-keys?ids=41,42<br/>Authorization: Bearer JWT
    I->>I: JWT válido (si no, 401); es administrador (si no, 403)
    I->>I: parsePublicKeyIds: 1 a 50 enteros distintos (si no, 400)
    I->>S: publicKeys([41, 42])
    S->>BD: SELECT id, email, publicKey, publicKeyCertificate<br/>WHERE id IN (…) AND publicKey y certificado NOT NULL
    BD-->>S: filas
    S-->>I: [{ id, email, publicKey, certificate }]
    I-->>C: 200 { keys: [...] } (nunca sal, hash ni c_kU)
    loop para cada clave recibida
        C->>C: M_U = UTF-8(JSON["pi-tarjetas/clave-publica/v1", id, email, publicKey])
        C->>C: Ver_KS(M_U, σ_U) con K_S del código compilado
        alt firma válida
            C->>C: K_U = importar(publicKey) como RSA-OAEP, solo «encrypt»
            Note over C: K_U lista para envolver la clave de grupo (paso 13)
        else firma no válida o datos mal formados
            C->>C: CertificadoError: «La clave pública de este usuario<br/>no está certificada por el servidor.»
            Note over C: la clave se descarta; no se envuelve nada
        end
    end
```

## 3. Ataque: clave pública sustituida en la base de datos

```mermaid
sequenceDiagram
    autonumber
    actor M as Atacante con acceso a la BD
    participant BD as Base de datos (USER)
    participant I as API
    participant C as Cliente del administrador

    M->>BD: UPDATE USER SET publicKey = K_M WHERE email = 'empleado@…'
    Note over M,BD: no conoce k_S, así que no puede calcular<br/>Sig_kS(["…", id, email, K_M])
    C->>I: GET /public-keys?ids=id_empleado
    I->>BD: SELECT …
    I-->>C: { id, email, publicKey: K_M, certificate: σ_U (el original) }
    C->>C: Ver_KS(M'_U con K_M, σ_U) = no válida
    C->>C: CertificadoError: no se usa K_M
    Note over C: el atacante no recibe nada cifrado para él
```

Variantes que también fallan (todas tienen test en
`client/src/security/certificados.test.js` y `server/test/admin-users.test.js`):

| Ataque | Por qué falla |
|---|---|
| Copiar `publicKey` y `publicKeyCertificate` de otro usuario | `M_U` incluye `id` y `email`, que no coinciden |
| Cambiar solo el email o el id | Igual: cambia `M_U` |
| Reutilizar una firma de `k_S` hecha para otra cosa (JWT, registro) | La etiqueta `pi-tarjetas/clave-publica/v1` forma parte de `M_U` |
| Alterar un byte del certificado | ECDSA no verifica |
| Certificado firmado con otra clave | Solo vale `K_S`, que viene en el código del cliente |

## Qué no protege

- **Un servidor comprometido**: quien tenga `k_S` o controle el código que se
  sirve al navegador (y por tanto `K_S`) puede certificar claves falsas.
- **Confianza en el primer uso**: el servidor certifica la clave que recibe
  en el alta. Si en ese momento ya estaba comprometido, el certificado no
  ayuda.
