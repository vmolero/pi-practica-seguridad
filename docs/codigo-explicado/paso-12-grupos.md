# Código explicado · Paso 12: grupos de usuarios

> Cambio OpenSpec archivado en `openspec/changes/archive/2026-11-24-paso-12-grupos`; spec vigente
> `openspec/specs/grupos-usuarios/`. Diagramas en
> [diagrama-secuencia-grupos.md](../diagrama-secuencia-grupos.md). Las
> decisiones D1 a D8 están en el `design.md` del cambio; aquí se ve cómo
> queda cada una en el código real.

Un administrador crea grupos de usuarios, cada miembro ve los suyos y solo el
creador puede borrarlos. Este paso **no cifra nada**. Prepara la estructura
sobre la que el paso 13 repartirá la clave de grupo `K_G`, y deja fijadas las
reglas de autorización.

## Por qué este paso no usa criptografía

En el modelo de amenazas de la práctica, el servidor es honesto pero curioso:
no debe poder leer las tarjetas ni el contrato. Aquí no se guarda ninguno de
esos datos. Lo que se guarda es:

| Dato | ¿Se cifra? | Por qué |
|---|---|---|
| Quién pertenece a cada grupo | No | El servidor lo necesita en claro para autorizar: decidir quién ve un grupo (D2) y si un usuario se puede borrar (D5). Si estuviera cifrado, no podría aplicar esas reglas. |
| Nombre del grupo | No | Es una etiqueta organizativa, como el nombre de un usuario, que tampoco va cifrado. Cifrarlo con `K_G` obligaría al administrador a abrir cada `K_G` solo para ver su lista de grupos. El manual advierte de no poner datos sensibles en él. |
| `keyVersion` | No | Es un contador, no un secreto. Empieza en 1. El paso 13 lo guardará junto a cada envoltura de `K_G` y el paso 16 lo subirá al rotar. |

La criptografía empieza en el paso 13, sobre los datos que sí son
confidenciales: `K_G`, las tarjetas del grupo y el contrato. Lo que este paso
sí exige ya es que **cada miembro tenga clave pública certificada** (paso 11):
sin `K_U` certificada, el paso 13 no podría envolverle `K_G` sin riesgo de
que el servidor hubiera cambiado la clave.

## 1. Tablas (D1)

`server/migrations/20261125090000_create_group_tables.cjs`:

```js
await knex.schema.createTable('USER_GROUP', function(table) {
  table.increments('id').primary();
  table.string('name', 100).notNullable();
  table.integer('createdBy').notNullable().references('id').inTable('USER').onDelete('RESTRICT');
  table.integer('keyVersion').notNullable().defaultTo(1);
  table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
  table.index(['createdBy'], 'user_group_created_by');
});
await knex.schema.createTable('GROUP_MEMBER', function(table) {
  table.integer('groupId').notNullable().references('id').inTable('USER_GROUP').onDelete('CASCADE');
  table.integer('userId').notNullable().references('id').inTable('USER').onDelete('RESTRICT');
  table.string('createdAt').notNullable().defaultTo(knex.raw(NOW));
  table.primary(['groupId', 'userId']);
  table.index(['userId'], 'group_member_user_id');
});
```

- **`USER_GROUP` y no `GROUP`**: `GROUP` es palabra reservada de SQL y
  obligaría a entrecomillarla en cada consulta.
- **`RESTRICT` sobre el usuario** (`createdBy` y `userId`): la base de datos
  no deja borrar a un miembro ni al creador. El servicio ya lo impide con un
  `409` (D5); la restricción es el respaldo si el código fallara. Hace falta
  `PRAGMA foreign_keys = ON`, que la conexión ya activa.
- **`CASCADE` desde el grupo**: borrar un grupo borra sus filas de
  `GROUP_MEMBER` en la misma sentencia.
- **Clave primaria `(groupId, userId)`**: un usuario no puede estar dos veces
  en el mismo grupo, aunque el código tuviera un error.
- **Índice por `userId`**: «mis grupos» y «¿pertenece a algún grupo?» buscan
  por usuario.

