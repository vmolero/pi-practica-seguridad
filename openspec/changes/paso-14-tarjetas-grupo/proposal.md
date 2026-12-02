# Propuesta: tarjetas de grupo y vista en claro (paso 14)

## Why

El [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md)
quiere que el administrador cree tarjetas que pertenezcan a un grupo y que
cada miembro las vea en su panel, junto a las suyas, con los datos en claro.
El paso 13 dejó en el navegador de cada miembro la clave de grupo `K_G`. Este
paso la usa por primera vez: la clave `K_t` de cada tarjeta grupal se envuelve
con `K_G` (decisión D1 del roadmap), así que los datos se cifran **una sola
vez** y el servidor sigue sin poder leerlos. Los miembros solo leen; crear,
editar y borrar tarjetas grupales solo puede el administrador que creó el
grupo (decisión D2).

Además, hoy el panel solo enseña los 4 últimos dígitos y no hay forma de ver
la tarjeta completa. Este paso añade una **vista en claro** temporal, para las
tarjetas propias y las grupales.

## What Changes

- **Envoltura de `K_t` con `K_G`.** Para una tarjeta grupal, el navegador del
  administrador cifra los valores exactamente como en el paso 10 y guarda
  `K_t` como `w_t,G = AES-256-GCM(K_G, VI, K_t, AAD = "tarjeta:<id>:v<v>")`.
  Los datos asociados ligan la envoltura a su tarjeta y a la versión de la
  clave de grupo. Cada miembro abre `K_t` con su `K_G` y descifra los valores.
- **Tabla nueva `GROUP_CARD`** (tarjeta, grupo, `w_t,G`, su VI y la versión
  `v`). Una tarjeta es personal (`USER_CARD`) o grupal (`GROUP_CARD`), nunca
  las dos cosas. Borrar un grupo borra sus tarjetas.
- **Rutas de escritura para el administrador creador**:
  `POST /api/private/admin/groups/:groupId/cards`,
  `PATCH` y `DELETE /api/private/admin/groups/:groupId/cards/:cardId`. Un grupo
  o una tarjeta ajenos responden igual que uno inexistente (`404`). Una
  versión de clave que no es la actual responde `409`.
- **Lectura para los miembros**: `GET /api/private/cards` añade
  `groupCards`, con las tarjetas de los grupos del usuario, cada una con su
  grupo, su envoltura y su versión. La lista `cards` no cambia.
- **Solo lectura impuesta por el servidor**: `PATCH` o `DELETE
  /api/private/cards/:id` sobre una tarjeta grupal que el usuario puede ver
  responde `403`, también para el administrador creador, que usa sus rutas.
- **Panel «Mis tarjetas»**: muestra las propias y las grupales, estas con una
  etiqueta del grupo y sin «Editar» ni «Eliminar», salvo para el administrador
  creador. El formulario de alta del administrador deja elegir dónde se
  guarda: «Mis tarjetas» o uno de sus grupos.
- **Claves de grupo compartidas en la sesión**: «Mis grupos» y «Mis tarjetas»
  esperan a la misma carga de `K_G` en lugar de abrirlas cada uno.
- **Vista en claro**: botón «Ver datos» en cada tarjeta que se puede abrir.
  Descifra en ese momento y muestra número, caducidad y CVV completos durante
  30 segundos, o hasta pulsar «Ocultar», cerrar sesión o cambiar de pestaña.
  Solo se ve una tarjeta a la vez. Los datos no se guardan en ningún sitio.
- Script `scripts/tarjeta-grupo.mjs` para reproducir el ejemplo con valores
  reales de `docs/criptografia-implementada.md`.

## Capabilities

### New Capabilities

- `tarjetas-grupo`: envoltura de `K_t` con `K_G`, almacenamiento en
  `GROUP_CARD`, alta, edición y borrado por el administrador creador, lectura
  por los miembros y solo lectura impuesta por el servidor.

### Modified Capabilities

- `panel-tarjetas`: se **añaden** dos requisitos, las tarjetas de grupo en el
  panel y la vista en claro, y se **modifican** dos: «Acceso solo a las
  tarjetas propias» (las tarjetas grupales responden `403` por las rutas
  personales) y «Listado de tarjetas enmascaradas» (la respuesta añade
  `groupCards`). El paso 10 ya está archivado, así que se parte de su
  versión de esos requisitos.

