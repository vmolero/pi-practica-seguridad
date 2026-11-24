# Diagrama de secuencia: grupos de usuarios (paso 12)

> **Estado:** implantado en el paso 12 (archivado en `openspec/changes/archive/2026-11-24-paso-12-grupos`; spec vigente `openspec/specs/grupos-usuarios/`). Sin criptografía:
> prepara la estructura para la clave de grupo `K_G` del paso 13.
>
> El código está en:
>
> - `server/src/infrastructure/database/group-repository.js` (datos y transacción).
> - `server/src/application/group-service.js` (reglas).
> - `server/src/infrastructure/http/admin-groups-router.js` y
>   `groups-router.js` (rutas).
> - `server/src/infrastructure/http/group-request.js` (validación).
> - `client/src/components/GroupAdminPanel.jsx` y `MyGroups.jsx` (interfaz).
>
> El código comentado está en
> [codigo-explicado/paso-12-grupos.md](codigo-explicado/paso-12-grupos.md).

## Idea

Un administrador A crea un grupo `G` eligiendo a los miembros. A es siempre
miembro. Cada miembro ve sus grupos. Solo A gestiona `G`: para cualquier
otro, `G` no existe (`404`). Un usuario que pertenece a un grupo no se puede
borrar (`409`).

```
USER_GROUP   (id, name, createdBy → USER, keyVersion = 1, createdAt)
GROUP_MEMBER (groupId → USER_GROUP CASCADE, userId → USER RESTRICT)
```

## 1. Crear un grupo

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A
    participant C as Cliente<br/>(GroupAdminPanel, api/groups.js)
    participant I as API: infraestructura<br/>(auth, requireAdmin, admin-groups-router, group-request)
    participant S as Aplicación<br/>(group-service)
    participant R as Repositorio de grupos
    participant BD as Base de datos

    A->>C: nombre + casillas de miembros (U1, U2)
    C->>I: POST /api/private/admin/groups<br/>{ name, memberIds: [U1, U2] }
    I->>I: JWT válido (si no, 401); A es administrador (si no, 403)
    I->>I: parseCreateGroupRequest: solo name y memberIds,<br/>name de 1 a 100, 1 a 49 ids distintos (si no, 400)
    I->>S: create(A, { name, memberIds })
    S->>S: miembros = {A} ∪ memberIds (A no se duplica)
    S->>R: createWithMembers(A, name, miembros)
    R->>BD: BEGIN
    R->>BD: SELECT count(*) FROM USER WHERE id IN (miembros)<br/>AND publicKey y publicKeyCertificate NOT NULL
    alt falta alguno o no tiene clave certificada
        R->>BD: ROLLBACK
        R-->>S: InvalidGroupMembersError
        S-->>I: error
        I-->>C: 400 «Algún miembro no existe o no tiene clave certificada»
    else todos válidos
        R->>BD: INSERT USER_GROUP (name, createdBy = A, keyVersion = 1) → G
        R->>BD: INSERT GROUP_MEMBER (G, A), (G, U1), (G, U2)
        R->>BD: COMMIT
        R-->>S: grupo con miembros
        S-->>I: toAdminGroup (id, name, keyVersion, createdAt, members[id, name, email])
        I-->>C: 201 { id: G, name, keyVersion: 1, members: [A, U1, U2] }
        C-->>A: el grupo aparece en «Grupos»
    end
```

En el paso 13, entre los pasos 4 y 5, el navegador de A generará `K_G`,
verificará `σ_U` de cada miembro y enviará `w_G,U = RSA-OAEP(K_U, K_G)` para
cada uno. El servidor las guardará en `GROUP_MEMBER`, en la misma
transacción.

## 2. Un miembro consulta «Mis grupos»

```mermaid
sequenceDiagram
    autonumber
    actor U as Empleado U1
    participant C as Cliente (MyGroups)
    participant I as API: infraestructura<br/>(auth, groups-router)
    participant S as Aplicación (group-service)
    participant BD as Base de datos

    U->>C: inicia sesión
    C->>I: GET /api/private/groups<br/>Authorization: Bearer JWT
    I->>I: JWT válido (si no, 401); usuario = token.sub (nunca de la petición)
    I->>S: listForMember(U1)
    S->>BD: grupos con GROUP_MEMBER.userId = U1<br/>+ creador + miembros (id, name, email)
    BD-->>S: filas
    S-->>I: toMemberGroup: { id, name, createdBy: { id, name }, members }
    Note over S,I: sin isAdmin, claves ni certificados
    I-->>C: 200 { groups: [...] }
    C-->>U: panel «Mis grupos»
```

## 3. Borrar un grupo

```mermaid
sequenceDiagram
    autonumber
    actor B as Administrador
    participant I as API: infraestructura<br/>(requireAdmin, admin-groups-router)
    participant S as Aplicación (group-service)
    participant BD as Base de datos

    B->>I: DELETE /api/private/admin/groups/:id
    I->>I: administrador (si no, 403); parseGroupId (si no es entero positivo, 404)
    I->>S: remove(B, id)
    S->>BD: DELETE FROM USER_GROUP WHERE id = :id AND createdBy = B
    alt 0 filas: no existe o es de otro administrador
        S-->>I: GroupNotFoundError
        I-->>B: 404 «Grupo no encontrado» (no revela si existe)
    else 1 fila
        Note over BD: CASCADE borra sus filas de GROUP_MEMBER
        I-->>B: 204
    end
```

## 4. Borrar un usuario que pertenece a un grupo

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador
    participant I as API (admin-router)
    participant S as Aplicación (user-admin-service)
    participant R as Repositorio de usuarios<br/>(con isGroupMember del de grupos)
    participant BD as Base de datos

    A->>I: DELETE /api/private/admin/users/:id (U1)
    I->>S: remove(U1, { actingUserId: A })
    S->>S: U1 ≠ A (si no, 400)
    S->>R: remove(U1)
    R->>BD: BEGIN
    R->>BD: SELECT 1 FROM GROUP_MEMBER WHERE userId = U1
    alt pertenece a algún grupo
        R->>BD: ROLLBACK
        R-->>S: MemberOfGroupError
        S-->>I: UserInGroupError
        I-->>A: 409 «El usuario pertenece a algún grupo»
    else no pertenece
        R->>BD: DELETE sus tarjetas; DELETE USER; COMMIT
        I-->>A: 204
    end
    Note over BD: aunque el servicio fallara, GROUP_MEMBER.userId<br/>tiene RESTRICT: la base de datos no dejaría borrarlo
```

## Qué protege y qué no

| Intento | Resultado |
|---|---|
| Empleado llama a las rutas `/admin/groups` | `403` |
| Administrador borra el grupo de otro administrador | `404`, igual que un id inexistente |
| Administrador lista grupos | Solo ve los que ha creado |
| Usuario pide sus grupos | Solo los suyos; el usuario sale del token |
| Alta con miembros inexistentes o sin clave certificada | `400` y nada guardado (transacción) |
| Alta con campos extra (`createdBy`, `keyVersion`) | `400` |
| Borrar a un miembro | `409`, con `RESTRICT` como respaldo |

No protege, a propósito: el nombre del grupo y quién pertenece a cada grupo
están en claro en la base de datos. El servidor necesita la pertenencia para
autorizar. Ver «Por qué este paso no usa criptografía» en el diseño (D8).
