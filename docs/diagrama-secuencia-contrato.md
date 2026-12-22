# Diagrama de secuencia: contrato de corresponsabilidad del grupo (paso 15)

> **Estado:** implantado en el paso 15 (`paso-15-contrato`).
>
> El código está en:
>
> - `client/src/contrato/plantilla.js` (`PLANTILLA_CONTRATO`,
>   `rellenarContrato`, `textoSeguro`).
> - `client/src/security/contrato.js` (`cifrarContrato`, `abrirContrato`,
>   `aadContrato`, `aadEnvolturaContrato`, `huellaHex`) y
>   `client/src/security/claves-grupo.js` (`generarClaveGrupoYClave`).
> - `client/src/api/groups.js` (`createContract`, `getContract`,
>   `descargarContrato`), `client/src/components/GroupAdminPanel.jsx` (alta y
>   «Generar contrato») y `client/src/components/MyGroups.jsx` («Descargar
>   contrato» y huella).
> - `server/src/infrastructure/http/group-contract-request.js` (forma),
>   `admin-group-contract-router.js` y `groups-router.js` (rutas),
>   `server/src/application/group-contract-service.js` (reglas) y
>   `server/src/infrastructure/database/group-contract-repository.js`
>   (creador, versión, unicidad y lectura por miembro).
>
> El código comentado está en
> [codigo-explicado/paso-15-contrato.md](codigo-explicado/paso-15-contrato.md).
> Los símbolos están en el [glosario](glosario-simbolos-diagramas.md).

## Idea

```
contrato = rellenarContrato(plantilla, grupo, miembros, administrador, fecha)   Markdown, ≤ 32 KiB
K_C      ← 32 bytes aleatorios (AES-256), uno por contrato
VI_C     ← 12 bytes aleatorios
c_C      = AES-256-GCM(K_C, VI_C, contrato, AAD = "contrato:" ‖ G)              n + 16 bytes
VI_w     ← 12 bytes aleatorios
w_C,G    = AES-256-GCM(K_G, VI_w, K_C, AAD = "contrato:" ‖ G ‖ ":v" ‖ v)        48 bytes
h_C      = SHA-256(contrato)                                                     32 bytes
```

El servidor guarda `c_C`, `w_C,G`, los dos VI, `v` y `h_C` en
`GROUP_CONTRACT`, una fila por grupo. No tiene `K_G` (paso 13), así que no
puede abrir `w_C,G` ni leer el contrato. Cada miembro abre `K_G` con su `k_U`
al iniciar sesión, y con ella `K_C` y el contrato.

El prefijo `contrato:` separa este uso de `K_G` del de las tarjetas
(`tarjeta:<id>:v<v>`, paso 14).

## 1. El administrador crea un grupo y su contrato

El AAD necesita `G`, y `G` lo asigna el servidor. Por eso el alta va en dos
peticiones (decisión D2).

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A
    participant C as Navegador de A<br/>(GroupAdminPanel, groups.js,<br/>plantilla.js, contrato.js)
    participant I as API: infraestructura<br/>(requireAdmin, routers,<br/>group-contract-request)
    participant S as Aplicación<br/>(group-service, group-contract-service)
    participant R as Repositorios
    participant BD as Base de datos

    A->>C: nombre + casillas de miembros, «Crear grupo»
    C->>C: verifica σ_U de cada miembro con K_S (paso 13)
    C->>C: generarClaveGrupoYClave: K_G ← 32 bytes,<br/>w_G,U = RSA-OAEP(K_U, K_G, L_1) por miembro,<br/>K_G importada no exportable, bytes.fill(0)
    C->>I: POST /admin/groups { name, members: [{ id, wrappedKey }] }
    I->>S: create(...)
    S->>R: createWithMembers
    R->>BD: INSERT USER_GROUP, GROUP_MEMBER
    I-->>C: 201 { id: G, keyVersion: 1, hasContract: false, members }
    C->>C: setGroupKey(G, K_G) (sesión, no exportable)<br/>setGroupKeysLoad(null)

    Note over C: Segunda petición: el contrato
    C->>C: contrato = rellenarContrato(...)<br/>(valores neutralizados y escapados)
    C->>C: comprueba G, v y tamaño ANTES de generar K_C
    C->>C: K_C ← 32 bytes, VI_C ← 12 bytes<br/>c_C = AES-GCM(K_C, VI_C, contrato, "contrato:G")
    C->>C: VI_w ← 12 bytes<br/>w_C,G = wrapKey(K_C, K_G, VI_w, "contrato:G:v1")
    C->>C: h_C = SHA-256(contrato)<br/>bytes de K_C.fill(0) (finally)
    C->>I: POST /admin/groups/G/contract<br/>{ contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv, keyVersion: 1, hash }
    I->>I: JWT (401), administrador (403)
    I->>I: :groupId entero positivo (si no, 404)
    I->>I: parseCreateContractRequest: sin campos de más, base64 estricto,<br/>VI 12, c_C 17..32 784, w_C,G 48, VI_w 12, h_C 32,<br/>keyVersion entero ≥ 1 (si no, 400)
    I->>S: create(A, G, datos)
    S->>R: createForCreator(G, A, datos)
    R->>BD: BEGIN
    R->>BD: SELECT keyVersion FROM USER_GROUP WHERE id = G AND createdBy = A
    alt G no existe o no es de A
        R->>BD: ROLLBACK
        I-->>C: 404 «Grupo no encontrado»
    else keyVersion ≠ v
        R->>BD: ROLLBACK
        I-->>C: 409 «La clave del grupo ha cambiado»
    else ya hay contrato (o PRIMARY KEY en un alta simultánea)
        R->>BD: ROLLBACK
        I-->>C: 409 «El grupo ya tiene contrato»
    else todo correcto
        R->>BD: INSERT GROUP_CONTRACT
        R->>BD: COMMIT
        I-->>C: 201 { groupId, hash, keyVersion, createdAt }
        C->>A: el grupo aparece «Con contrato»
    end
    Note over C: Si el contrato falla, el grupo ya existe:<br/>la alerta lo explica y el grupo<br/>muestra «Generar contrato».