## Impact

- **Servidor:**
  - Migración nueva `…_create_group_card_table.cjs`.
  - Repositorio nuevo `group-card-repository.js`; cambios en
    `group-repository.js` (borrar un grupo borra sus tarjetas) y
    `card-repository.js` (saber si una tarjeta es grupal y visible).
  - Servicio nuevo `group-card-service.js`; cambios en `card-service.js`
    (`groupCards` en el listado y `403` en las rutas personales).
  - Validación nueva en `group-card-request.js`; router nuevo
    `admin-group-cards-router.js`; errores nuevos en `errors.js`.
  - Tests.
- **Cliente:**
  - Funciones nuevas en `client/src/security/tarjetas-cifradas.js`
    (`cifrarTarjetaGrupo`, `abrirClaveTarjetaGrupo`, `descifrarTarjetaGrupo`).
  - `api/group-keys.js`: carga única de las `K_G` por sesión.
  - `api/cards.js`: tarjetas grupales, alta, edición y borrado del
    administrador y `revealCard` para la vista en claro.
  - `CardDashboard.jsx`, `MyGroups.jsx` y `style.css`.
  - Tests.
- **Scripts:** `scripts/tarjeta-grupo.mjs`.
- **Documentación:**
  - `README.md`: «Estado actual», «API» (rutas nuevas y `groupCards`) y
    «Planificación».
  - `docs/primera-memoria/implementacion-y-seguridad.md`: sección nueva
    «Tarjetas de grupo (paso 14)», con la justificación de los algoritmos y
    las alternativas descartadas, y apartado sobre la vista en claro.
  - `docs/primera-memoria/manual-de-usuario.md`: tarjetas grupales en «Mis
    tarjetas», alta en un grupo y botón «Ver datos».
  - **Código criptográfico nuevo:** hay que actualizar
    `docs/criptografia-implementada.md` («Dónde está el código», operación
    paso a paso, ejemplo con valores reales y «Qué es provisional»).
  - `docs/glosario-simbolos-diagramas.md`: `w_t,G` y su AAD.
  - Diagrama nuevo `docs/diagrama-secuencia-tarjeta-grupo.md`.
  - Código explicado `docs/codigo-explicado/paso-14-tarjetas-grupo.md`.
  - Revisión criptográfica `docs/revisiones/paso-14-revision-criptografica.md`.
  - `docs/roadmap-tarjetas-grupo.md`: paso 14 hecho.
- **Dependencias:** ninguna nueva (Web Crypto).

**Security:**
- **Conocimiento cero.** El servidor recibe y guarda valores cifrados con
  `K_t` y la envoltura `w_t,G`. No conoce `K_G` ni `K_t`, así que no puede
  abrir ninguna tarjeta grupal. Solo comprueba formas y tamaños.
- **Autorización.** Escribir exige ser administrador y el creador del grupo,
  comprobado en el servidor. Leer exige ser miembro. Un grupo o una tarjeta
  ajenos responden `404`, igual que uno inexistente. Las rutas personales no
  pueden escribir una tarjeta grupal (`403`).
- **Integridad y reutilización.** El AAD de `w_t,G` lleva el id de la tarjeta
  y la versión de `K_G`: el servidor no puede mover una envoltura a otra
  tarjeta ni presentar la de otra versión sin que falle la etiqueta de GCM.
  Los valores conservan el AAD `"<id>:<campo>"` del paso 10.
- **Exposición de datos.** La vista en claro es nueva superficie: los datos
  completos solo existen en la memoria de la página mientras se muestran, se
  ocultan solos, y nunca van a la consola, el almacenamiento, la URL ni el
  portapapeles. Las cadenas de JavaScript no se pueden borrar de la memoria;
  se documenta como limitación.
- **Lo que no protege.** Un miembro que ha visto la tarjeta ya conoce sus
  datos (la rotación del paso 16 no lo deshace). Un servidor malicioso puede
  ocultar una tarjeta o servir una antigua de la misma versión. Ambas cosas se
  documentan; la firma del administrador queda para la fase siguiente.
- **Entrada.** Forma, tamaños y base64 estricto de cada campo, id UUID v4,
  versión entera y sin campos de más, todo validado en el servidor, que
  responde `400` sin guardar nada.