## 2. Validación de la petición (D3)

`server/src/infrastructure/http/group-request.js`:

```js
const CREATE_FIELDS = new Set(['name', 'memberIds']);

export function parseCreateGroupRequest(body) {
  if (!isPlainObject(body)) return null;
  if (!Object.keys(body).every((key) => CREATE_FIELDS.has(key))) return null;

  if (typeof body.name !== 'string') return null;
  const name = body.name.trim();
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) return null;

  const { memberIds } = body;
  if (!Array.isArray(memberIds) || memberIds.length === 0 || memberIds.length > MAX_GROUP_MEMBER_IDS) return null;
  if (!memberIds.every(isPositiveId)) return null;
  if (new Set(memberIds).size !== memberIds.length) return null;

  return { name, memberIds: [...memberIds] };
}
```

- **Lista blanca de campos**: un cuerpo con `createdBy` o `keyVersion` se
  rechaza entero. Así nadie puede crear un grupo a nombre de otro
  administrador ni fijar la versión de clave (asignación masiva).
- **Como mucho 49 ids**: con el creador son 50, el límite de
  `GET /admin/public-keys` que usará el paso 13 para pedir las claves de
  todos los miembros de una vez.
- **`Number.isSafeInteger`** descarta `"3"`, `3.5`, `NaN` y enteros que
  pierden precisión.
- **Solo la forma.** Que los usuarios existan y tengan clave certificada se
  comprueba en el repositorio, dentro de la transacción (apartado 3).

El `id` de `DELETE /:id` usa el mismo `parseUserId` que los usuarios. Si no
es un entero positivo, el router lanza `GroupNotFoundError` → `404`, la misma
respuesta que un grupo inexistente.

## 3. Alta en una transacción

`server/src/infrastructure/database/group-repository.js`:

```js
async createWithMembers({ name, createdBy, memberIds }) {
  return knex.transaction(async (trx) => {
    const { count } = await trx('USER')
      .count({ count: 'id' })
      .whereIn('id', memberIds)
      .whereNotNull('publicKey')
      .whereNotNull('publicKeyCertificate')
      .first();
    if (Number(count) !== memberIds.length) throw new MissingMembersError();

    const [{ id }] = await trx('USER_GROUP').insert({ name, createdBy }).returning('id');
    await trx('GROUP_MEMBER').insert(memberIds.map((userId) => ({ groupId: id, userId })));
    ...
  });
}
```

- **Contar dentro de la transacción**: si un miembro se borrara entre la
  comprobación y los `INSERT`, la transacción fallaría (por la clave foránea)
  en lugar de dejar un grupo a medias.
- **Un solo mensaje para «no existe» y «no tiene clave certificada»**: el
  error no dice qué id falla. El administrador ya conoce la lista de
  usuarios, pero así la respuesta no sirve para sondear ids.
- **Consultas con Knex**: todos los valores van como parámetros, nunca
  concatenados en el SQL.

## 4. Reglas del servicio (D2)

`server/src/application/group-service.js`:

```js
async create(creatorId, { name, memberIds }) {
  const others = memberIds.filter((id) => id !== creatorId);
  if (others.length === 0) throw new InvalidGroupError();
  ...
  memberIds: [creatorId, ...others],
},

async remove(userId, groupId) {
  if (!(await groupRepository.removeCreatedBy(groupId, userId))) throw new GroupNotFoundError();
},
```

- **El creador siempre es miembro y no se repite.** En el paso 13 tendrá que
  recibir su propia envoltura de `K_G`, y un grupo de una sola persona no
  tiene sentido.
- **Borrar solo lo propio, en una sentencia**:
  `DELETE … WHERE id = ? AND createdBy = ?`. No hay un «leer y luego
  comprobar» que se pueda saltar. Si borra 0 filas, la respuesta es `404`
  tanto si el grupo no existe como si es de otro: un administrador no puede
  averiguar qué ids de grupo existen.

## 5. Lo que ve cada uno (D4)