```

## 2. «Generar contrato» para un grupo existente

Sirve para los grupos anteriores al paso 15 y para un alta cuyo contrato
falló.

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A (creador de G)
    participant C as Navegador de A
    participant I as API
    participant BD as Base de datos

    A->>C: «Generar contrato» en G (hasContract = false)
    alt K_G de G no está en la sesión
        C->>I: GET /api/private/groups (cargarClavesDeGrupos)
        I-->>C: grupos con w_G,A
        C->>C: K_G = RSA-OAEP⁻¹(k_A, w_G,A, L_v)
    end
    alt sigue sin K_G
        C->>A: «No tienes la clave de este grupo en la sesión.<br/>Vuelve a iniciar sesión.»
    else
        C->>C: rellenarContrato, cifrarContrato (como en la sección 1)
        C->>I: POST /admin/groups/G/contract
        I->>BD: misma transacción que en la sección 1
        I-->>C: 201
        C->>A: el botón desaparece: «Con contrato»
    end
```

## 3. Un miembro descarga el contrato

```mermaid
sequenceDiagram
    autonumber
    actor M as Miembro M
    participant C as Navegador de M<br/>(MyGroups, groups.js, contrato.js)
    participant I as API: groups-router
    participant S as group-contract-service
    participant BD as Base de datos

    Note over C: Tras el login: K_G de cada grupo abierta<br/>con k_M (cargarClavesDeGrupos, paso 13)
    M->>C: «Descargar contrato» en G (hasContract = true)
    C->>I: GET /api/private/groups/G/contract
    I->>I: JWT (401); :groupId entero positivo (si no, 404)
    I->>S: findForMember(M, G)
    S->>BD: SELECT GROUP_CONTRACT JOIN GROUP_MEMBER<br/>WHERE groupId = G AND userId = M
    alt M no es miembro, G no existe o no tiene contrato
        I-->>C: 404 «Contrato no encontrado»
    else
        I-->>C: 200 { groupId, contract: { iv, ciphertext },<br/>wrappedKey, wrappedKeyIv, keyVersion, hash, createdAt }
        C->>C: K_G = getGroupKey(G) (si no hay, ContratoError)
        C->>C: K_C = unwrapKey(w_C,G, K_G, VI_w, "contrato:G:v<v>")<br/>no exportable, solo decrypt
        C->>C: contrato = AES-GCM⁻¹(K_C, VI_C, c_C, "contrato:G")
        C->>C: SHA-256(contrato) = h_C ?
        alt cualquier fallo (etiqueta GCM, AAD, h_C, base64, tamaños)
            C->>M: «No se ha podido abrir el contrato.»<br/>(sin Blob ni enlace)
        else
            C->>C: Blob text/markdown;charset=utf-8<br/>enlace temporal contrato-grupo-G.md, click()
            C->>C: URL.revokeObjectURL (finally)
            C->>M: descarga + «Huella del contrato (SHA-256): b4d3 fe92 …»
        end
    end
    Note over C: El texto nunca se renderiza en la página<br/>ni va a la consola, al almacenamiento,<br/>a la URL ni al portapapeles.
```

Dos miembros comparan la huella (por ejemplo, en voz alta) para comprobar
que tienen el mismo texto. Mientras no haya firmas (fase siguiente), es la
única forma de detectar que el servidor entrega contratos distintos.

## 4. Accesos denegados

```mermaid
sequenceDiagram
    autonumber
    actor E as Empleado E (miembro de G)
    actor X as Usuario X (no miembro)
    actor A as Administrador A (creador de G)
    participant I as API
    participant BD as Base de datos

    E->>I: POST /admin/groups/G/contract
    I->>I: requireAdmin
    I-->>E: 403 (no se lee ni se escribe nada)

    X->>I: GET /groups/G/contract
    I->>BD: JOIN GROUP_MEMBER sin fila para X
    I-->>X: 404 «Contrato no encontrado»
    Note over X,I: La misma respuesta que para un grupo<br/>inexistente, sin contrato o con id no válido

    A->>I: POST /admin/groups/G/contract (G ya tiene contrato)
    I->>BD: BEGIN, SELECT GROUP_CONTRACT → existe, ROLLBACK
    I-->>A: 409 «El grupo ya tiene contrato» (el guardado no cambia)
```

## 5. Borrar un grupo

`GROUP_CONTRACT.groupId` es clave foránea a `USER_GROUP.id` con
`ON DELETE CASCADE`: borrar el grupo (paso 12) borra su contrato en la misma
sentencia, como sus miembros y sus tarjetas.
