# Diagrama de secuencia: clave de grupo `K_G` (paso 13)

> **Estado:** implantado en el paso 13 (`paso-13-clave-grupo`).
>
> El código está en:
>
> - `client/src/security/claves-grupo.js` (generar, envolver y abrir `K_G`).
> - `client/src/components/GroupAdminPanel.jsx` (alta), `MyGroups.jsx` y
>   `client/src/api/group-keys.js` (apertura).
> - `server/src/infrastructure/http/group-request.js` (forma) y
>   `server/src/infrastructure/database/group-repository.js` (tamaño y
>   transacción).
>
> El código comentado está en
> [codigo-explicado/paso-13-clave-grupo.md](codigo-explicado/paso-13-clave-grupo.md).
> Los símbolos están en el [glosario](glosario-simbolos-diagramas.md).

## Idea

```
K_G      ← 32 bytes aleatorios (AES-256)
L_v      = "pi-tarjetas/clave-grupo/v1:v" ‖ v        etiqueta OAEP, v = keyVersion = 1
w_G,U    = RSA-OAEP-SHA256(K_U, K_G, label = L_v)    para cada miembro U, el administrador incluido
K_G      = RSA-OAEP-SHA256⁻¹(k_U, w_G,U, label = L_v)  en el navegador de U
```

El servidor guarda `w_G,U` en `GROUP_MEMBER.wrappedGroupKey` y nunca ve
`K_G`.

## 1. Crear un grupo con su clave

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A
    participant C as Navegador de A<br/>(GroupAdminPanel, claves-grupo.js, certificados.js)
    participant I as API: infraestructura<br/>(requireAdmin, admin-router, group-request)
    participant S as Aplicación<br/>(group-service)
    participant R as Repositorio de grupos
    participant BD as Base de datos

    A->>C: nombre + casillas (U1, U2)
    C->>I: GET /admin/public-keys?ids=A,U1,U2
    I-->>C: [{ id, email, publicKey: K_U, certificate: σ_U }]
    loop para A, U1 y U2
        C->>C: Ver_KS(M_U, σ_U)? y K_U ≥ 2048 bits<br/>(si falla o falta: «La clave de … no está certificada», FIN)
    end
    C->>C: K_G ← getRandomValues(32)
    loop para A, U1 y U2
        C->>C: w_G,U = RSA-OAEP(K_U, K_G, label = L_1)
    end
    C->>C: K_G.fill(0)
    C->>I: POST /admin/groups<br/>{ name, members: [{ id: A, wrappedKey }, { id: U1, … }, { id: U2, … }] }
    I->>I: JWT (401), administrador (403)
    I->>I: parseCreateGroupRequest: campos, 2 a 50 miembros,<br/>ids distintos, base64 estricto de 256 a 512 bytes (400)
    I->>S: create(A, { name, members })
    S->>S: A está en members y hay otro miembro (si no, 400)
    S->>R: createWithMembers
    R->>BD: BEGIN
    R->>BD: SELECT id, publicKey FROM USER WHERE id IN (…)<br/>AND publicKey y publicKeyCertificate NOT NULL
    alt falta alguno
        R->>BD: ROLLBACK
        I-->>C: 400 «Algún miembro no existe o no tiene clave certificada»
    else |w_G,U| ≠ módulo de K_U de algún miembro
        R->>BD: ROLLBACK
        I-->>C: 400 «Alguna clave de grupo envuelta no es válida»
    else todo correcto
        R->>BD: INSERT USER_GROUP (keyVersion = 1)
        R->>BD: INSERT GROUP_MEMBER (G, U, wrappedGroupKey = w_G,U, keyVersion = 1) × 3
        R->>BD: COMMIT
        I-->>C: 201 { id, name, keyVersion, createdAt, members } (sin envolturas)
    end
```

El servidor comprueba la forma y el tamaño, pero no puede saber si cada
`w_G,U` contiene de verdad la misma `K_G`: no tiene ninguna `k_U`.

## 2. Clave sustituida en la base de datos

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A
    participant C as Navegador de A
    participant I as API
    participant BD as Base de datos

    Note over BD: alguien cambia USER.publicKey de U1 por K_X (su propia clave)
    A->>C: crear grupo con U1
    C->>I: GET /admin/public-keys?ids=A,U1
    I-->>C: U1: { publicKey: K_X, certificate: σ_U1 }
    C->>C: Ver_KS(M(U1, K_X), σ_U1) = falso
    C-->>A: «La clave de U1 no está certificada por el servidor»
    Note over C,I: no se genera K_G ni se envía el alta
```

## 3. Abrir las claves de grupo tras el login

```mermaid
sequenceDiagram
    autonumber
    actor U as Miembro U
    participant C as Navegador de U<br/>(MyGroups, group-keys.js, claves-grupo.js, session.js)
    participant I as API (groups-router)
    participant BD as Base de datos

    U->>C: inicia sesión (paso 9: k_U abierta en memoria)
    C->>I: GET /api/private/groups
    I->>BD: grupos de U + su fila de GROUP_MEMBER
    I-->>C: [{ id: G, name, keyVersion: v, wrappedKey: w_G,U, createdBy, members }]
    loop cada grupo
        C->>C: raw = RSA-OAEP⁻¹(k_U, w_G,U, label = L_v)
        alt se abre y mide 32 bytes
            C->>C: K_G = importKey(raw, AES-GCM, no exportable,<br/>usos wrapKey/unwrapKey); raw.fill(0)
            C->>C: session.setGroupKey(G, K_G), solo si la sesión<br/>sigue siendo la misma (si no, se descarta)
            C-->>U: «Clave del grupo abierta»
        else envoltura alterada, de otra versión o de otro usuario
            C-->>U: «No se ha podido abrir la clave de este grupo»
            Note over C: no se guarda nada; los demás grupos siguen
        end
    end
    U->>C: cerrar sesión
    C->>C: clearSession(): borra token, k_U y todas las K_G
```

## Qué protege y qué no

| Situación | Resultado |
|---|---|
| Lectura de `app.sqlite` | Solo envolturas RSA-OAEP; `K_G` no se puede recuperar sin una `k_U` |
| `K_U` de un miembro cambiada en la base de datos | El administrador no envuelve: `σ_U` no verifica |
| Envoltura de grupo presentada como clave de tarjeta, o al revés | No se abre: la etiqueta OAEP no coincide |
| Envoltura de otra versión | No se abre: la etiqueta incluye `v` |
| Envoltura de otro usuario o alterada | No se abre (OAEP falla) |
| Envoltura de otro grupo del mismo usuario | **Se abre**: la etiqueta no incluye el id del grupo (ver D3 del diseño) |
| Administrador malicioso envía basura a un miembro | El servidor no lo detecta; el miembro ve que no se abre |
