# Diagrama de secuencia: tarjetas de grupo y vista en claro (paso 14)

> **Estado:** implantado en el paso 14 (`paso-14-tarjetas-grupo`).
>
> El código está en:
>
> - `client/src/security/tarjetas-cifradas.js` (`cifrarTarjetaGrupo`,
>   `abrirClaveTarjetaGrupo`, `descifrarTarjetaGrupo`, `aadEnvolturaGrupo`).
> - `client/src/api/cards.js` (alta, edición, borrado, listado y
>   `revealCard`), `client/src/api/group-keys.js` (carga compartida de `K_G`)
>   y `client/src/components/CardDashboard.jsx` (panel y vista en claro).
> - `server/src/infrastructure/http/group-card-request.js` (forma),
>   `admin-group-cards-router.js` (rutas), `server/src/application/group-card-service.js`
>   y `card-service.js` (reglas) y
>   `server/src/infrastructure/database/group-card-repository.js` (creador,
>   versión y transacción).
>
> El código comentado está en
> [codigo-explicado/paso-14-tarjetas-grupo.md](codigo-explicado/paso-14-tarjetas-grupo.md).
> Los símbolos están en el [glosario](glosario-simbolos-diagramas.md).

## Idea

```
K_t      ← 32 bytes aleatorios (AES-256), uno por tarjeta
c_x      = AES-256-GCM(K_t, VI_x, m_x, AAD = "<id>:<campo>")      igual que en el paso 10
VI_w     ← 12 bytes aleatorios
AAD_w    = "tarjeta:" ‖ id ‖ ":v" ‖ v                              v = keyVersion del grupo
w_t,G    = AES-256-GCM(K_G, VI_w, K_t, AAD_w)                     48 bytes = 32 + 16 de etiqueta
K_t      = AES-256-GCM⁻¹(K_G, VI_w, w_t,G, AAD_w)                 en el navegador de cada miembro
```

Una tarjeta personal envuelve `K_t` con la clave pública de su propietario
(`w_U`, RSA-OAEP, en `USER_CARD`). Una de grupo la envuelve una sola vez con
`K_G` (`w_t,G`, en `GROUP_CARD`). Los valores cifrados están en `CARD` en los
dos casos. El servidor no tiene `K_G` (paso 13), así que no puede abrir
`w_t,G` ni los valores.

## 1. El administrador crea una tarjeta en su grupo

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A (creador de G)
    participant C as Navegador de A<br/>(CardDashboard, cards.js, tarjetas-cifradas.js)
    participant I as API: infraestructura<br/>(requireAdmin, admin-group-cards-router,<br/>group-card-request)
    participant S as Aplicación<br/>(group-card-service)
    participant R as Repositorio de tarjetas de grupo
    participant BD as Base de datos

    Note over C: K_G de G ya abierta en la sesión<br/>(cargarClavesDeGrupos, paso 13)
    A->>C: «Guardar en: Grupo G» + número, caducidad, CVV
    C->>C: validateCardForm (Luhn, caducidad, CVV)
    C->>C: id ← randomUUID()<br/>K_t ← getRandomValues(32)
    C->>C: c_number, c_expiry, c_cvv = AES-GCM(K_t, VI_x, m_x, "<id>:<campo>")
    C->>C: VI_w ← getRandomValues(12)<br/>w_t,G = wrapKey(K_t, K_G, VI_w, "tarjeta:<id>:v1")
    C->>C: bytes de K_t.fill(0) (finally)
    C->>I: POST /admin/groups/G/cards<br/>{ id, number, expiry, cvv, wrappedKey, wrappedKeyIv, keyVersion: 1 }
    I->>I: JWT (401), administrador (403)
    I->>I: :groupId entero positivo (si no, 404 «Grupo no encontrado»)
    I->>I: parseCreateGroupCardRequest: sin campos de más, UUID v4,<br/>valores 12 + 35/23/20 bytes, w_t,G 48, VI_w 12,<br/>keyVersion entero ≥ 1 (si no, 400)
    I->>S: create(A, G, datos)
    S->>R: findGroupCreatedBy(G, A)
    alt G no existe o no es de A
        I-->>C: 404 «Grupo no encontrado»
    else G es de A
        S->>R: createForCreator(G, A, datos)
        R->>BD: BEGIN
        R->>BD: SELECT keyVersion FROM USER_GROUP<br/>WHERE id = G AND createdBy = A
        alt keyVersion ≠ 1
            R->>BD: ROLLBACK
            I-->>C: 409 «La clave del grupo ha cambiado»
        else id repetido
            R->>BD: INSERT CARD → PRIMARY KEY
            R->>BD: ROLLBACK
            I-->>C: 409 «La tarjeta ya existe»
        else todo correcto
            R->>BD: INSERT CARD (c_x, VI_x)
            R->>BD: INSERT GROUP_CARD (cardId, G, w_t,G, VI_w, 1)
            R->>BD: COMMIT
            I-->>C: 201 { id, …, group: { id, name }, canManage: true, createdAt }
        end
    end
    C->>C: descifra el resumen (•••• 5556) y lo añade a la lista