`server/src/domain/group.js`:

```js
export function toMemberGroup(group) {
  return {
    id: group.id,
    name: group.name,
    createdBy: { id: group.createdBy, name: group.creatorName },
    members: group.members.map(toMember),   // { id, name, email }
  };
}
```

Toda respuesta pasa por `toAdminGroup` o `toMemberGroup`, que copian campo a
campo. Una columna nueva en `USER` (por ejemplo, las del paso 13) no puede
colarse en la respuesta por accidente. Nunca salen `isAdmin`, `publicKey`,
`publicKeyCertificate`, la sal ni el hash. Un miembro sí ve el nombre y el
email de los demás miembros: comparten tarjetas y contrato, así que
necesitan saber con quién.

## 6. Rutas y autorización

`server/src/infrastructure/http/admin-router.js`:

```js
router.use(requireAdmin);
router.use('/groups', createAdminGroupsRouter({ groupService }));
```

`server/src/infrastructure/http/admin-groups-router.js`:

```js
router.get('/', async (request, response) => {
  response.json({ groups: await groupService.listCreatedBy(request.user.id) });
});
router.delete('/:id', async (request, response) => {
  const id = parseGroupId(request.params.id);
  if (id === null) throw new GroupNotFoundError();
  await groupService.remove(request.user.id, id);
  return response.status(204).end();
});
```

`server/src/infrastructure/http/groups-router.js`:

```js
router.get('/', async (request, response) => {
  response.json({ groups: await groupService.listForMember(request.user.id) });
});
```

- **Tres capas de control**:
  1. El token (`401`).
  2. El rol, con `requireAdmin` montado antes del router de grupos (`403`).
  3. La propiedad del grupo, en la consulta (`404`).
- **El usuario sale siempre de `request.user.id`**, que pone el middleware de
  autenticación a partir del token firmado. Ninguna ruta acepta un id de
  usuario en el cuerpo, la ruta o la consulta.
- **Su propio `express.json()` y su propio tratamiento de errores**: un JSON
  ilegible da `400 «Datos de grupo no válidos»`, no el mensaje de usuarios.

## 7. Un miembro no se puede borrar (D5)

`server/src/infrastructure/database/user-repository.js`:

```js
async remove(id) {
  return knex.transaction(async (trx) => {
    if (await isGroupMember(trx, id)) throw new MemberOfGroupError();
    await deleteCardsOwnedBy(trx, id);
    return (await trx('USER').where({ id }).del()) > 0;
  });
},
```

`user-admin-service.js` traduce `MemberOfGroupError` a `UserInGroupError`, y
el router responde `409 «El usuario pertenece a algún grupo»`.

- **Por qué no se saca al usuario del grupo automáticamente**: en el paso 13
  el grupo tendrá una `K_G` que ese usuario conoce. Sacarlo exige rotar la
  clave (paso 16). Borrarlo sin rotar dejaría a un antiguo miembro con una
  clave válida.
- **La comprobación va dentro de la transacción del borrado**, así que un
  alta de grupo simultánea no puede colarse entre la comprobación y el
  `DELETE`. Y si aun así ocurriera, `RESTRICT` lo pararía.

## 8. Cliente

`client/src/api/groups.js` traduce los errores igual que `admin-users.js`:

- `401` → `SessionExpiredError` y vuelta al login.
- `403` → `ForbiddenError`, con su propio mensaje.
- `400`, `404` y `409` → el mensaje del servidor.
- Cualquier otro código o un fallo de red → un mensaje genérico, sin
  detalles internos.

El id que va en la ruta se codifica con `encodeURIComponent`.

`client/src/components/MyGroups.jsx` se muestra a todos.
`client/src/components/GroupAdminPanel.jsx` solo a los administradores:

```jsx
const candidates = users.filter((user) => user.email !== currentEmail);
...
const group = await createGroup({ name: name.trim(), memberIds: [...selected] });
```

- **El administrador no aparece en las casillas**: el servidor lo añade
  siempre. Se identifica por email porque `/api/private/me` no devuelve el id.
- **Los nombres se pintan como texto con React**, que los escapa. Un nombre
  de grupo como `<img onerror=…>` se ve tal cual y no se ejecuta.
- **Que el panel se oculte a un empleado no protege nada por sí solo**: lo
  que protege es el `403` del servidor. Si el rol cambia a mitad de sesión,
  el panel muestra el mensaje y oculta las acciones.
- **Limitación conocida**: la lista de usuarios no dice quién tiene clave
  certificada. Si se marca a alguien sin certificado, el alta falla con el
  mensaje genérico del servidor.

## 9. Tests de seguridad

| Riesgo | Test |
|---|---|
| Empleado en rutas de administración (`403`), sin token (`401`) | `server/test/groups.test.js` |
| Un administrador ve o borra el grupo de otro | `groups.test.js` («aislamiento entre administradores»): `404`, y el grupo sigue existiendo |
| Un usuario ve grupos ajenos | `groups.test.js`: solo los suyos |
| Fuga de `isAdmin` o material de claves | `groups.test.js` y `server/test/group.test.js` |
| Asignación masiva (`createdBy`, `keyVersion`), tipos, longitudes, 50 ids, repetidos | `server/test/group-request.test.js` |
| Miembro inexistente o sin certificado: nada guardado | `server/test/group-repository.test.js` |
| Borrar a un miembro (`409`) y `RESTRICT` / `CASCADE` en la base de datos | `admin-users.test.js`, `user-admin-service.test.js`, `database.test.js` |
| Cliente: `401`, `403`, mensajes, ruta codificada | `client/src/api/groups.test.js` |

## 10. Reprodúcelo tú

Con el servidor en marcha (`npm run dev`) y las variables `$A` (token del
administrador) y `$E` (token del empleado) obtenidas como en el README.
`--cacert` hace que `curl` confíe en el certificado autofirmado del servidor:

```bash
B=https://localhost:3000
alias curl="curl --cacert server/certs/cert.pem"
# Crear un grupo con el empleado 41 → 201
curl -s -X POST $B/api/private/admin/groups -H "Authorization: Bearer $A" \
  -H 'Content-Type: application/json' -d '{"name":"Equipo de prueba","memberIds":[41]}'
# Intentar fijar el creador → 400
curl -s -X POST $B/api/private/admin/groups -H "Authorization: Bearer $A" \
  -H 'Content-Type: application/json' -d '{"name":"X","memberIds":[41],"createdBy":41}'
# El empleado ve su grupo → 200; en la ruta de administración → 403
curl -s -H "Authorization: Bearer $E" $B/api/private/groups
curl -s -H "Authorization: Bearer $E" $B/api/private/admin/groups
# Borrar al empleado mientras es miembro → 409
curl -s -X DELETE -H "Authorization: Bearer $A" $B/api/private/admin/users/41
```

Salida real contra la base de datos de desarrollo (24/11/2026):

```text
--- alta (admin)
{"id":1,"name":"Equipo de prueba","keyVersion":1,"createdAt":"2026-11-24T17:06:33.277Z","members":[{"id":41,"name":"Empleado de prueba","email":"empleado@empresa.com"},{"id":42,"name":"Administrador de prueba","email":"admin@empresa.com"}]}
201
--- alta con campo extra
{"error":"Datos de grupo no válidos"} 400
--- alta con miembro inexistente
{"error":"Algún miembro no existe o no tiene clave certificada"} 400
--- empleado en ruta admin
{"error":"Acceso denegado"} 403
--- sin token
{"error":"No autenticado"} 401
--- mis grupos (empleado)
{"groups":[{"id":1,"name":"Equipo de prueba","createdBy":{"id":42,"name":"Administrador de prueba"},"members":[…]}]} 200
--- borrar id ajeno/inexistente
{"error":"Grupo no encontrado"} 404
--- borrar miembro (usuario 41)
{"error":"El usuario pertenece a algún grupo"} 409
--- borrar grupo 1
 204
--- mis grupos tras borrar
{"groups":[]} 200
```