```

La versión se comprueba dentro de la transacción. En el paso 16, cuando la
rotación suba la versión, un navegador con la `K_G` antigua no podrá guardar
una tarjeta que los demás miembros ya no sabrían abrir.

## 2. Un miembro lee las tarjetas de su grupo

```mermaid
sequenceDiagram
    autonumber
    actor U as Miembro U (empleado)
    participant C as Navegador de U<br/>(CardDashboard, MyGroups, cards.js, group-keys.js)
    participant I as API<br/>(cards-router, groups-router)
    participant S as Aplicación<br/>(card-service, group-service)
    participant BD as Base de datos

    par «Mis tarjetas» y «Mis grupos» esperan a la misma carga
        C->>I: GET /api/private/groups (una vez por sesión)
        I-->>C: [{ id: G, keyVersion, wrappedKey: w_G,U, … }]
        C->>C: K_G = RSA-OAEP⁻¹(k_U, w_G,U, L_v)<br/>CryptoKey no exportable (wrapKey, unwrapKey)
    and
        C->>I: GET /api/private/cards
        I->>S: list({ id: U, isAdmin })
        S->>BD: tarjetas propias (USER_CARD)
        S->>BD: tarjetas de sus grupos (GROUP_CARD ⋈ GROUP_MEMBER WHERE userId = U)
        I-->>C: { cards, groupCards: [{ id, c_x, w_t,G, VI_w, keyVersion,<br/>group, canManage: false, createdAt }] }
    end
    loop para cada tarjeta de grupo
        alt no hay K_G de su grupo
            C->>C: «Tarjeta dañada»
        else
            C->>C: K_t = unwrapKey(w_t,G, K_G, VI_w, "tarjeta:<id>:v<v>")<br/>CryptoKey no exportable (encrypt, decrypt)
            C->>C: m_x = AES-GCM⁻¹(K_t, VI_x, c_x, "<id>:<campo>")
            alt alguna etiqueta GCM falla
                C->>C: «Tarjeta dañada»
            else
                C->>C: resumen: •••• 4444, caducidad, etiqueta «Grupo: <nombre>»<br/>(sin «Editar» ni «Eliminar»: canManage = false)
            end
        end
    end
```

Si falla la carga de grupos, las tarjetas propias se ven igual: las de grupo
quedan como dañadas.

## 3. Un miembro intenta escribir una tarjeta de grupo

```mermaid
sequenceDiagram
    autonumber
    actor U as Miembro U (empleado)
    participant I as API
    participant S as Aplicación (card-service)
    participant RG as Repositorio de tarjetas de grupo

    U->>I: PATCH /api/private/cards/<id de la tarjeta de G>
    I->>S: update(U, id, cambios)
    S->>S: findForUser(id, U) → no hay fila en USER_CARD
    S->>RG: isVisibleTo(id, U)
    alt U es miembro de G (también si es el creador)
        I-->>U: 403 «Acceso denegado» (nada cambia)
    else U no es miembro
        I-->>U: 404 «Tarjeta no encontrada» (igual que si no existiera)
    end
    U->>I: POST /api/private/admin/groups/G/cards
    I-->>U: 403 «Acceso denegado» (requireAdmin)
```

Un administrador que no creó `G`, aunque sea miembro, recibe `404 «Grupo no
encontrado»` en las rutas de administración de `G`.

## 4. Vista en claro

```mermaid
sequenceDiagram
    autonumber
    actor U as Usuario
    participant P as CardDashboard (estado de React)
    participant C as cards.js (revealCard)

    U->>P: «Ver datos» en la tarjeta X
    P->>P: hide(): borra los datos de otra tarjeta<br/>y descarta descifrados pendientes
    P->>C: revealCard(X)
    alt X es personal
        C->>C: K_t = RSA-OAEP⁻¹(k_U, w_U)
    else X es de grupo
        C->>C: K_t = unwrapKey(w_t,G, K_G, VI_w, AAD_w)
    end
    C->>C: descifra number, expiry, cvv
    C-->>P: { number, expiry, cvv } (no se guarda en cards.js)
    P->>P: revealed = { X, datos, expiresAt = ahora + 30 s }
    P-->>U: 4111 1111 1111 1111 · 12/2030 · CVV · «Se ocultará en 30 s» · «Ocultar»
    alt pasan 30 s
        P->>P: revealed = null
    else «Ocultar», «Editar», «Eliminar» u otra «Ver datos»
        P->>P: revealed = null
    else la pestaña deja de estar visible (visibilitychange)
        P->>P: revealed = null
    else cierre de sesión (el panel se desmonta)
        P->>P: revealed = null
    end
    P-->>U: •••• 1111 · Caduca 12/2030
```

Los datos en claro solo están en el estado de React mientras se ven. No se
escriben en la consola, el almacenamiento, la URL ni el portapapeles (no hay
botón de copiar). Las cadenas de JavaScript no se pueden sobrescribir: que
desaparezcan de la memoria depende del recolector de basura.

## 5. Borrar un grupo con tarjetas

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador A (creador de G)
    participant I as API (admin-groups-router)
    participant R as Repositorio de grupos
    participant BD as Base de datos

    A->>I: DELETE /api/private/admin/groups/G
    I->>R: removeCreatedBy(G, A)
    R->>BD: BEGIN
    R->>BD: DELETE FROM CARD WHERE id IN (GROUP_CARD de G,<br/>si USER_GROUP.createdBy = A)<br/>(la cascada borra sus filas de GROUP_CARD)
    R->>BD: DELETE FROM USER_GROUP WHERE id = G AND createdBy = A<br/>(la cascada borra GROUP_MEMBER)
    R->>BD: COMMIT
    I-->>A: 204 (o 404 si G no es de A)
```
