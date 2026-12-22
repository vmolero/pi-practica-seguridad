# Implementación y seguridad

Este documento describe cómo está organizado el código y qué medidas de
seguridad se aplican en cada parte. El trabajo avanza en pasos pequeños:

- **Paso 1:** login de extremo a extremo **sin ninguna medida de seguridad**.
  La contraseña viaja y se guarda en texto claro.
- **Paso 2:** sesión con un token JWT y un middleware de autenticación que
  protege la sección privada de la API. La firma del token es todavía
  **provisional** (HMAC con un secreto compartido).
- **Paso 3:** panel de administración de usuarios (alta, cambio de nombre y
  eliminación) y primer control de acceso por rol en el servidor.
- **Pasos 4 y 5:** tabla de tarjetas y dashboard **Mis tarjetas**, todavía con
  los datos en texto claro (cifrados en el navegador desde el paso 10).
- **Paso 6:** cifrado del canal. Cliente y servidor solo atienden por HTTPS,
  cada uno con su propio certificado autofirmado generado con OpenSSL.

Es la base sobre la que los pasos siguientes añadirán la criptografía; no es el
diseño final.

## Estructura del proyecto

El proyecto es un repositorio único con dos paquetes gestionados mediante
**npm workspaces** desde la raíz:

```text
.
├── package.json              # Define los workspaces y los scripts comunes (dev, build, cert...)
├── scripts/
│   ├── generar-certificados.mjs # npm run cert: certificados autofirmados con OpenSSL
│   ├── generar-claves-usuario.mjs # Imprime las claves de un usuario para probar el alta con curl
│   └── derivar-clave-login.mjs  # Imprime la clave de login K_L de una contraseña, para curl
├── client/                   # Frontend: Vite + React (JavaScript)
│   ├── certs/                # Certificado y clave del cliente (no se versiona)
│   ├── index.html            # Página única; monta la aplicación en #root
│   ├── vite.config.js        # HTTPS, plugin de React y proxy de /api que verifica al servidor
│   └── src/
│       ├── main.jsx          # Punto de entrada: renderiza <App />
│       ├── App.jsx           # Decide si mostrar el login o la sesión iniciada
│       ├── style.css
│       ├── api/
│       │   ├── admin-users.js # listUsers(), createUser(), renameUser(), deleteUser()
│       │   ├── auth.js       # login(), getCurrentUser() y logout()
│       │   ├── cards.js      # listCards(), createCard(), updateCard(), deleteCard(); cifra y descifra
│       │   ├── http.js       # apiFetch(): añade el token; 401 → sesión caducada
│       │   └── session.js    # Token de sesión y claves del usuario (K_U, k_U), solo en memoria
│       ├── validation/
│       │   └── card.js       # validateCardForm(): única validación de contenido (el servidor no lo ve)
│       ├── security/
│       │   ├── claves-usuario.js # derivarClaves(), generarClavesUsuario(), abrirClavePrivada()
│       │   └── tarjetas-cifradas.js # cifrarTarjeta(), descifrarTarjeta(): AES-256-GCM por valor y K_t envuelta con RSA-OAEP
│       └── components/
│           ├── CardDashboard.jsx # Mis tarjetas: lista, alta, edición y borrado
│           ├── LoginForm.jsx    # Formulario de email y contraseña
│           ├── SessionView.jsx  # Vista de sesión: datos de /api/private/me
│           └── UserAdminPanel.jsx # Panel de usuarios (solo administradores)
└── server/                   # Backend: Node.js + Express + Knex + SQLite
    ├── certs/                # Certificado y clave del servidor (no se versiona)
    ├── index.js              # Arranque: construye las dependencias y escucha por HTTPS
    ├── knexfile.cjs          # Configuración de Knex; activa las claves foráneas
    ├── migrations/           # Migraciones de Knex (USER, CARD, USER_CARD, claves en USER, tarjetas cifradas)
    ├── seeds/                # Usuarios (con sus claves) y tarjeta de prueba cifrada para desarrollo
    ├── test/                 # Tests con node:test
    └── src/
        ├── app.js            # createApp(): monta los routers y el manejo de errores
        ├── config.js         # loadConfig(): puerto, token, pimienta y rutas del certificado TLS
        ├── domain/
        │   ├── user.js       # toPublicUser() y toAdminUser(): datos sin contraseña
        │   ├── card.js       # toCard() y toEncryptedCard(): solo valores cifrados y wrappedKey
        │   └── session.js    # Claims del token ↔ usuario de la sesión
        ├── application/
        │   ├── auth-service.js  # Servicio de autenticación: login() → { token, user }
        │   ├── user-admin-service.js # Alta, lista, cambio de nombre y borrado de usuarios
        │   ├── card-service.js  # Tarjetas propias: acceso por relación y propiedad
        │   └── errors.js        # Errores de aplicación (credenciales, token, usuarios)
        └── infrastructure/
            ├── database/
            │   ├── knex.js              # Conexión de Knex
            │   ├── user-repository.js   # findByEmail, findById, list, create, rename, remove
            │   └── card-repository.js   # Tarjetas siempre a través de USER_CARD
            ├── security/
            │   ├── README.md            # Contrato del servicio de tokens (equipo/Claude)
            │   ├── issuer.js            # Valor del claim iss
            │   ├── token-service.js     # PROVISIONAL: firma y verificación HS256
            │   └── login-key-service.js # PROVISIONAL: hash lento de K_L con sal y pimienta (scrypt)
            └── http/
                ├── https-server.js      # createHttpsServer(): solo HTTPS, sin certificado no arranca
                ├── public-router.js     # /api/public (sin sesión)
                ├── private-router.js    # /api/private (con sesión)
                ├── auth-middleware.js   # Middleware de autenticación
                ├── require-admin.js     # Middleware de rol: solo administradores
                ├── admin-router.js      # /api/private/admin (usuarios)
                ├── cards-router.js      # /api/private/cards (tarjetas propias)
                ├── card-request.js      # Validación estructural de tarjetas cifradas (UUID, tamaños)
                ├── user-request.js      # Validación de las peticiones de usuarios
                └── login-request.js     # Validación de la petición de login
```

`npm run dev` en la raíz arranca a la vez el cliente (Vite, puerto 5173) y el
servidor (Express, puerto 3000), los dos por HTTPS. En desarrollo, el proxy de
Vite reenvía las peticiones a `/api` al servidor, así que el navegador solo
habla con un origen.

## Vista de login

### Componentes

- **`App.jsx`** guarda en el estado de React el usuario autenticado
  (`{ email, name, isAdmin }`) o `null`, y el aviso que debe mostrar el login
  (por ejemplo, el de sesión caducada). Si hay usuario muestra `SessionView`; si no, muestra
  `LoginForm`. El estado solo vive en memoria: al recargar la página se vuelve
  a la pantalla de login.
- **`LoginForm.jsx`** contiene el formulario. Valida los campos, llama a
  `login()` y, si todo va bien, entrega el usuario a `App` mediante
  `onSuccess`.
- **`SessionView.jsx`** pide al servidor el usuario autenticado
  (`GET /api/private/me`) al aparecer y cada vez que la ventana recupera el
  foco, y muestra su nombre y su email junto al botón **Cerrar sesión**. Si el
  servidor rechaza el token, avisa a `App`, que vuelve al login con el mensaje
  de sesión caducada. Al aparecer, mueve el foco al título para que los
  lectores de pantalla anuncien el cambio. Debajo monta `CardDashboard` para
  todos los usuarios y, si es administrador, `UserAdminPanel`.
- **`CardDashboard.jsx`** lista, da de alta, modifica y elimina las tarjetas
  del usuario (ver [Dashboard de tarjetas](#dashboard-de-tarjetas-paso-5)).

### Capa de autenticación (`client/src/api/auth.js`)

Toda la comunicación con el servidor relacionada con la autenticación está en
este módulo, que exporta:

- `login({ email, password })`: envía `POST /api/public/login` con un cuerpo
  JSON `{ email, password }`. Si el servidor responde `200`, guarda el token
  recibido en memoria y devuelve `{ email, name, isAdmin }`. Si responde
  `401`, lanza un `Error` con `GENERIC_LOGIN_ERROR`; ante cualquier otro fallo
  (servidor caído, error `5xx`, petición rechazada) lanza uno con
  `CONNECTION_ERROR`.
- `getCurrentUser()`: llama a `GET /api/private/me` mediante `apiFetch` y
  devuelve el usuario del token.
- `logout()`: descarta el token. El servidor no guarda sesiones, así que no hay
  nada que cerrar allí.
- `GENERIC_LOGIN_ERROR`: `"Email o contraseña incorrectos."`.
- `CONNECTION_ERROR`: `"No se ha podido iniciar sesión. Inténtalo de nuevo."`.

`LoginForm` muestra el mensaje del error que lanza `login()`. Como `auth.js`
solo produce esos dos mensajes, la interfaz nunca muestra el texto que devuelve
el servidor.

### Validación en el cliente

El formulario usa `noValidate` para desactivar la validación nativa del
navegador y aplicar la suya propia, con mensajes en español:

| Comprobación                                    | Mensaje                                       |
|-------------------------------------------------|-----------------------------------------------|
| Email vacío (tras quitar espacios)              | `Introduce tu email.`                         |
| Email sin formato `algo@dominio.ext`            | `Introduce un email con un formato válido.`   |
| Contraseña vacía                                | `Introduce tu contraseña.`                    |

El email se envía sin los espacios del principio y del final. La contraseña se
envía tal cual, sin recortarla.

### Medidas de seguridad en el cliente

- **No se persiste la contraseña.** La contraseña solo vive en el estado del
  formulario mientras el usuario la escribe y se pasa a `login()`. No se guarda
  en `localStorage`, `sessionStorage`, cookies ni en ningún otro almacenamiento
  del navegador, y no se escribe en la consola. El campo se vacía tanto después
  de un login correcto como de uno fallido. `App` solo guarda el email del
  usuario, y únicamente en memoria.
- **Mensajes de error genéricos.** Si las credenciales no son válidas, el
  formulario muestra siempre `Email o contraseña incorrectos.`, sin indicar si
  el email no existe o si la contraseña es incorrecta. Si el fallo es de otro
  tipo, muestra el mensaje genérico de conexión, sin detalles técnicos. Así no se facilita la enumeración de usuarios. El mensaje se
  muestra en una zona con `role="alert"` para que los lectores de pantalla lo
  anuncien.
- **Atributos `autocomplete` adecuados.** El campo de email usa `type="email"`
  y `autocomplete="username"` (además de `autocapitalize="none"` y
  `spellcheck="false"`); el de contraseña usa `type="password"` y
  `autocomplete="current-password"`. Así los gestores de contraseñas funcionan
  correctamente, lo que favorece el uso de contraseñas largas y únicas.
- **Sin envíos duplicados.** Mientras la petición está en curso, los campos y
  el botón quedan deshabilitados y se ignoran nuevos envíos.
- **La validación del cliente no sustituye a la del servidor.** Las
  comprobaciones anteriores solo mejoran la experiencia de usuario. Cualquiera
  puede saltárselas enviando peticiones directamente a la API, por lo que el
  servidor vuelve a validar los datos que recibe (ver más abajo).

## Servidor: login en texto claro (paso 1)

### Arquitectura por capas

El código nuevo del servidor está en `server/src/` y se divide en tres capas.
Las dependencias van solo hacia dentro (infraestructura → aplicación →
dominio):

- **Dominio** (`domain/user.js`): `toPublicUser(user)` devuelve los datos del
  usuario que se pueden enviar al cliente, `{ email, name, isAdmin }`, y nunca
  la contraseña.
- **Aplicación** (`application/auth-service.js`): el servicio de autenticación.
  `login({ email, password })` pide el usuario al repositorio y comprueba la
  contraseña. No sabe nada de HTTP ni de la base de datos. *(Desde el paso 8
  recibe `{ email, loginKey }` y delega la comprobación en el servicio de
  clave de login.)*
- **Infraestructura**:
  - `http/public-router.js` monta la sección pública de la API,
    `/api/public`, con los endpoints que no requieren sesión.
  - `http/login-request.js` comprueba la forma de la petición.
  - `database/user-repository.js` busca usuarios en la tabla `USER` con Knex.

Cada pieza se crea con una función fábrica que recibe sus dependencias
(`createAuthService({ userRepository })`, `createApp({ authService })`) y
`server/index.js` es el único sitio que las conecta. Así los tests usan un
repositorio en memoria o una base de datos temporal sin tocar la real.

### Flujo de `POST /api/public/login`

1. El router recibe el cuerpo JSON. Si no es JSON válido, responde `400`.
2. `parseLoginRequest` exige que `email` y `password` sean cadenas no vacías
   de como máximo 254 y 128 caracteres. Si no lo son, responde `400` sin
   consultar la base de datos. El email se normaliza (sin espacios y en
   minúsculas); la contraseña se usa tal cual. *(Desde el paso 8 el cuerpo es
   `{ email, loginKey }`, con `loginKey` de exactamente 16 bytes en base64, y
   un cuerpo con `password` responde `400`.)*
3. El servicio busca el usuario por email y compara la contraseña con `===`.
   Si el usuario no existe o la contraseña no coincide, lanza
   `InvalidCredentialsError`. *(Desde el paso 8 compara el hash lento de la
   clave de login en tiempo constante; ver
   [paso 8](#clave-de-login-con-sal-y-pimienta-paso-8).)*
4. Si las credenciales son válidas, el servicio firma el token de sesión
   (ver más abajo) y el router responde `200` con
   `{ "token", "user": toPublicUser(user) }`. Si no, responde `401` con
   `{ "error": "Credenciales inválidas" }`. *(Desde el paso 9 la respuesta
   `200` incluye también `keys: toUserKeys(user)`, el material de claves del
   usuario; ver [paso 9](#apertura-de-la-clave-privada-en-el-login-paso-9).)*

| Caso | Código | Cuerpo |
| --- | --- | --- |
| Credenciales válidas | 200 | `{ "token", "user": { "email", "name", "isAdmin" } }` |
| Email inexistente o contraseña incorrecta | 401 | `{ "error": "Credenciales inválidas" }` |
| Cuerpo mal formado o JSON ilegible | 400 | `{ "error": "Petición de login no válida" }` |
| Error inesperado | 500 | `{ "error": "Error interno del servidor" }` |

### Tabla `USER`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | entero | Clave primaria autoincremental |
| `name` | texto | Obligatorio |
| `email` | texto | Obligatorio, único, siempre en minúsculas |
| `password` | texto | Obligatorio. **En texto claro** en este paso. *Eliminada en el paso 8.* |
| `isAdmin` | booleano | `true` para gestores; por defecto `false` |
| `loginKeySalt` | texto | Desde el paso 8: sal de 16 bytes del usuario (base64) |
| `loginKeyHash` | texto | Desde el paso 8: `h_L = KDF(K_L ‖ pimienta, sal)` (base64) |
| `publicKey` | texto | Desde el paso 7: clave pública RSA del usuario (SPKI, base64) |
| `encryptedPrivateKey` | texto | Desde el paso 7: clave privada cifrada con `K_D` (base64) |
| `privateKeyIv` | texto | Desde el paso 7: vector de inicialización del cifrado anterior (base64) |

El seed `server/seeds/01_usuarios_demo.cjs` crea un empleado y un
administrador de prueba para desarrollo.

### Lo que este paso no protege

Este paso deja a propósito sin resolver todos los riesgos siguientes:

- La contraseña viaja en claro por HTTP: cualquiera que observe la red la ve.
  *(Resuelto en el paso 6: el canal va cifrado con TLS.)*
- La contraseña se guarda en claro: quien lea la base de datos obtiene todas.
  *(Resuelto en el paso 8: el servidor no recibe la contraseña y guarda solo
  un hash lento de la clave de login con sal y pimienta.)*
- La comparación con `===` no es de tiempo constante. *(Resuelto en el
  paso 8: `timingSafeEqual`.)*
- No hay límite de intentos de login.

La comparación está aislada en una sola línea de `auth-service.js`, marcada
como provisional, para que la capa de seguridad la sustituya sin tocar el resto
del código.

## Sesión con JWT y middleware de autenticación (paso 2)

### Qué es el token

Al iniciar sesión, el servidor entrega al cliente un **JSON Web Token**
(RFC 7519): una afirmación firmada por el servidor que dice quién es el
usuario y hasta cuándo vale. El servidor no guarda nada por sesión; en cada
petición le basta con verificar la firma y la caducidad del token.

Notación (implementación provisional):

```text
K   = secreto del servidor (JWT_SECRET, ≥ 32 caracteres)
h   = base64url({ "alg": "HS256", "typ": "JWT" })
p   = base64url({ sub, email, name, isAdmin, iss, iat, exp })
s   = HMAC-SHA256(K, h || "." || p)
t   = h || "." || p || "." || base64url(s)
```

| Claim | Valor |
| --- | --- |
| `sub` | Id del usuario, como texto |
| `email`, `name` | Datos del usuario, para no consultar la base de datos |
| `isAdmin` | Rol (booleano) |
| `iss` | `"tarjetas-de-empresa"`: emisor del token |
| `iat` | Instante de emisión, en segundos UNIX |
| `exp` | `iat + ttl`, con `ttl` = `JWT_TTL_SECONDS` (1 hora por defecto) |

El token **no contiene la contraseña** y no está cifrado: cualquiera que lo
tenga puede leer los claims (base64url no es un cifrado). Lo que garantiza la
firma es que nadie sin `K` puede crear un token ni modificar uno existente sin
que el servidor lo detecte.

### Verificación

Dado un token `t`:

1. Separar `t` en `(h, p, s)`. Si no tiene tres partes o no son base64url y
   JSON válidos → rechazo.
2. Comprobar que `alg(h) = HS256`. El algoritmo admitido es **fijo** en el
   servidor: nunca se usa el que declara el token, así que un token con
   `alg: none` o con otro algoritmo se rechaza.
3. Recalcular `HMAC-SHA256(K, h || "." || p)` y compararlo con `s`. Si
   difieren (claims manipulados o firma con otra clave) → rechazo.
4. Comprobar que `iss(p) = "tarjetas-de-empresa"` y que `exp(p) > ahora`, sin
   tolerancia de reloj. Si no → rechazo.

La firma y la verificación están detrás de una interfaz,
`createTokenService(...) → { sign, verify }`, descrita en
`server/src/infrastructure/security/README.md`. Es **capa de seguridad del
equipo**: la implementación actual es provisional y se sustituirá por una
firma asimétrica con el par de claves del servidor, generado con OpenSSL. Con
ella, `HMAC-SHA256(K, ·)` pasa a ser `Sign(SK_servidor, ·)`, y la comprobación,
`Verify(PK_servidor, ·, s)`. Una batería de tests de contrato
(`server/test/token-service.contract.js`) garantiza que las dos
implementaciones se comportan igual: ida y vuelta de los claims y rechazo de
tokens manipulados, firmados con otra clave, caducados, de otro emisor, con
otro algoritmo o ilegibles.

### Middleware de autenticación

Toda ruta bajo `/api/private` pasa primero por
`createAuthMiddleware({ tokenService })`:

```text
Cliente                                   Servidor
  | GET /api/private/me                      |
  | Authorization: Bearer t                  |
  | ---------------------------------------> |
  |                       1. t ← cabecera con esquema Bearer
  |                       2. claims ← verify(t)
  |                       3. user ← sessionUserFromClaims(claims)
  |                       4. request.user ← user; siguiente
  |                       GET /me → 200 { email, name, isAdmin }
  | <--------------------------------------- |
```

- Si falta la cabecera, el esquema no es `Bearer` (sin distinguir
  mayúsculas), `verify` rechaza el token o los claims no tienen la forma
  esperada, responde `401` con `{ "error": "No autenticado" }` y la cabecera
  `WWW-Authenticate: Bearer`, sin ejecutar la ruta. La respuesta es la misma
  en todos los casos para no dar pistas a un atacante.
- Si `verify` falla por otro motivo (un error del servidor, no del token), el
  error sigue su curso y acaba en un `500`.
- El middleware está montado antes de cualquier ruta privada: una ruta privada
  que no existe responde `401` sin token y `404` con token.
- Las rutas privadas conocen al usuario y su rol por `request.user`
  (`{ id, email, name, isAdmin }`), sin volver a mirar el token.

### Por qué en la cabecera `Authorization` y no en una cookie

| | Cabecera `Authorization: Bearer` | Cookie `HttpOnly` |
| --- | --- | --- |
| Quién adjunta el token | El código del cliente | El navegador, en toda petición |
| CSRF | No aplica: otro sitio no puede añadir la cabecera | Hay que protegerse con `SameSite` o tokens anti-CSRF |
| XSS | Un script inyectado podría leer el token de memoria | No puede leerlo, pero puede hacer peticiones desde la pestaña |
| Al recargar la página | Se pierde la sesión | Se conserva |

Se ha elegido la cabecera con el token **solo en memoria** del cliente (nunca
en `localStorage`, `sessionStorage` ni cookies): es el transporte estándar de
los JWT (RFC 6750), evita CSRF sin mecanismos adicionales y deja a la vista en
el código cómo se usa el token. El precio es que la sesión se pierde al
recargar la página.

### Uso del token en el cliente

- `client/src/api/session.js` guarda el token en una variable del módulo.
- `apiFetch()` (`client/src/api/http.js`) añade
  `Authorization: Bearer <token>` a las peticiones privadas. Si recibe `401`,
  descarta el token y lanza `SessionExpiredError`, que la interfaz muestra como
  `Tu sesión ha caducado. Vuelve a iniciar sesión.`
- El login no usa `apiFetch`, porque allí un `401` significa credenciales
  incorrectas.

### Lo que este paso no protege

- **Secreto provisional.** Con HMAC, quien conozca `K` puede emitir tokens
  válidos para cualquier usuario. Si `JWT_SECRET` no está definido, `K` es
  aleatorio en cada arranque y los tokens dejan de valer al reiniciar.
- **Sin revocación.** Un token robado, o el de un usuario borrado o cuyo rol
  ha cambiado, sigue siendo válido hasta `exp`. Por eso la caducidad es corta.
- **Token legible en memoria.** Un script inyectado (XSS) podría leerlo
  mientras la pestaña está abierta.
- **Sin control por rol.** `request.user.isAdmin` está disponible, pero
  todavía ningún endpoint lo comprueba (lo añade el paso 3).
- El token viaja sin cifrar por HTTP, igual que la contraseña.

## Panel de administración de usuarios (paso 3)

### Qué añade

Un administrador puede listar, dar de alta, renombrar y eliminar usuarios
desde la aplicación. Las operaciones están en `/api/private/admin/users` y
pasan por **dos** controles seguidos: el middleware de autenticación del
paso 2 (`401` si no hay un token válido) y un middleware de rol (`403` si el
usuario no es administrador).

| Método y ruta | Cuerpo | Respuestas |
| --- | --- | --- |
| `GET /api/private/admin/users` | — | `200 { users: [{ id, name, email, isAdmin }] }` |
| `POST /api/private/admin/users` | `{ name, email, password, isAdmin? }` | `201` usuario creado · `400` · `409` email repetido |
| `PATCH /api/private/admin/users/:id` | `{ name }` | `200` usuario actualizado · `400` · `404` |
| `DELETE /api/private/admin/users/:id` | — | `204` · `400` si es uno mismo · `404` |

Ninguna respuesta incluye la contraseña: todo lo que devuelve el servicio pasa
por `toAdminUser()`, que solo copia `id`, `name`, `email` e `isAdmin`.

### Control de acceso por rol

Sea `t` el token de la petición y `c = Verify(t)` sus claims, ya comprobados
por el middleware de autenticación. El middleware de rol
(`require-admin.js`) permite la operación si y solo si:

```text
c.isAdmin = true  ∧  ∃ u ∈ USER : u.id = c.sub ∧ u.isAdmin = true
```

1. Si `c.isAdmin ≠ true` → `403 { "error": "Acceso denegado" }`, sin consultar
   la base de datos.
2. Si no, se busca el usuario `c.sub` en la tabla `USER`. Si ya no existe o ha
   dejado de ser administrador → `403`, con el mismo cuerpo.
3. Si todo es correcto, la petición sigue hacia la ruta.

**Por qué se consulta la base de datos además del token.** El token no se
puede revocar (paso 2): vale hasta `exp`. El borrado de usuarios crea justo el
caso peligroso, el de un administrador eliminado cuyo token sigue siendo
válido durante una hora. Si solo se mirase el claim `isAdmin`, podría seguir
dando de alta y borrando usuarios. La consulta cuesta una lectura por clave
primaria en SQLite por petición de administración, un precio despreciable para
las operaciones más sensibles de la aplicación.

El rol se comprueba **en el servidor**. Que la interfaz oculte el panel a los
empleados es solo comodidad: un empleado que llame a la API directamente
recibe `403`. El middleware de rol va antes que la lectura del cuerpo JSON, así
que un empleado recibe `403` también si envía un cuerpo ilegible, y no obtiene
información sobre la validación.

### Reglas de negocio y validación

- **Validación** (`user-request.js`), antes de tocar la base de datos. Si algo
  falla, `400 { "error": "Datos de usuario no válidos" }`:
  - `name`: de 1 a 100 caracteres después de quitar los espacios de los
    extremos.
  - `email`: hasta 254 caracteres, exactamente una `@` y texto a ambos lados.
    Se guarda sin espacios y en minúsculas, como en el login.
  - `password`: de 8 a 128 caracteres, tal cual.
  - `isAdmin`: booleano. Si no se envía, vale `false`.
  - Campos no previstos: se rechazan. En el `PATCH` solo se admite `name`,
    así que no se puede usar para subir de rol a nadie.
- **Email único.** El servicio comprueba que el email no exista antes de
  insertar. Si dos altas simultáneas pasan esa comprobación, el índice único
  `user_email_unique` rechaza la segunda, y ese error se traduce al mismo
  `409`.
- **Identificadores.** `:id` solo se acepta si es un entero positivo. Si no lo
  es, se responde `404`, igual que con un id inexistente, para no distinguir
  formatos.
- **Autoeliminación.** Un administrador no puede eliminar su propia cuenta
  (`400`). Como quien borra siempre es un administrador distinto del borrado,
  siempre queda al menos un administrador.

### Panel en el cliente

`UserAdminPanel.jsx` se monta en la vista de sesión solo si el usuario es
administrador. Usa `admin-users.js`, que trabaja sobre `apiFetch`, así que un
`401` lleva al login con el aviso de sesión caducada, como en el paso 2. Un
`403` se traduce en `ForbiddenError`: el panel muestra
`No tienes permiso para gestionar usuarios.` y oculta las acciones. La
confirmación del borrado se hace en la propia fila, sin diálogos del
navegador.

### Lo que este paso no protege

- **El gestor conoce la contraseña inicial**, y se guarda en texto claro como
  el resto (PROVISIONAL). La fase 1 sustituirá el alta directa por una
  invitación en la que el empleado elige su contraseña en el navegador.
- **Un usuario eliminado conserva su token.** Las rutas de administración lo
  rechazan porque consultan la base de datos, pero `GET /api/private/me` sigue
  respondiendo con los datos del token hasta que caduca.
- **El nombre del token puede quedar desactualizado.** Si un administrador
  cambia su propio nombre, `/me` devuelve el nombre antiguo hasta el siguiente
  login, porque sale de los claims.
- **Borrado físico.** No hay desactivación ni histórico. Desde el paso 4, al
  borrar un usuario se borran también las tarjetas de las que es propietario.
- No hay registro de auditoría de quién creó o borró cada cuenta.

## Tabla de tarjetas (paso 4)

### Qué añade

Las tablas en las que se guardan las tarjetas y su relación con los usuarios,
y el repositorio que las maneja. La API y la interfaz las añade el paso 5.

### Modelo de datos

```text
USER (id, ...) 1 ──< USER_CARD (userId, cardId, isOwner, createdAt) >── 1 CARD (id, number, expiryMonth, expiryYear, cvv, createdAt, updatedAt)
```

| Tabla | Columna | Tipo | Notas |
| --- | --- | --- | --- |
| `CARD` | `id` | texto | Clave primaria. UUID v4 generado con `crypto.randomUUID()` |
| `CARD` | `number` | texto | 13–19 dígitos. Texto para no perder ceros ni precisión. **En claro** |
| `CARD` | `expiryMonth`, `expiryYear` | entero | Mes (1–12) y año de cuatro cifras |
| `CARD` | `cvv` | texto | 3 o 4 dígitos. **En claro** |
| `CARD` | `createdAt`, `updatedAt` | texto | ISO 8601 en UTC |
| `USER_CARD` | `userId` | entero | Clave foránea a `USER.id`, `ON DELETE CASCADE` |
| `USER_CARD` | `cardId` | texto | Clave foránea a `CARD.id`, `ON DELETE CASCADE` |
| `USER_CARD` | `isOwner` | booleano | `true` solo para el propietario |
| `USER_CARD` | `createdAt` | texto | ISO 8601 en UTC |

La clave primaria de `USER_CARD` es `(userId, cardId)`, así que un usuario no
puede estar relacionado dos veces con la misma tarjeta. `CARD` no tiene ninguna
columna de propietario: la propiedad es un atributo de la relación.

### Por qué N:N desde ya

En la fase 1 una tarjeta pertenece a un único usuario, pero en la fase 2 los
usuarios podrán compartir tarjetas. Con una tabla de unión desde el principio,
compartir consiste en insertar filas con `isOwner = false`; si se hubiera
puesto `CARD.ownerId`, habría que migrar las tarjetas reales y consultar dos
sitios para saber qué tarjetas ve un usuario. El conjunto de tarjetas que ve
un usuario `u` es siempre:

```text
Tarjetas(u) = { c ∈ CARD : ∃ r ∈ USER_CARD, r.userId = u ∧ r.cardId = c.id }
```

### Reglas de integridad

1. **Un solo propietario por tarjeta**, garantizado por la base de datos con
   un índice único parcial:

   ```sql
   CREATE UNIQUE INDEX user_card_one_owner ON USER_CARD (cardId) WHERE isOwner = 1;
   ```

   Es decir, `∀ c ∈ CARD : |{ r ∈ USER_CARD : r.cardId = c.id ∧ r.isOwner }| ≤ 1`.
   Las filas con `isOwner = false` no están limitadas.
2. **Un solo usuario por tarjeta en la fase 1**, garantizado por la aplicación
   y no por el esquema: el repositorio crea la tarjeta y la relación del
   propietario en una misma transacción y no ofrece ninguna operación para
   relacionar una tarjeta existente con otro usuario. Un índice único sobre
   `cardId` habría que quitarlo en la fase 2, y SQLite no permite borrar
   restricciones sin recrear la tabla.
3. **Integridad referencial.** SQLite ignora las claves foráneas salvo que se
   active `PRAGMA foreign_keys = ON` en cada conexión; se hace en
   `pool.afterCreate` de `knexfile.cjs`, de modo que lo heredan la aplicación,
   las migraciones, los seeds y los tests. Cualquier migración futura que
   recree `USER` o `CARD` tendrá que desactivarlas temporalmente.

### Acceso a las tarjetas

El repositorio (`card-repository.js`) nunca lee una tarjeta suelta: toda
lectura parte de un usuario y pasa por `USER_CARD`, y una tarjeta no
relacionada con él se trata igual que una inexistente. Las escrituras
(`updateForOwner`, `removeForOwner`) exigen además ser el propietario, y lo
comprueban dentro de la propia consulta:

```sql
UPDATE CARD SET ... WHERE id = ? AND id IN (SELECT cardId FROM USER_CARD WHERE userId = ? AND isOwner = 1)
```

Así la regla se cumple aunque la capa de aplicación olvide comprobarla, y no
hay ventana entre la comprobación y la escritura.

Al **eliminar un usuario** (panel del paso 3), `userRepository.remove` borra
en una transacción las tarjetas de las que es propietario y después el
usuario; la cascada elimina sus filas de `USER_CARD`. No quedan tarjetas sin
propietario.

### El CVV se guarda, ignorando PCI DSS

La norma PCI DSS prohíbe almacenar el código de verificación de una tarjeta
después de la autorización. Esta práctica lo guarda a propósito: es un
ejercicio docente para practicar criptografía y seguridad, no un producto
sujeto a cumplimiento normativo, y el objetivo de la aplicación es que el
empleado tenga todos los datos de su tarjeta. En un producto real no sería
admisible. En la fase 1 el CVV se cifrará en el navegador como el resto de
campos, de modo que el servidor nunca lo vea en claro.

### Lo que este paso no protege

- **Número, caducidad y CVV se guardan en texto claro** (PROVISIONAL), igual
  que la contraseña. Cualquiera con acceso al archivo `app.sqlite` los lee.
  *(Resuelto en el paso 10.)*
- No hay cifrado ni integridad de los registros: una modificación directa de
  la base de datos no se detecta. *(Desde el paso 10, una alteración de los
  valores cifrados la detecta el navegador al descifrar; el servidor sigue
  pudiendo borrar filas sin que se note.)*

### Cómo evolucionará

- **Fase 1.** Las columnas de datos de `CARD` se sustituyen por un sobre
  cifrado con AES-GCM (`envelope`, `version`); la clave aleatoria de cada
  tarjeta, envuelta con la clave pública de cada usuario, puede guardarse en
  su fila de `USER_CARD`, una por relación. *(Hecho en el paso 10 con un
  cifrado por valor en vez de un sobre único, y `wrappedKey` en `USER_CARD`.)*
- **Fase 2.** Compartir una tarjeta es insertar una fila con
  `isOwner = false` y la clave de la tarjeta envuelta para el nuevo usuario.
  Queda por decidir qué pasa con las tarjetas compartidas cuando se elimina a
  su propietario; hoy se borran.

## Dashboard de tarjetas (paso 5)

### Qué añade

La API `/api/private/cards` y el dashboard **Mis tarjetas** del cliente, con
los que cada usuario da de alta, lista, modifica y elimina **sus** tarjetas.

| Método y ruta | Cuerpo | Respuestas |
| --- | --- | --- |
| `GET /api/private/cards` | — | `200 { cards: [ { id, last4, expiryMonth, expiryYear, createdAt } ] }` |
| `POST /api/private/cards` | `{ number, expiryMonth, expiryYear, cvv }` | `201` tarjeta enmascarada · `400` |
| `PATCH /api/private/cards/:id` | subconjunto no vacío de los cuatro campos | `200` tarjeta enmascarada · `400` · `403` · `404` |
| `DELETE /api/private/cards/:id` | — | `204` · `403` · `404` |

### Control de acceso por relación y por propiedad

El usuario sale siempre del token (`u = c.sub`), nunca del cuerpo ni de la
URL; un campo `userId` en el cuerpo es un error de validación. Las tarjetas
visibles son las del paso 4:

```text
Tarjetas(u) = { c ∈ CARD : ∃ r ∈ USER_CARD, r.userId = u ∧ r.cardId = c.id }
```

Leer exige `c ∈ Tarjetas(u)`; modificar o borrar exige además la propiedad:

```text
Modificar(u, c)  ⇔  ∃ r ∈ USER_CARD : r.userId = u ∧ r.cardId = c ∧ r.isOwner
```

`cardService` aplica para `PATCH` y `DELETE`:

1. El router comprueba que `:id` es un UUID; si no → `404`.
2. `r ← findForUser(id, u)`. Si no hay relación → `404 { "error": "Tarjeta no encontrada" }`.
3. Si `¬ r.isOwner` → `403 { "error": "Acceso denegado" }`, sin escribir.
4. `updateForOwner` / `removeForOwner`, que repiten el filtro por propietario
   en la propia consulta SQL (paso 4). Si no encuentran fila, la tarjeta se
   ha borrado entre medias → `404`.

Una tarjeta ajena, una inexistente y un identificador mal formado dan la misma
respuesta, para no revelar qué identificadores existen. Ser administrador no
amplía `Tarjetas(u)`: el rol solo cuenta en `/api/private/admin`. En la fase 1
toda relación es de propiedad, así que el `403` solo aparece con una relación
compartida (fase 2); los tests lo comprueban insertando esa relación a mano.

### Validación

`card-request.js` comprueba cada cuerpo y responde siempre
`400 { "error": "Datos de tarjeta no válidos" }`, sin indicar qué campo ha
fallado (el detalle por campo lo da el cliente):

- `number`: texto; sin espacios ni guiones debe tener de 13 a 19 dígitos y
  superar la comprobación de Luhn: duplicando cada segundo dígito desde la
  derecha (restando 9 si pasa de 9), la suma de todos los dígitos es múltiplo
  de 10. Luhn no es una medida de seguridad: solo detecta errores de tecleo.
- `expiryMonth ∈ [1, 12]` y `expiryYear` entero con
  `año(hoy) ≤ expiryYear ≤ año(hoy) + 20`.
- Caducidad: válida si `(expiryYear, expiryMonth) ≥ (año(hoy), mes(hoy))` en
  orden lexicográfico, porque una tarjeta vale hasta el último día de su mes.
- `cvv`: 3 o 4 dígitos (las Amex usan 4).
- En el alta, los cuatro campos son obligatorios; en la modificación, al menos
  uno, y el mes y el año siempre juntos. Cualquier otro campo se rechaza.

El cliente (`client/src/validation/card.js`) aplica las mismas reglas para
mostrar el error junto al campo sin enviar la petición. Las dos
implementaciones se prueban con la misma tabla de números de prueba.

### Minimización: lo que nunca sale del servidor

Todo lo que devuelve `cardService` pasa por `toMaskedCard`, que solo conserva
`id`, `last4` (los 4 últimos dígitos), la caducidad y la fecha de alta. El
número completo y el CVV entran por la API pero no vuelven a salir. *(Desde el
paso 10 el servidor no ve nada: devuelve los valores cifrados y el navegador
calcula el resumen.)* Por eso
la modificación es **parcial** (`PATCH`): el formulario de edición rellena la
caducidad y deja el número y el CVV vacíos ("vacío = no cambiar"), y el
cliente envía solo los campos modificados. Con un `PUT` que sustituyese los
cuatro campos habría que volver a teclearlo todo o devolver los datos al
cliente.

En el cliente, los datos solo viven en el estado de React: no se escriben en
la consola ni en `localStorage`/`sessionStorage`, el CVV usa un campo de tipo
contraseña y se borra del estado tras cada envío.

### Lo que este paso no protege

- **Número, caducidad y CVV se guardan en texto claro** (PROVISIONAL): con
  acceso a `app.sqlite` se ven. Desde el paso 6 ya no viajan en claro por la
  red, pero el servidor los recibe y los ve. *(Resuelto en el paso 10.)*
- **Se guarda el CVV**, ignorando PCI DSS (ver el paso 4).
- **Borrado físico**: una tarjeta eliminada no se puede recuperar.
- La fase 1 cambiará el modelo: el cliente cifrará la tarjeta completa antes
  de enviarla y el servidor no podrá enmascararla ni aplicar cambios
  parciales; descifrar, modificar y volver a cifrar con una clave nueva lo
  hará el navegador. *(Hecho en el paso 10: como cada valor se cifra por
  separado, el `PATCH` parcial se conserva, con la misma clave de tarjeta y
  vectores nuevos.)*

## Cifrado del canal (paso 6)

### Qué añade

Hasta el paso 5, todo el tráfico iba por HTTP: la contraseña, el token y los
datos de las tarjetas viajaban en claro. Desde el paso 6, los dos tramos de
red van cifrados con TLS, y cada parte tiene su propio certificado X.509
autofirmado:

```
Navegador ──TLS──► Cliente C (Vite, :5173) ──TLS──► Servidor S (API, :3000)
                   Cert_C (OU=Cliente web)          Cert_S (OU=API)
```

- **No hay alternativa HTTP.** Ni el cliente ni el servidor abren un puerto
  HTTP. Una conexión HTTP en claro al puerto 3000 se corta en el handshake
  TLS y no llega a Express.
- **Sin certificado, no se arranca.** `createHttpsServer`
  (`server/src/infrastructure/http/https-server.js`) y `client/vite.config.js`
  lanzan un error si falta el certificado, si falta la clave o si la clave no
  corresponde al certificado. El mensaje pide ejecutar `npm run cert`. Así no
  se puede acabar sirviendo por HTTP sin querer.
- **El proxy verifica al servidor.** El proxy de Vite usa `Cert_S` como única
  autoridad de confianza (`ca`) y no desactiva la verificación (no hay
  `secure: false`). Si el servidor presentara otro certificado, el proxy
  rechazaría la conexión.

El procedimiento completo (comandos, instalación en el navegador y problemas
frecuentes) está en [certificados autofirmados](certificados-autofirmados.md).

### Notación

Se sigue la notación de los temas 1 a 4 de la asignatura.

| Símbolo | Significado |
|---|---|
| `X ∈ {C, S}` | Parte: cliente (Vite) o servidor (API). |
| `p_X, q_X` | Primos grandes, secretos, elegidos al azar por OpenSSL. |
| `n_X = p_X · q_X` | Módulo RSA de 2048 bits. |
| `e_X = 65537` | Exponente público, con `mcd(e_X, Φ(n_X)) = 1`. |
| `d_X` | Exponente privado: `d_X · e_X mod Φ(n_X) = 1`. |
| `K_X = (n_X, e_X)` | Clave pública de X. Va dentro del certificado. |
| `k_X = d_X` | Clave privada de X. Fichero `key.pem`. |
| `H` | Función resumen SHA-256. |
| `tbs_X` | Contenido del certificado que se firma: sujeto, emisor, validez, `K_X` y extensiones. |
| `Cert_X` | Certificado de X: `(tbs_X, σ_X)`. Fichero `cert.pem`. |

### Generación de las claves y del certificado

`npm run cert` (`scripts/generar-certificados.mjs`) ejecuta para cada parte X
un único `openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes …`, que:

1. Genera el par de claves RSA de X: elige `p_X` y `q_X`, calcula
   `n_X = p_X · q_X`, `Φ(n_X) = (p_X − 1)(q_X − 1)`, toma `e_X = 65537` y
   calcula `d_X = e_X⁻¹ mod Φ(n_X)`. Resultado: `K_X = (n_X, e_X)` y
   `k_X = d_X`.
2. Construye `tbs_X` con el sujeto `CN=localhost, O=Tarjetas de empresa,
   OU=<API | Cliente web>`, el emisor igual al sujeto (autofirmado), la
   validez de 365 días, `K_X` y las extensiones.
3. Lo **firma con su propia clave privada**:
   `σ_X = D_k_X(H(tbs_X)) = H(tbs_X)^d_X mod n_X`, en el sentido de
   autentificación del tema 4 (`r = DkA(m)`). En la práctica, OpenSSL aplica
   antes al resumen el relleno PKCS#1 v1.5.
4. Guarda `Cert_X = (tbs_X, σ_X)` en `cert.pem` y `k_X` en `key.pem`, sin
   cifrar (`-nodes`) y con permisos `0600` en Linux.

Cualquiera que tenga `Cert_X` puede comprobar la firma:
`E_K_X(σ_X) = σ_X^e_X mod n_X = H(tbs_X)`. Como el emisor es el propio X, esa
comprobación solo demuestra que el certificado no se ha modificado y que lo
firmó quien tiene `k_X`. No demuestra quién es X. Por eso la confianza hay que
establecerla fuera de banda: el proxy recibe `Cert_S` directamente del disco,
y el usuario compara la huella `H(Cert_C)` que muestra `npm run cert` con la
que enseña el navegador.

`k_C` y `k_S` son independientes: si se filtra una, la otra sigue protegida.

### Parámetros y justificación

El equipo ha confirmado estos parámetros.

| Parámetro | Valor | Justificación |
|---|---|---|
| Algoritmo de clave pública | RSA, `n` de 2048 bits | Es el criptosistema del tema 4. Su seguridad descansa en la dificultad de factorizar `n` sin conocer `p` y `q`. 2048 bits es el mínimo aceptado hoy. |
| Exponente público | `e = 65537 = 2¹⁶ + 1` | Es el valor por defecto de OpenSSL. Es primo, así que `mcd(e, Φ(n)) = 1` salvo casos triviales, y permite cifrar y verificar firmas deprisa. |
| Resumen de la firma | SHA-256 | El certificado se firma con `sha256WithRSAEncryption`. SHA-1 ya no se acepta. |
| Validez | 365 días | Limita cuánto tiempo sirve una clave filtrada. Los navegadores rechazan validez más larga. |
| `subjectAltName` | `localhost`, `127.0.0.1` y `::1` | Los navegadores solo comprueban el SAN, no el `CN`. |
| `basicConstraints` | `critical, CA:FALSE` | Es un certificado final: no puede firmar otros certificados. |
| `keyUsage` | `critical, digitalSignature, keyEncipherment` | Los usos que necesita TLS con RSA. |
| `extendedKeyUsage` | `serverAuth` | Solo sirve para identificar a un servidor TLS. |

### Qué protege TLS en este caso

Durante el handshake, el servidor (Vite ante el navegador, o la API ante el
proxy) demuestra que tiene `k_X` firmando datos de la conexión. El cliente lo
comprueba con `K_X`, sacada del certificado en el que confía. Después, las
dos partes acuerdan una **clave de sesión simétrica** con la que cifran y
autentican todo el tráfico, normalmente con AES-GCM. Es el esquema híbrido del
tema 4: la criptografía asimétrica solo se usa para autenticar y acordar la
clave de sesión.

Contra un observador de la red, TLS da:

- **Confidencialidad:** la contraseña, el token y las tarjetas viajan cifrados.
- **Integridad:** cualquier modificación en tránsito se detecta.
- **Autenticidad del servidor:** el navegador y el proxy solo hablan con quien
  tiene `k_C` y `k_S`.

### Lo que este paso no protege

- **Los datos llegan en claro al servidor.** TLS protege el transporte, no el
  almacenamiento: el servidor sigue viendo y guardando la contraseña y las
  tarjetas en claro. Lo resolverá el cifrado en el navegador de la fase 1.
  *(Para la contraseña, resuelto en el paso 8; para las tarjetas, en el
  paso 10.)*
- **La confianza en un certificado autofirmado depende del usuario.** Si
  acepta el aviso del navegador sin comprobar la huella, no detectaría a un
  atacante que presentara otro certificado.
- **Las claves privadas se guardan sin cifrar.** Las protegen los permisos
  del fichero y quedan fuera de git. Cifrarlas con una frase de paso es una
  mejora pendiente.
- **El servidor no autentica al cliente.** Cualquiera que llegue al puerto
  3000 y confíe en `Cert_S` puede hablar con la API. La autenticación mutua
  TLS lo resolvería, pero de momento el equipo la ha dejado de lado.
- **Sin cabeceras de seguridad** (HSTS, CSP…). Quedan para otro paso de la
  fase 1.

## Claves del usuario (paso 7)

### Qué añade

Hasta el paso 6, el alta guardaba el nombre, el email, la contraseña y el
rol. Desde el paso 7, cuando un administrador da de alta a un usuario, el
**navegador** genera el par de claves RSA del nuevo usuario y el servidor
guarda, además, su clave pública y su clave privada cifrada con una clave que
solo se obtiene de la contraseña. Es la primera pieza del esquema de
[alta con cifrado](../diagrama-secuencia-alta-usuario.md): con ella se podrán
cifrar las tarjetas para cada usuario (fase 1) y compartirlas (fase 2).

Lo que hace el navegador al pulsar **Dar de alta**, en
`client/src/security/claves-usuario.js`:

1. Comprueba que las dos contraseñas coinciden. Si no, muestra
   `Las contraseñas no coinciden` y no genera ni envía nada.
2. `h = H(pw)`, de 256 bits, y lo parte en dos mitades de 128 bits:
   `K_L = h[0..127]` (clave de login, que todavía no se usa) y
   `K_D = h[128..255]` (clave de datos, que nunca sale del navegador).
3. Genera el par RSA `(K_U, k_U)` de 2048 bits (`generarClavesUsuario`).
4. `VI ← aleatorio de 128 bits` y `c_kU = E_K_D(k_U)` con AES-128-CBC, sobre
   la clave privada en formato PKCS#8.
5. Borra de la memoria `h`, `K_D` y `k_U`, y envía el alta con
   `{ name, email, password, isAdmin, K_U, VI, c_kU }`, las tres últimas en
   base64 (`publicKey`, `privateKeyIv`, `encryptedPrivateKey`).

Mientras tanto el botón muestra «Generando claves…» (generar un par RSA de
2048 bits tarda entre décimas de segundo y un par de segundos). Si el alta
falla, el formulario conserva los datos salvo las dos contraseñas.

El servidor valida el material, lo guarda tal cual y nunca lo devuelve: ni en
la respuesta del alta ni en la lista de usuarios. La operación inversa,
`abrirClavePrivada(pw, { encryptedPrivateKey, privateKeyIv })`, vuelve a
derivar `K_D` de la contraseña y descifra `c_kU`; con una contraseña
incorrecta el relleno o la estructura PKCS#8 no son válidos y falla con
`ClavePrivadaError`. Todavía no la usa ninguna pantalla.

### Notación

Es la del [diagrama de alta](../diagrama-secuencia-alta-usuario.md), que
sigue los temas 1 a 4.

| Símbolo | Significado |
|---|---|
| `pw` | Contraseña que escribe el usuario. |
| `H(x)` | Función resumen de 256 bits. Diseño: SHA3-256. **Provisional:** SHA-256. |
| `K_L = h[0..127]` | Clave de login. Se calcula pero no se usa hasta el paso 8. |
| `K_D = h[128..255]` | Clave de datos. Solo existe en el navegador. |
| `K_U = (n, e)` / `k_U = d` | Par RSA del usuario: `E_K_U(m) = m^e mod n`, `D_k_U(c) = c^d mod n`. |
| `E_k(m)` / `D_k(c)` | Cifrado y descifrado simétrico con AES-128. |
| `VI` | Vector de inicialización aleatorio de 128 bits (modo CBC). |
| `c_kU = E_K_D(k_U)` | Clave privada cifrada con AES-128-CBC y `VI`. |

### Parámetros y justificación

| Parámetro | Valor | Justificación |
|---|---|---|
| `H` | SHA-256 de Web Crypto (**provisional**) | El diseño pide SHA3-256, pero Web Crypto no tiene SHA-3. El equipo decide entre `@noble/hashes` o una implementación propia; la interfaz del módulo no cambia. |
| Tamaño de `K_L` y `K_D` | 128 bits cada una | Un resumen de 256 bits se parte en dos, y AES-128 usa claves de 128 bits. |
| Par del usuario | RSA-OAEP, `n` de 2048 bits, `e = 65537`, OAEP con SHA-256 | Es el RSA del tema 4. OAEP añade un relleno aleatorio que evita los ataques al RSA «de libro» (determinista). 2048 bits es el mínimo aceptado hoy, igual que en los certificados del paso 6. |
| Cifrado de `k_U` | AES-128-CBC, `VI` aleatorio de 128 bits, relleno PKCS#7 | Cifrado en bloque del tema 3. Con un `VI` distinto en cada alta, dos usuarios con la misma contraseña obtienen `c_kU` distintos. El relleno lo añade y comprueba Web Crypto. |
| Formatos | SPKI para `K_U`, PKCS#8 para `k_U`, todo en base64 | Formatos estándar que importan tanto Web Crypto como `node:crypto`, que es quien valida la clave pública en el servidor. |
| Aleatoriedad | `crypto.getRandomValues` | Generador criptográfico del navegador, para `VI` y para los primos de RSA. |

### Qué guarda la tabla y quién conoce cada dato

| Dato | Quién lo conoce | Dónde se guarda |
|---|---|---|
| `pw` | El usuario. Hoy también el servidor (**provisional**). | Columna `password`, en claro. |
| `K_L` | Nadie todavía: se calcula y se descarta. | No se guarda. |
| `K_D` | Solo el navegador, mientras genera o abre la clave privada. | No se guarda. |
| `K_U` | Pública: la verá cualquier usuario que quiera compartir una tarjeta. | `publicKey`. |
| `k_U` | Solo el navegador, tras abrirla con `pw`. | Solo cifrada, en `encryptedPrivateKey`. |
| `VI` | Pública. | `privateKeyIv`. |

El `VI` puede guardarse en claro: en CBC debe ser impredecible, no secreto.
Sin `K_D`, `c_kU` y `VI` no permiten recuperar `k_U`.

### Validación en el servidor

El servidor no tiene `K_D`, así que no puede comprobar que `c_kU` se abra;
solo comprueba la forma del material, en `user-request.js`, antes de tocar la
base de datos. Si algo falla, `400 { "error": "Datos de usuario no válidos" }`:

- `publicKey`: base64 válido que `node:crypto` importa como clave pública
  SPKI, de tipo RSA y con un módulo de al menos 2048 bits. Así no se guarda
  una clave débil o basura que luego impediría compartir tarjetas con ese
  usuario.
- `privateKeyIv`: exactamente 16 bytes.
- `encryptedPrivateKey`: de 16 a 4096 bytes y múltiplo de 16, como exige CBC.
- Los tres campos son obligatorios y, como antes, no se admite ningún campo
  no previsto.

Los valores se insertan tal cual (base64) y no forman parte de las columnas
que devuelven el alta y la lista (`ADMIN_COLUMNS`), así que ninguna respuesta
expone las claves.

### Semilla y pruebas

La semilla `server/seeds/01_usuarios_demo.cjs` importa el módulo del cliente
(solo usa Web Crypto, que Node 20+ también ofrece) y guarda las claves de los
dos usuarios de prueba, generadas con sus contraseñas, de modo que
`abrirClavePrivada` funciona con ellas. Por eso, tras migrar hay que volver a
sembrar. El script `scripts/generar-claves-usuario.mjs` imprime el mismo
material para probar el alta con `curl`.

Las pruebas de contrato del módulo (`client/src/security/claves-usuario.test.js`)
comprueban que `derivarClaves` es determinista y da dos mitades de 16 bytes
distintas, que la clave privada abierta descifra lo que cifra la pública, que
una contraseña incorrecta falla con `ClavePrivadaError` y que dos altas con la
misma contraseña dan `VI` y claves distintos. Deben seguir pasando cuando el
equipo cambie SHA-256 por SHA3-256. Las pruebas del servidor usan el mismo
módulo para generar material válido y una clave RSA de 1024 bits para
comprobar que se rechaza.

### Lo que este paso no protege

- **La contraseña sigue en claro en el servidor.** Quien lea la base de datos
  puede derivar `K_D` de `password` y abrir `c_kU`. La garantía de que el
  servidor no puede obtener la clave privada solo llega en el paso 8, cuando
  el servidor deje de recibir `pw` y reciba únicamente `K_L`. *(Resuelto en
  el paso 8.)*
- **`H(pw)` no lleva sal ni es lento.** Quien tenga `c_kU` y `VI` puede probar
  contraseñas a toda velocidad hasta que una abra la clave privada. Lo
  mitigan la longitud mínima de 8 caracteres y, en el futuro, una derivación
  lenta en el cliente.
- **CBC no autentica.** Si alguien altera `c_kU` o `VI` en la base de datos,
  no se detecta: la clave simplemente no abre (o, con un `VI` alterado, abre
  con el primer bloque corrompido). AES-GCM lo resolvería.
- **Las claves todavía no se usan.** Ni las tarjetas se cifran con ellas ni
  hay forma de cambiar la contraseña, que obligaría a volver a cifrar `k_U`
  con la nueva `K_D`. *(Desde el paso 9 el navegador abre `k_U` en el login y desde
  el paso 10 cifra las tarjetas con ella; cambiar la contraseña sigue
  pendiente.)*
- **El servidor no puede saber si la clave pública tiene dueño.** Un alta
  hecha con `curl` puede enviar una `K_U` cuya `k_U` nadie tiene; con el
  panel no ocurre.

## Clave de login con sal y pimienta (paso 8)

### Qué añade

Hasta el paso 7 la contraseña viajaba (cifrada por TLS) hasta el servidor,
que la guardaba y la comparaba en texto claro. Desde el paso 8 **la
contraseña no sale del navegador**: de las dos mitades de `h = H(pw)` que ya
calculaba el paso 7, el cliente envía solo la clave de login `K_L`, y el
servidor guarda de ella únicamente una sal por usuario y un hash lento con
pimienta. La columna `password` desaparece de `USER`. Con ello se cumple la
idea central de las notas del 13 de octubre: el servidor no tiene información
suficiente para obtener `K_D` ni, por tanto, la clave privada del usuario.

### Notación

Es la de los diagramas de alta y de login (`docs/diagrama-secuencia-*.md`).

| Símbolo | Significado |
|---|---|
| `pw` | Contraseña escrita por el usuario (login) o por el gestor (alta). |
| `h = H(pw)` | Resumen de 256 bits de `pw`. Diseño: SHA3-256. **Provisional:** SHA-256. |
| `K_L = h[0..127]` | Clave de login, 128 bits. Viaja al servidor en base64 (`loginKey`). |
| `K_D = h[128..255]` | Clave de datos, 128 bits. Nunca sale del navegador. |
| `sal` | 16 bytes aleatorios por usuario (`loginKeySalt`, base64). |
| `pimienta` | Secreto de configuración, igual para todos (`LOGIN_PEPPER`). |
| `h_L = KDF(K_L ‖ pimienta, sal)` | Hash lento guardado (`loginKeyHash`, base64). |
| `h'_L` | El mismo cálculo en el login con la `K_L` recibida. |
| `=ct` | Comparación en tiempo constante (`timingSafeEqual`). |
| `sal_falsa = HMAC-SHA-256(pimienta, email)[0..127]` | Sal ficticia para un email inexistente. |

### Flujo del alta

1. El panel comprueba que la contraseña mide entre 8 y 128 caracteres
   (`La contraseña debe tener entre 8 y 128 caracteres`) y que las dos
   coinciden. El servidor ya no puede comprobar la longitud porque no ve
   `pw`.
2. `derivarClaves(pw)` → `K_L`, `K_D`; `generarClavesUsuario(pw)` → `K_U`,
   `VI`, `c_kU` (paso 7). `K_D` se borra.
3. `POST /api/private/admin/users` con
   `{ name, email, isAdmin, loginKey = base64(K_L), K_U, VI, c_kU }`.
4. `parseCreateUserRequest` exige que `loginKey` sea base64 estándar de
   exactamente 16 bytes (y que recodifique igual, para rechazar relleno o
   caracteres sobrantes); un cuerpo con `password` responde `400`.
5. El servicio de administración pide al servicio de clave de login una sal
   nueva, calcula `h_L` y guarda `loginKeySalt` y `loginKeyHash`. `K_L` solo
   existe como argumento y se descarta.

### Flujo del login

1. `login({ email, password })` en el navegador deriva `K_L` y `K_D` y envía
   `{ email, loginKey }`. La contraseña no se guarda en ningún sitio.
2. `parseLoginRequest` admite solo `email` y `loginKey`; cualquier otro campo
   (incluido `password`) responde `400` sin consultar la base de datos.
3. `auth-service.login` busca el usuario por email:
   - si existe y tiene clave de login, `verify(K_L, sal, h_L)`: recalcula
     `h'_L` y compara `h'_L =ct h_L`;
   - si no existe, o su fila tiene `loginKeyHash` a `NULL` (creada antes de
     este paso), `verify(K_L, sal_falsa(email), HASH_FICTICIO)`, donde el hash
     ficticio es un hash constante de la longitud correcta calculado una vez.
     Así se recorre la misma ruta (KDF y comparación) y se tarda un tiempo
     similar, y la respuesta es la misma `401 { "error": "Credenciales
     inválidas" }`.
4. Si la clave es correcta, se emite el token como hasta ahora. El cliente
   guarda el token y `K_D` en memoria (`session.js`); con cualquier error
   borra `K_D`. Cerrar sesión o recibir un `401` en la sección privada borra
   las dos cosas. *(Desde el paso 9, `K_D` solo vive hasta abrir `k_U`.)*

### Quién conoce cada dato

| Dato | Quién lo conoce | Dónde se guarda |
|---|---|---|
| `pw` | Solo el usuario (y el gestor en el alta). | En ningún sitio. |
| `K_L` | El navegador, mientras dura la petición; el servidor, mientras calcula `h_L` o `h'_L`. | En ningún sitio. |
| `K_D` | Solo el navegador, en memoria, mientras dura la sesión *(desde el paso 9, solo hasta abrir `k_U`)*. | En ningún sitio. |
| `sal` | Pública. | `loginKeySalt`. |
| `pimienta` | Solo el servidor. | Configuración (`LOGIN_PEPPER`), fuera de la base de datos. |
| `h_L` | Solo el servidor. | `loginKeyHash`. |

Un volcado de la base de datos no permite iniciar sesión (haría falta `K_L`,
que no está) ni probar contraseñas sin conocer también la pimienta; con la
pimienta, cada intento cuesta una evaluación de la KDF lenta.

### Parámetros de la KDF provisional

La función `KDF`, la sal, la pimienta, la comparación y la sal ficticia son
capa de seguridad del equipo, detrás del contrato `createLoginKeyService`
descrito en `server/src/infrastructure/security/README.md` y fijado por los
tests de contrato de `server/test/login-key-service.contract.js`. La
implementación provisional usa `scrypt` de `node:crypto`:

| Parámetro | Valor | Justificación |
|---|---|---|
| KDF | `scrypt` | Nativo en Node, sin compilar nada en Windows ni Linux. Las notas admiten scrypt, bcrypt o Argon2; el equipo elige la definitiva. |
| `N`, `r`, `p` | `2^15`, `8`, `1` | Unas decenas de milisegundos y 32 MiB por hash: lento para un atacante, imperceptible para un usuario. El equipo mide y ajusta. |
| Salida | 32 bytes | Un hash de 256 bits. |
| Entrada | bytes de `K_L` ‖ bytes UTF-8 de la pimienta | Como en las notas: la pimienta entra en el cálculo, no se guarda. |
| `sal` | 16 bytes de `randomBytes` | Distinta por usuario: dos usuarios con la misma contraseña tienen `h_L` distintos. |
| `sal_falsa` | `HMAC-SHA-256(pimienta, email)` truncado a 16 bytes | Estable entre peticiones, así un email inexistente no se distingue de uno real ni por tiempo ni por repetición. |
| Pimienta | `LOGIN_PEPPER` ≥ 16 caracteres; ausente → pimienta de desarrollo con aviso | Una pimienta aleatoria por proceso (como `JWT_SECRET`) invalidaría todos los hashes en cada reinicio. |

La semilla deriva `K_L` con el mismo `derivarClaves` del navegador y calcula
`h_L` con el mismo servicio y la misma regla de pimienta (`loadConfig`), de
modo que los usuarios de demostración inician sesión si la semilla y el
servidor se arrancan con la misma `LOGIN_PEPPER`. El script
`scripts/derivar-clave-login.mjs` imprime `base64(K_L)` para probar con
`curl` y para que el equipo compare su SHA3 con el del navegador.

### Lo que este paso no protege

- **`K_L` se puede reutilizar.** Quien capture `K_L` (rompiendo TLS o con
  acceso al navegador) inicia sesión sin conocer la contraseña, aunque no
  puede abrir `c_kU`. La mejora es el reto-respuesta firmado con `k_U`.
- **`H(pw)` sigue sin sal y sin ser lento en el cliente.** Dos usuarios con la
  misma contraseña tienen la misma `K_L` y la misma `K_D`; en el servidor la
  sal hace que `h_L` difiera, pero para `K_D` queda pendiente `H(pw ‖ email)`
  o una KDF lenta en el navegador.
- **La pimienta de desarrollo es pública.** Sin `LOGIN_PEPPER` está en el
  código y no aporta secreto; en una instalación real es obligatoria. Rotarla
  invalida todos los hashes.
- **Sin límite de intentos.** La KDF lenta encarece la fuerza bruta en línea,
  pero no la impide.
- **Las claves del usuario todavía no se usan en el login.** El servidor no
  devuelve `VI` ni `c_kU` y el navegador no abre `k_U`; es el siguiente paso.
  *(Resuelto en el paso 9.)*
- **Los usuarios creados antes de este paso no pueden iniciar sesión.** No
  se pueden migrar, porque el servidor no debe calcular `K_L`; se vuelven a
  crear.

## Apertura de la clave privada en el login (paso 9)

### Qué añade

El paso 8 dejaba `K_D` en memoria del navegador sin usarla. En este paso el
servidor devuelve en el login el material de claves del usuario que guarda
desde el paso 7 (`K_U`, `VI`, `c_kU`) y el navegador recupera su clave
privada: `k_U = D_K_D(c_kU)`. Es la segunda mitad del diagrama
`docs/diagrama-secuencia-login.md`, que queda implantado. El esquema de
`USER`, la semilla, el alta y el servicio de clave de login no cambian.

### Flujo del login (continuación del paso 8)

Los pasos 1 a 3 son los del paso 8. Después:

4. Con la clave de login verificada, `auth-service.login` devuelve
   `{ token, user, keys }`, donde `keys = toUserKeys(user)` son `publicKey`,
   `privateKeyIv` y `encryptedPrivateKey` tal como están en `USER` (base64),
   o `null` si falta alguno. Es la única salida de esos tres valores: la API
   de administración sigue sin devolverlos. `loginKeySalt` y `loginKeyHash`
   no salen nunca.
5. En el navegador (`auth.js`), con `K_D` todavía en memoria:
   - `abrirClavePrivadaConKD(K_D, { encryptedPrivateKey, privateKeyIv })`:
     AES-128-CBC inverso sobre `c_kU` y después importación del PKCS#8 como
     `CryptoKey` RSA-OAEP **no exportable** con uso `decrypt`. Si `K_D` no es
     la correcta falla el relleno PKCS#7 o la estructura PKCS#8.
   - `importarClavePublica(publicKey)` → `K_U` como `CryptoKey` con uso
     `encrypt`.
   - `comprobarParDeClaves(K_U, k_U)`: `r` de 32 bytes aleatorios,
     `D_k_U(E_K_U(r)) = r`. Cierra dos casos que el descifrado solo no cubre:
     un `c_kU` que «se abre por casualidad» con una `K_D` equivocada (relleno
     válido, improbable pero posible) y un servidor que mezcle las claves de
     dos usuarios.
   - Si todo va bien, guarda el token y `{ K_U, k_U }` en `session.js`.
   - En cualquier otro caso (`keys` nulo, descifrado fallido o par que no se
     corresponde), descarta el token sin usarlo y muestra
     `No se ha podido abrir tu clave privada. Vuelve a intentarlo.`. No hay
     nada que invalidar en el servidor: las sesiones no tienen estado.
   - `K_D` se borra siempre, en un `finally`.
6. La vista de sesión muestra la fila «Clave privada: Abierta en este
   navegador». Cerrar sesión o recibir un `401` en la sección privada suelta
   el token y las dos `CryptoKey`; al recargar la página se pierden igual.

### Quién conoce cada dato

| Dato | Quién lo conoce | Dónde se guarda |
|---|---|---|
| `K_D` | Solo el navegador, desde `derivarClaves` hasta que `k_U` está abierta y comprobada. | En ningún sitio. |
| `K_U`, `VI`, `c_kU` | El servidor (los guarda) y el navegador del propio usuario (los recibe en el login). | `USER`. |
| `k_U` | Solo el navegador, como `CryptoKey` no exportable, mientras dura la sesión. | En ningún sitio. |
| `r` | Solo el navegador, un instante. | En ningún sitio. |

Un volcado de la base de datos contiene `c_kU`, pero abrirlo exige `K_D`, que
solo se obtiene de la contraseña, que el servidor nunca ve. Una `CryptoKey`
no exportable no se puede leer desde JavaScript: solo se puede usar para
descifrar mientras exista la referencia.

### Lo que este paso no protege

- **`c_kU` no tiene integridad.** CBC no detecta manipulaciones. Un servidor
  malicioso puede devolver un `c_kU` alterado; lo peor que consigue es que la
  apertura falle o que la comprobación del par devuelva `false`. Pero si
  cambia también `K_U`, el usuario queda con un par que el servidor conoce.
  La defensa es firmar `K_U` (firma de claves públicas, prevista en el
  enunciado) y, para `c_kU`, AES-GCM o un MAC. *(La firma de `K_U` está
  resuelta en el paso 11 para quien usa la clave de otro usuario. La
  integridad de `c_kU` sigue pendiente.)*
- **`k_U` está expuesta mientras dura la sesión.** Una extensión maliciosa o
  un XSS pueden descifrar con ella, aunque no exportarla. No hay CSP todavía.
- **`k_U` todavía no se usa.** Las tarjetas siguen en claro: cifrarlas con una
  clave AES por tarjeta envuelta con `K_U` es el siguiente paso. *(Resuelto en
  el paso 10.)*
- **Un usuario sin claves no puede entrar.** Con `keys: null` el navegador no
  inicia la sesión aunque la clave de login sea correcta. No existe ninguno
  en la práctica (el alta exige las claves desde el paso 7).

## Tarjetas cifradas de extremo a extremo (paso 10)

### Qué añade

Las tarjetas dejan de existir en claro fuera del navegador. Antes de enviar
una tarjeta, el navegador genera una clave aleatoria para ella, cifra cada
valor con esa clave y envuelve la clave con la clave pública del usuario; el
servidor guarda y devuelve esos cifrados sin poder abrirlos, y es el
navegador quien, con la `k_U` que abrió en el paso 9, descifra la lista para
mostrar el número enmascarado y la caducidad. Es el diagrama
`docs/diagrama-secuencia-crear-tarjeta.md`, que queda implantado con dos
cambios respecto a la propuesta: AES-GCM con datos asociados en lugar de CBC
y clave de 256 bits. El módulo es `client/src/security/tarjetas-cifradas.js`;
como `claves-usuario.js`, corre igual en Node, y lo usan la semilla, los tests
del servidor y `scripts/cifrar-tarjeta.mjs`.

### Notación

| Símbolo | Significado |
|---|---|
| `id` | UUID v4 de la tarjeta, generado en el navegador antes de cifrar. |
| `m_num`, `m_cad`, `m_cvv` | Valores en claro: número, caducidad (`MM/AAAA`) y CVV. |
| `K_t` | Clave AES-256 aleatoria de la tarjeta (32 bytes de `getRandomValues`). |
| `VI_x` | Vector de inicialización de 12 bytes, aleatorio y distinto por valor y por cifrado. |
| `AAD_x` | Datos asociados de cada valor: `"<id>:<campo>"` en UTF-8 (`number`, `expiry` o `cvv`). Se autentican pero no se cifran ni viajan. |
| `c_x` | `c_x = E_K_t(m_x)` con AES-256-GCM, `VI_x` y `AAD_x`; incluye la etiqueta de 128 bits. |
| `w_U` | Clave de la tarjeta envuelta para el usuario U: `w_U = E_K_U(K_t)` con RSA-OAEP (SHA-256). 256 bytes con RSA de 2048. |

Antes de cifrar, los textos se llevan a tamaño fijo rellenando por la
izquierda con espacios: el número a 19 caracteres, el CVV a 4; la caducidad es
siempre `MM/AAAA`. Así `c_num`, `c_cad` y `c_cvv` miden siempre 35, 23 y 20
bytes, el tamaño del cifrado no revela si el número tiene 13 o 19 dígitos ni
si el CVV es de 4 (Amex), y el servidor puede exigir tamaños exactos.

### Flujo del alta

1. El panel valida el contenido (Luhn, caducidad, CVV) con
   `validation/card.js`. Es ya la única validación de contenido: el servidor
   no puede repetirla porque no ve los datos.
2. `cards.js` genera `id` con `crypto.randomUUID()` y llama a
   `cifrarTarjeta(K_U, { id, number, expiry, cvv })`:
   - `K_t ←` 32 bytes aleatorios, importados como `CryptoKey` AES-GCM **no
     exportable**. Los bytes en crudo se ponen a cero en cuanto se han
     envuelto para `K_U`, también si algo falla; los valores en claro, en
     cuanto se han cifrado o descifrado.
   - Para cada valor, `VI_x ←` 12 bytes aleatorios y
     `c_x = E_K_t(m_x)` con `AAD_x = "<id>:<campo>"`.
   - `w_U = E_K_U(K_t)` con `subtle.encrypt` y RSA-OAEP sobre los 32 bytes en
     crudo (no `wrapKey`: `K_U` y `k_U` se importaron con usos `encrypt` y
     `decrypt`, y así `K_t` puede ser no exportable).
3. `POST /api/private/cards` con
   `{ id, number: { iv, ciphertext }, expiry: {…}, cvv: {…}, wrappedKey }`,
   todo en base64. Los nombres de los campos viajan en claro; los valores,
   cifrados. Nunca viajan `m_x` ni `K_t`.
4. `card-request.js` valida solo la **estructura**: `id` es un UUID v4 en
   minúsculas, cada `iv` mide 12 bytes, los `ciphertext` miden 35, 23 y 20,
   `wrappedKey` mide 256 y no sobra ningún campo. Si no, `400`.
5. El repositorio inserta en una transacción la fila de `CARD` con el `id`
   del navegador y los pares `*Iv`/`*Ciphertext`, y la de `USER_CARD` con
   `isOwner = true` y `wrappedKey`. Si el `id` ya existe (de cualquier
   usuario), la clave primaria lo rechaza y la API responde `409`
   (`CardConflictError`), que el panel muestra tal cual: con UUID aleatorios
   no ocurre en la práctica, y un `id` repetido a propósito no sobrescribe
   nada.
6. `201` con la tarjeta tal como se ha guardado. El navegador la descifra
   igual que las del listado para construir el resumen.

### Listado y edición

- `GET /api/private/cards` devuelve, para cada tarjeta, los tres pares
  `{ iv, ciphertext }`, `wrappedKey` y `createdAt`. `toEncryptedCard`
  sustituye a `toMaskedCard`: el servidor ya no puede calcular `last4`.
- En el navegador, `descifrarTarjeta(k_U, tarjeta)` hace
  `K_t = D_k_U(w_U)` y `m_x = D_K_t(c_x)` con el `VI_x` y el `AAD_x` de cada
  valor, quita el relleno y devuelve los tres valores. `cards.js` se queda
  solo con el resumen (`last4`, mes, año, `wrappedKey` y los cifrados, por si
  hay que editar) y descarta el número completo y el CVV. Nada descifrado va a
  la consola ni al almacenamiento del navegador.
- Si algo falla (otra `k_U`, un byte alterado en `c_x` o en `VI_x`, un valor
  copiado de otra tarjeta o de otro campo, un `w_U` manipulado), GCM o OAEP
  lanzan y el módulo lo convierte en `TarjetaCifradaError`; el panel muestra
  la fila «Tarjeta dañada: no se ha podido descifrar.», sin «Editar» y con
  «Eliminar», y las demás tarjetas se ven con normalidad.
- Editar reutiliza `K_t`: `abrirClaveTarjeta(k_U, w_U)` y
  `cifrarValores(K_t, id, cambios)` cifran **solo los valores modificados**
  con vectores nuevos, y `PATCH` los envía. `wrappedKey` no cambia y el
  servidor lo rechaza en el cuerpo. El `PATCH` parcial del paso 5 sigue
  existiendo porque cada valor tiene su propio cifrado.
- Borrar no cambia: el servidor elimina la fila, cifrada o no.

### Quién conoce cada dato

| Dato | Quién lo conoce | Dónde se guarda |
|---|---|---|
| `m_num`, `m_cad`, `m_cvv` | Solo el navegador, mientras cifra o calcula el resumen. | En ningún sitio. |
| `K_t` | Solo el navegador, como `CryptoKey` no exportable, mientras cifra o descifra esa tarjeta. | Solo envuelta, como `w_U`. |
| `VI_x`, `c_x` | El servidor y el navegador. | `CARD`. Sin `K_t` no se abren. |
| `w_U` | El servidor y el navegador. | `USER_CARD`, en la fila del propietario. Sin `k_U` no se abre. |
| `id` | Todos. | `CARD.id`; forma parte de `AAD_x`. |
| `k_U` | Solo el navegador del usuario, durante la sesión (paso 9). | Cifrada como `c_kU` en `USER`. |

Un volcado de `app.sqlite` contiene `c_x`, `w_U` y `c_kU`, y para abrir
cualquiera de ellos hace falta una cadena que empieza en la contraseña del
usuario, que el servidor nunca ve: `pw → K_D → k_U → K_t → m_x`.

### Semilla, migración y pruebas

La migración `20261110180000_encrypt_card_columns.cjs` **vacía `USER_CARD` y
`CARD`** antes de cambiar las columnas: cifrar las tarjetas en claro desde el
servidor contradiría el modelo (el servidor tendría que leerlas) y las únicas
que existen son las de la semilla, así que hay que volver a sembrar. La semilla cifra la tarjeta de prueba del empleado
con `cifrarTarjeta` y la clave pública recién generada; el test de la
migración comprueba que esa tarjeta se descifra con la `k_U` del empleado
abierta con `demo1234`. Los tests del servidor usan cuerpos cifrados reales
(`encryptedTestCard` en `server/test/helpers.js`), comprueban que ninguna
respuesta ni ninguna fila contiene un valor en claro y que un `id` repetido,
también de otro usuario, da `409`. Los del módulo
(`tarjetas-cifradas.test.js`) cubren los tamaños fijos, que dos cifrados de
la misma tarjeta son distintos y que cualquier manipulación falla.

### Lo que este paso no protege

- **El servidor puede borrar, duplicar o reordenar tarjetas** sin que el
  navegador lo note: GCM protege cada valor y su pertenencia a una tarjeta y
  un campo, no el conjunto de tarjetas de un usuario.
- **`k_U` y `K_t` están expuestas a un XSS** mientras dura la sesión: un
  script inyectado puede descifrar con ellas aunque no exportarlas. Sigue sin
  haber CSP.
- **`c_kU` y `K_U` no tienen integridad ni firma** (paso 9). Un servidor que
  sustituya el par de claves de un usuario leería las tarjetas que ese usuario
  cifrase desde entonces; las anteriores seguirían cerradas. La firma de `K_U`
  llegó en el paso 11; `c_kU` sigue sin integridad.
- **Se sigue guardando el CVV**, cifrado, porque lo exige la práctica (paso
  4). Cifrado o no, PCI DSS lo prohíbe.
- **Nada de esto se comparte todavía.** `w_U` solo existe para el
  propietario; compartir y rotar `K_t` son la fase 2.
- **La tarjeta no se puede recuperar si el usuario pierde `k_U`** (por
  ejemplo, si se regenera su par de claves): no hay copia de `K_t` fuera de
  `w_U`.
- **El servidor puede devolver una versión anterior de un valor editado.**
  Si guarda el `{ iv, ciphertext }` antiguo de un campo, su etiqueta GCM sigue
  siendo válida, porque el AAD no cambia. No hay fuga, pero el usuario vería
  el valor antiguo. Detectarlo exige un contador de versión firmado.
- **`w_U` no lleva etiqueta OAEP**, a diferencia de `K_G` (paso 13). Es un
  riesgo aceptado: la etiqueta de grupo ya impide confundir una envoltura con
  otra, y añadirla aquí obligaría a volver a envolver todas las tarjetas.
  Condición: todo uso nuevo de `K_U` (como `K_C` en el paso 15) lleva su
  propia etiqueta.

La revisión criptográfica de este paso, con sus hallazgos y correcciones, está
en [revisiones/paso-10-revision-criptografica.md](../revisiones/paso-10-revision-criptografica.md).

## Certificación de claves públicas (paso 11)

Primer paso del [roadmap de tarjetas de grupo](../roadmap-tarjetas-grupo.md).
Diagramas en
[diagrama-secuencia-certificacion-claves.md](../diagrama-secuencia-certificacion-claves.md);
código comentado en
[codigo-explicado/paso-11-certificacion-claves.md](../codigo-explicado/paso-11-certificacion-claves.md).

### Qué añade

- Un **par de firma del servidor** `(K_S, k_S)`, ECDSA P-256. `k_S` está en
  `server/keys/firma-privada.pem` (fuera de git, permisos `600`, sin valor
  por defecto). `K_S` va incluida en el código del cliente al compilar.
- El **certificado** `σ_U` de la clave pública de cada usuario, firmado en el
  alta dentro de la misma transacción y guardado en `USER.publicKeyCertificate`.
- La ruta `GET /api/private/admin/public-keys?ids=…`, solo para
  administradores, que devuelve `{ id, email, publicKey, certificate }`.
- La verificación en el navegador, `verificarClavePublica`, que solo devuelve
  `K_U` si el certificado es válido.

### Notación

```
(K_S, k_S)   par de firma ECDSA P-256 del servidor
K_U          clave pública RSA-OAEP del usuario U (paso 7), SPKI en base64
M_U        = UTF-8( JSON.stringify(["pi-tarjetas/clave-publica/v1", id_U, email_U, K_U]) )
σ_U        = Sig_kS(M_U)                     ECDSA, SHA-256, r ‖ s (64 bytes)
Ver_KS(M_U, σ_U) ∈ {válida, no válida}

Sig_kS(M):  e = SHA-256(M);  k ← [1, n−1] aleatorio;  (x, y) = k·G
            r = x mod n;  s = k⁻¹(e + r·k_S) mod n;  σ = r ‖ s
Ver_KS(M, σ): e = SHA-256(M);  w = s⁻¹ mod n
            (x, y) = (e·w)·G + (r·w)·K_S;  válida ⇔ x mod n = r
```

`G` es el punto generador de P-256 y `n` su orden, un primo de 256 bits.

### Flujo

1. **Alta.** El servidor inserta el usuario, obtiene `id_U`, calcula
   `σ_U = Sig_kS(M_U)` y lo guarda, todo en la misma transacción. Si la firma
   falla, no queda ningún usuario.
2. **Consulta.** El administrador pide `GET /public-keys?ids=…` y recibe
   `id`, `email`, `K_U` y `σ_U`.
3. **Verificación.** El navegador reconstruye `M_U` con lo recibido y
   comprueba `Ver_KS(M_U, σ_U)`. Solo si es válida importa `K_U`, como
   RSA-OAEP y solo para cifrar, y exige que tenga al menos 2048 bits. Si no, lanza `CertificadoError` y la clave no
   se usa.

### Justificación de los algoritmos

- **Firma digital, no MAC.** La autenticidad de `K_U` tiene que poder
  comprobarse en el navegador sin darle una clave que permita fabricar
  certificados. Con HMAC la clave que verifica es la misma que firma.
- **ECDSA P-256.** Da 128 bits de seguridad con firmas de 64 bytes. Para el
  mismo nivel, RSA necesitaría un módulo de 3072 bits y firmas de 384 bytes.
  Web Crypto lo soporta en todos los navegadores, a diferencia de Ed25519. Y
  es la curva de ES256, la que usará la firma asimétrica del JWT.
- **SHA-256.** Su resistencia a colisiones, 128 bits, iguala a la de la
  curva. Un resumen mayor no aporta nada.
- **Formato IEEE P1363 (`r ‖ s`).** Es el único que acepta Web Crypto. El
  servidor lo fija con `dsaEncoding: 'ieee-p1363'`.
- **Mensaje JSON con etiqueta.** El array JSON delimita cada campo, así que un
  email con separadores no puede confundir un mensaje con otro. `id` y
  `email` atan la clave a un usuario. La etiqueta separa los dominios de
  firma, de modo que una firma de `k_S` para el JWT no vale como certificado.

La comparación completa con Ed25519 y RSA-PSS está en el diseño del cambio
(`openspec/changes/archive/2026-11-24-paso-11-certificacion-claves-publicas/design.md`, D1).

### Quién conoce cada dato

| Dato | Navegador | Servidor | Base de datos |
|---|---|---|---|
| `k_S` | No | Sí, en memoria y en `server/keys/` | No |
| `K_S` | Sí, dentro del código | Sí | No |
| `K_U`, `σ_U` | Los recibe | Sí | Sí, `USER.publicKey` y `USER.publicKeyCertificate` |

### Pruebas

Los tests cubren:

- Una clave sustituida en la base de datos se detecta.
- El certificado de otro usuario no vale, ni con email o id cambiados.
- Un certificado con un byte alterado no verifica.
- Una firma de `k_S` sin la etiqueta no vale.
- Una firma de otra clave no vale.
- El formato DER se rechaza.
- La ruta responde `401`, `403` y `400`, y su respuesta no contiene sal, hash
  ni `c_kU`.
- El alta es atómica.
- La migración y la semilla certifican.
- Una `K_U` certificada de menos de 2048 bits se rechaza.
- La firma maleable `(r, n − s)` solo vale para el mismo `M_U`.

Además hay un test cruzado: una firma hecha en Node se verifica en Web Crypto,
y los dos lados construyen el mismo `M_U`. La revisión criptográfica de
este paso, con sus evidencias y hallazgos, está en
[revisiones/paso-11-revision-criptografica.md](../revisiones/paso-11-revision-criptografica.md).
Ver también la tabla del
[código explicado](../codigo-explicado/paso-11-certificacion-claves.md#9-tests-de-seguridad).

### Lo que este paso no protege

- **Un servidor comprometido.** Quien tenga `k_S`, o controle el código que se
  sirve al navegador y por tanto `K_S`, puede certificar claves falsas.
- **La confianza en el primer uso.** El servidor certifica la clave que
  recibe en el alta. Si ya estaba comprometido entonces, el certificado no
  ayuda.
- **El propio usuario no verifica su certificado** en el login. No le hace
  falta para sus tarjetas, porque usa su par abierto con `K_D`, pero sería una
  comprobación más.
- **No hay revocación.** Si se regenera `k_S`, hay que volver a certificar a
  todos (`scripts/certificar-usuarios.mjs --todos`).

## Grupos de usuarios (paso 12)

Segundo paso del [roadmap de tarjetas de grupo](../roadmap-tarjetas-grupo.md).
Diagramas en [diagrama-secuencia-grupos.md](../diagrama-secuencia-grupos.md);
código comentado en
[codigo-explicado/paso-12-grupos.md](../codigo-explicado/paso-12-grupos.md).

### Qué añade

- Tablas `USER_GROUP` (`id`, `name`, `createdBy`, `keyVersion = 1`,
  `createdAt`) y `GROUP_MEMBER` (`groupId`, `userId`, `createdAt`), con
  `CASCADE` desde el grupo y `RESTRICT` sobre el usuario.
- Rutas de administración `POST`, `GET` y `DELETE /api/private/admin/groups`
  y la ruta de miembro `GET /api/private/groups`.
- En el cliente, la sección «Grupos» del panel de administración y el panel
  «Mis grupos» para todos.
- `DELETE /api/private/admin/users/:id` responde `409` si el usuario
  pertenece a algún grupo.

### Modelo

Un grupo lo crea un administrador, que es siempre miembro y no se repite
aunque se incluya a sí mismo. Hace falta al menos otro miembro y, como mucho,
50 en total. Todos los miembros tienen que existir y tener **clave pública
certificada** (paso 11): es lo que el paso 13 necesitará para envolverles la
clave de grupo `K_G`. La comprobación se hace dentro de la transacción del
alta, así que un alta fallida no deja nada guardado.

Añadir o quitar miembros de un grupo existente no está en este paso: exige
rotar `K_G` y es el paso 16.

### Autorización

| Ruta | Quién | Qué ve o hace |
|---|---|---|
| `POST /admin/groups` | Administrador | Crea un grupo del que es creador y miembro. |
| `GET /admin/groups` | Administrador | Solo los grupos que ha creado. |
| `DELETE /admin/groups/:id` | Administrador creador | Borra su grupo; para cualquier otro, `404`. |
| `GET /groups` | Cualquier usuario autenticado | Solo los grupos de los que es miembro. |

Se aplican tres controles, en este orden:

1. El token (`401`).
2. El rol de administrador, que se comprueba también en la base de datos en
   cada petición (`403`).
3. La propiedad del grupo, dentro de la misma consulta:
   `DELETE … WHERE id = ? AND createdBy = ?`.

El usuario sale siempre del token, nunca de la petición. Un grupo ajeno y uno
inexistente dan el mismo `404`, así que un administrador no puede averiguar
qué grupos existen.

### Qué ve cada uno

- **El administrador creador:** `{ id, name, keyVersion, createdAt, members }`.
- **Un miembro:** `{ id, name, createdBy: { id, name }, members }`.
- **Cada miembro de la lista:** solo `{ id, name, email }`. Nunca el rol, las
  claves públicas, los certificados, la sal ni el hash.

Un miembro ve el nombre y el email de los demás porque comparten tarjetas y
contrato. Es la única exposición nueva, y es intencionada.

### Eliminación de usuarios

Un usuario que pertenece a un grupo, como miembro o como creador, no se puede
borrar (`409`). La comprobación va dentro de la transacción del borrado, y la
clave foránea con `RESTRICT` la respalda en la base de datos.

No se le saca del grupo automáticamente. A partir del paso 13 conocerá `K_G`,
y sacarlo sin rotar la clave dejaría a un antiguo miembro con una clave
válida.

### Por qué este paso no usa criptografía

- **La pertenencia** (quién está en cada grupo) tiene que estar en claro: el
  servidor la usa para autorizar. Si estuviera cifrada, no podría aplicar las
  reglas anteriores.
- **El nombre del grupo** es una etiqueta organizativa, como el nombre de un
  usuario. Cifrarlo con `K_G` obligaría al administrador a abrir cada `K_G`
  solo para ver su lista de grupos. El manual advierte de no poner datos
  sensibles en él.
- **Los datos confidenciales** (`K_G`, las tarjetas y el contrato) se cifran
  a partir del paso 13 (ver [Clave de grupo](#clave-de-grupo-paso-13)).

### Pruebas

- **Servidor:** 325 tests en verde.
  - Validación: `group-request.test.js`, con campos desconocidos, tipos,
    longitudes, repetidos y 50 ids.
  - Repositorio y transacción: `group-repository.test.js`, `RESTRICT` y
    `CASCADE` en `database.test.js`, servicio en `group-service.test.js`.
  - HTTP: `groups.test.js`, con `401`, `403`, `404` cruzado, aislamiento entre
    dos administradores y entre miembros y no miembros, y sin fugas de datos.
  - El `409` al borrar a un miembro.
- **Cliente:** `client/src/api/groups.test.js` (`401`, `403`, mensajes del
  servidor y ruta codificada), 58 tests en verde.
- **Prueba contra el servidor real** con la base de datos de desarrollo
  migrada: respondió `201`, `400`, `403`, `401`, `200`, `404`, `409` y `204`.
  La salida está en el código explicado.

### Lo que este paso no protege

- **El nombre del grupo y la pertenencia van en claro** en la base de datos.
  Quien lea `app.sqlite` sabe quién está con quién.
- **Un servidor comprometido** puede inventar grupos o pertenencias. A partir
  del paso 13, sin la `K_G` envuelta para él, un miembro inventado no podrá
  leer nada.
- **Los miembros no se pueden cambiar** hasta el paso 16. Para cambiarlos hay
  que borrar el grupo y crearlo de nuevo.
- **El panel no indica qué usuarios tienen clave certificada.** En este paso,
  si se marcaba a uno sin certificado, el alta fallaba con un mensaje que no
  decía cuál. Desde el paso 13 el navegador verifica cada certificado antes de
  enviar y nombra al miembro que falla.

## Clave de grupo (paso 13)

Tercer paso del [roadmap de tarjetas de grupo](../roadmap-tarjetas-grupo.md).
Diagramas en
[diagrama-secuencia-clave-grupo.md](../diagrama-secuencia-clave-grupo.md);
código comentado en
[codigo-explicado/paso-13-clave-grupo.md](../codigo-explicado/paso-13-clave-grupo.md);
revisión criptográfica en
[revisiones/paso-13-revision-criptografica.md](../revisiones/paso-13-revision-criptografica.md).

### Qué añade

- Cada grupo tiene una **clave de grupo `K_G`** que solo conocen sus
  miembros. El navegador del administrador la genera al crear el grupo y la
  envuelve con la clave pública **certificada** de cada miembro, él incluido.
- El servidor guarda una envoltura por miembro en `GROUP_MEMBER`
  (`wrappedGroupKey`, `keyVersion`) y **no puede abrir ninguna**.
- `GET /api/private/groups` devuelve a cada miembro **su** envoltura. Su
  navegador la abre con `k_U` al iniciar sesión y guarda `K_G` en memoria.
- **Cambio incompatible:** el alta pasa de `{ name, memberIds }` a
  `{ name, members: [{ id, wrappedKey }] }`, con el creador incluido.
- `K_G` todavía no cifra nada en este paso. La usan las tarjetas del grupo
  (paso 14) y la usará el contrato (paso 15).

### Notación

```
K_G     ← {0,1}^256                         clave de grupo, AES-256, crypto.getRandomValues
v       = keyVersion = 1                    versión de K_G (subirá al rotar, paso 16)
L_v     = UTF-8("pi-tarjetas/clave-grupo/v1:v" ‖ v)     etiqueta OAEP
w_G,U   = RSA-OAEP-SHA256(K_U, K_G, label = L_v)        K_G envuelta para el miembro U
K_G     = RSA-OAEP-SHA256⁻¹(k_U, w_G,U, label = L_v)    en el navegador de U
```

`K_U` y `k_U` son el par RSA de 2048 bits del paso 7; `K_U` está certificada
con `σ_U` desde el paso 11. `|w_G,U|` es igual al tamaño del módulo de `K_U`:
256 bytes.

### Flujo

1. **Claves certificadas.** El administrador marca a los miembros. Su
   navegador pide `GET /admin/public-keys` para todos ellos y para sí mismo, y
   comprueba `Ver_KS(M_U, σ_U)` de cada uno (paso 11). Si a alguno le falta la
   clave o el certificado no verifica, muestra «La clave de <nombre> no está
   certificada por el servidor» y **no genera nada**.
2. **Generar y envolver.** Genera `K_G`, calcula `w_G,U` para cada miembro y
   sobrescribe los bytes de `K_G` con ceros, también si algo falla.
3. **Alta.** Envía `{ name, members: [{ id, wrappedKey }] }`. El servidor
   valida la forma (2 a 50 miembros, creador incluido, base64 estricto de 256
   a 512 bytes) y, en una transacción, que cada miembro tiene clave
   certificada y que cada `w_G,U` mide exactamente el módulo de su `K_U`.
   Guarda el grupo y todas las envolturas, o nada.
4. **Apertura.** Tras el login, «Mis grupos» recibe `{ keyVersion,
   wrappedKey }` de cada grupo, calcula `K_G = RSA-OAEP⁻¹(k_U, w_G,U, L_v)`,
   comprueba que mide 32 bytes y la importa como `CryptoKey` AES-GCM **no
   exportable** con usos `wrapKey` y `unwrapKey`. Indica por grupo si se ha
   abierto. Si la sesión se cierra mientras tanto, no guarda nada.
5. **Cierre de sesión.** `clearSession()` descarta todas las `K_G`.

### Justificación de los algoritmos

- **Una clave por grupo** (decisión D1 del roadmap). Cada tarjeta o contrato
  se cifra una vez y se envuelve con `K_G`. Un miembro nuevo cuesta una sola
  envoltura de `K_G`, no una por tarjeta.
- **`K_G` AES-256 aleatoria.** Se genera con el generador criptográfico del
  navegador, no a partir de una contraseña, así que no se puede adivinar con
  un diccionario. 256 bits dan margen para una clave de larga vida, también
  frente a Grover, y coinciden con `K_t` del paso 10.
- **RSA-OAEP con SHA-256 para envolver.** Reutiliza el par RSA certificado
  que cada usuario ya tiene. OAEP es el relleno seguro para cifrar con RSA:
  PKCS#1 v1.5 es vulnerable a los ataques de oráculo de Bleichenbacher.
  ECIES o un KEM híbrido exigirían un segundo par por usuario y su propio
  certificado.
- **Etiqueta OAEP `L_v`.** Entra en el relleno: si no coincide al abrir, el
  descifrado falla. Separa dominios: una envoltura de grupo no se abre como
  la clave de una tarjeta (paso 10, sin etiqueta), y viceversa, aunque usen la
  misma `K_U`. Además fija la versión, que el paso 16 necesitará al rotar.
- **Solo claves certificadas.** Sin la verificación de `σ_U`, un servidor que
  cambiara `K_U` por la suya recibiría `K_G` envuelta para él.
- **`CryptoKey` no exportable, solo para envolver.** Un script de la página
  no puede extraer los bytes de `K_G`, y `K_G` no sirve para cifrar datos
  directamente: es mínimo privilegio, porque solo debe envolver `K_t` y `K_C`.
  Por eso se elige AES-GCM (cifrado autenticado) como algoritmo de la clave.

Las alternativas descartadas, con su motivo, están en el diseño del cambio
(`openspec/changes/paso-13-clave-grupo/design.md`, D1).

### Quién conoce cada dato

| Dato | Navegador del administrador | Navegador del miembro | Servidor y base de datos |
|---|---|---|---|
| `K_G` | Solo mientras crea el grupo; después la abre como miembro | Sí, en memoria, no exportable | **No** |
| `w_G,U` | La calcula | Recibe solo la suya | Las guarda todas |
| `K_U` de cada miembro | La recibe y verifica | No | Sí (pública) |
| `k_U` | La suya | La suya | Cifrada con `K_D`; no la puede abrir |
| `keyVersion`, pertenencia, nombre | Sí | Sí | Sí, en claro |

### Migración

La migración vuelve a crear `GROUP_MEMBER` con las dos columnas nuevas
obligatorias, manteniendo claves foráneas, clave primaria e índice. **Se
niega a aplicarse si quedan grupos del paso 12**, porque no tienen `K_G` y
solo el navegador de su administrador podría generarla. Hay que borrarlos
desde el panel, migrar y crearlos de nuevo. No los borra ella misma: borrar
datos en una migración sin avisar es peor que pedir un paso manual.

### Pruebas

- **Cliente:** 79 tests en verde.
  - `claves-grupo.test.js`: una envoltura de 256 bytes por miembro, la misma
    `K_G` para todos, distinta en cada grupo, no exportable y solo para
    envolver. No se abre con otra `k_U`, otra versión, sin etiqueta ni con
    una envoltura alterada. Una clave de tarjeta no se abre como `K_G`. Una
    clave sin certificado o sustituida no recibe nada. Los bytes se borran si
    algo falla.
  - `group-keys.test.js`: ninguna `K_G` queda en la sesión si se cierra
    mientras se abren.
  - `session.test.js` y `groups.test.js`.
- **Servidor:** 337 tests en verde. La validación del cuerpo
  (`group-request.test.js`), el tamaño frente al módulo y la transacción
  (`group-repository.test.js`), la migración (`database.test.js`) y, por
  HTTP, que cada miembro recibe solo su envoltura y que el alta y la lista de
  administración no devuelven ninguna (`groups.test.js`).
- **Prueba contra el servidor real:** alta `201`, cuerpo antiguo `400`,
  envoltura de 384 bytes `400`; el empleado y el administrador abren la misma
  `K_G` con su contraseña, y con la etiqueta de otra versión no se abre. La
  salida está en el código explicado y en
  [criptografia-implementada.md](../criptografia-implementada.md).

### Lo que este paso no protege

- **Un administrador malicioso** puede enviar a un miembro una envoltura
  inservible. El servidor no puede comprobar el contenido, solo el tamaño. El
  miembro lo ve («No se ha podido abrir la clave de este grupo»), pero no
  puede probar quién fue.
- **Un servidor malicioso** puede dar a un usuario la envoltura de otro de
  sus grupos, porque `L_v` no incluye el id del grupo (el id se asigna
  después de envolver). Solo reetiquetaría datos que ese usuario ya puede
  leer. También puede dejar de entregar una envoltura.
- **Quien controle el código** que el servidor sirve al navegador controla
  `K_S` y la generación de `K_G`. Es el mismo límite que el paso 11.
- **Un miembro conoce `K_G`** y la podría filtrar. Sacarlo de verdad exige
  rotar `K_G`, que es el paso 16.
- **Borrar `K_G` de la memoria** con `fill(0)` es un esfuerzo razonable, no
  una garantía: el motor de JavaScript puede haber copiado los bytes.

## Tarjetas de grupo (paso 14)

Cuarto paso del [roadmap de tarjetas de grupo](../roadmap-tarjetas-grupo.md).
Diagramas en
[diagrama-secuencia-tarjeta-grupo.md](../diagrama-secuencia-tarjeta-grupo.md);
código comentado en
[codigo-explicado/paso-14-tarjetas-grupo.md](../codigo-explicado/paso-14-tarjetas-grupo.md);
revisión criptográfica en
[revisiones/paso-14-revision-criptografica.md](../revisiones/paso-14-revision-criptografica.md).

### Qué añade

- **Tarjetas de grupo.** El administrador que creó un grupo puede guardar en
  él una tarjeta. Se cifra igual que una personal (paso 10), pero su clave
  `K_t` se envuelve con la clave de grupo `K_G` (paso 13) y no con la clave
  pública de un usuario.
- Todos los miembros la ven en «Mis tarjetas», con la etiqueta «Grupo:
  <nombre>», y la descifran en su navegador. Solo el creador del grupo la
  modifica o la borra.
- Tabla nueva `GROUP_CARD` (grupo, `w_t,G`, su VI y la versión de `K_G`). Los
  valores cifrados siguen en `CARD`.
- Rutas nuevas `POST`, `PATCH` y `DELETE /api/private/admin/groups/:groupId/cards`;
  `GET /api/private/cards` añade `groupCards`.
- **Vista en claro.** «Ver datos» muestra el número completo, la caducidad y
  el CVV de una tarjeta (personal o de grupo) durante 30 segundos.
- La semilla crea el grupo «Viajes de empresa» (administrador y empleado) con
  una tarjeta grupal de prueba.

### Notación

```
K_t     ← {0,1}^256                                 clave de la tarjeta (paso 10)
c_x     = AES-256-GCM(K_t, VI_x, m_x, "<id>:<campo>")   valores, sin cambios
VI_w    ← {0,1}^96                                  VI de la envoltura
AAD_w   = UTF-8("tarjeta:" ‖ id ‖ ":v" ‖ v)          v = keyVersion de K_G
w_t,G   = AES-256-GCM(K_G, VI_w, K_t, AAD_w)        K_t envuelta con K_G: 32 + 16 = 48 bytes
K_t     = AES-256-GCM⁻¹(K_G, VI_w, w_t,G, AAD_w)    en el navegador de cada miembro
```

### Flujo

1. **Alta.** El administrador elige «Guardar en: <grupo>». Su navegador
   valida la tarjeta, genera `id` y `K_t`, cifra los tres valores como en el
   paso 10, genera `VI_w` y calcula `w_t,G` con `K_G`. Sobrescribe los bytes
   de `K_t` y envía `{ id, number, expiry, cvv, wrappedKey, wrappedKeyIv,
   keyVersion }`.
2. **Servidor.** Comprueba el token, el rol y la forma exacta del cuerpo
   (tamaños, UUID, versión entera, sin campos de más). En una transacción,
   comprueba que el grupo es de quien escribe y que `keyVersion` es la
   actual, e inserta en `CARD` y `GROUP_CARD`. Si algo falla, no guarda nada
   (`404` grupo ajeno, `409` versión o id repetido).
3. **Lectura.** Cada miembro recibe en `groupCards` las tarjetas de sus
   grupos. Su navegador abre `K_G` (una vez por sesión, compartida entre «Mis
   grupos» y «Mis tarjetas»), abre `K_t` con `unwrapKey` como clave no
   exportable y descifra el resumen (•••• últimos 4 y caducidad).
4. **Escritura de un miembro.** No ve «Editar» ni «Eliminar». Si lo intenta
   por la API, la ruta personal responde `403` y la de administración `403`
   (empleado) o `404` (otro administrador).
5. **Vista en claro.** «Ver datos» descifra en ese momento y muestra los datos
   de una sola tarjeta. Se ocultan a los 30 segundos, con «Ocultar», al
   editar, eliminar o ver otra, al ocultar la pestaña y al cerrar sesión.
6. **Borrado del grupo.** Borra sus tarjetas de `CARD` y `GROUP_CARD` en la
   misma transacción.

### Justificación de los algoritmos

- **`K_t` por tarjeta envuelta con `K_G`** (decisión D1 del roadmap). Un alta
  cuesta un cifrado AES, no un cifrado RSA por miembro. Cifrar los valores
  directamente con `K_G` obligaría a recifrar todas las tarjetas al rotar
  `K_G` (paso 16) y haría que `K_G` cifrase datos además de claves.
- **AES-256-GCM para la envoltura.** Es el uso que el paso 13 dejó a `K_G`
  (`wrapKey`/`unwrapKey`). Es cifrado autenticado: una envoltura cambiada no
  se abre. Se descarta AES-KW (RFC 3394), el algoritmo clásico para envolver
  claves, porque es determinista y **no admite datos asociados**: no podría
  atar la envoltura a su tarjeta ni a la versión.
- **VI aleatorio de 96 bits.** `K_G` cifra envolturas en navegadores
  distintos, sin contador compartido; un VI repetido con GCM rompe la
  confidencialidad y la integridad. Con VI aleatorios el riesgo es
  despreciable por debajo de 2³² envolturas por clave (NIST SP 800-38D), y
  un grupo hará unos pocos miles.
- **AAD `tarjeta:<id>:v<v>`.** El id impide que el servidor mueva una
  envoltura a otra tarjeta; la versión, que presente una envoltura de una
  `K_G` anterior tras la rotación; el prefijo separa este uso del del
  contrato (paso 15).
- **`K_t` no exportable en el miembro.** `unwrapKey` la crea directamente
  como `CryptoKey` no exportable. Solo el navegador del creador tiene los
  bytes de `K_t`, un momento, al crearla: `wrapKey` exige una copia
  exportable, que solo sirve para envolver, y los bytes se sobrescriben en un
  `finally`.

### Quién conoce cada dato

| Dato | Creador del grupo | Miembro | Servidor y base de datos |
|---|---|---|---|
| Número, caducidad, CVV | Sí | Sí, al descifrar | **No** (solo `c_x`) |
| `K_t` | Bytes un momento al crear; después `CryptoKey` no exportable | `CryptoKey` no exportable | **No** (solo `w_t,G`) |
| `K_G` | Sí, en memoria | Sí, en memoria | **No** |
| `w_t,G`, `VI_w`, `keyVersion` | Los calcula | Los recibe | Los guarda |
| A qué grupo pertenece la tarjeta | Sí | Sí | Sí, en claro (lo necesita para autorizar) |

### Vista en claro

- Los datos completos solo existen en el estado de React mientras se ven, y
  de una tarjeta a la vez. `revealCard` descifra en el momento; el listado
  sigue guardando solo los valores cifrados y el resumen.
- **30 segundos**: tiempo para teclear 16 dígitos y un CVV, y poco para una
  pantalla desatendida.
- **Sin rastro**: ni consola, ni `localStorage`/`sessionStorage`, ni URL, ni
  portapapeles (no hay botón de copiar, porque otras aplicaciones lo leen).
- Un contador de peticiones descarta los descifrados que terminan después de
  «Ocultar» o de pedir otra tarjeta. Lo encontró la autorrevisión.

### Pruebas

- **Cliente:** 108 tests en verde.
  - `tarjetas-cifradas.test.js` (12 nuevos): tamaños, AAD exacto, versión
    no válida sin generar nada, dos
    miembros descifran lo mismo, `K_t` no exportable, fallo con otro id,
    otra versión, otra `K_G`, un byte cambiado en la envoltura, su VI o un
    valor, tamaños incorrectos, una `w_U` del paso 10, y bytes de `K_t`
    borrados también si falla `wrapKey`.
  - `api/cards.test.js` (nuevo), `group-keys.test.js` y `session.test.js`:
    descifrado del listado, tarjetas dañadas sin `K_G`, alta sin datos en
    claro, carga de `K_G` única por sesión y descartada al cerrar.
- **Servidor:** 386 tests en verde. Validación (`group-card-request.test.js`),
  servicio y repositorio con creador, versión y transacción, migración, y 25
  escenarios HTTP en `group-cards.test.js` con la `K_G` real del grupo de la
  semilla: empleado `403`, grupo ajeno `404` aunque se sea miembro, `409` por
  versión y por id, `400` por cada forma no válida, `403`/`404` en las rutas
  personales y borrado del grupo con sus tarjetas.
- **Prueba contra el servidor real** (base de datos de desarrollo migrada,
  con copia previa): alta `201`; el empleado ve las dos tarjetas del grupo con
  `canManage: false` y las descifra; su `PATCH` personal `403` y su `POST` de
  administración `403`; versión forzada `409`; `CARD` y `GROUP_CARD` no
  contienen ningún número ni fecha en claro.

### Lo que este paso no protege

- **Un administrador malicioso** puede cifrar datos falsos: todos los
  miembros los descifrarán sin poder saber que son falsos. Lo resolverá la
  firma de la fase siguiente.
- **Un servidor malicioso** puede ocultar una tarjeta, o servir una versión
  anterior de los valores de la misma tarjeta (no hay contador por tarjeta).
  GCM sí impide que mezcle envolturas o valores de tarjetas distintas: el
  resultado es «Tarjeta dañada», nunca datos cambiados.
- **Lo que un miembro ya vio** no se puede deshacer. La rotación de `K_G`
  (paso 16) protegerá lo que venga después; para una tarjeta ya vista, la
  única defensa es cambiar la tarjeta en el banco.
- **Los datos en claro en memoria**: las cadenas de JavaScript no se pueden
  sobrescribir, y una captura de pantalla o una extensión maliciosa pueden
  leer el DOM. Está fuera del modelo de amenazas.
- **Borrar los bytes de `K_t`** con `fill(0)` es un esfuerzo razonable, no una
  garantía.

## Contrato de corresponsabilidad (paso 15)

Quinto paso del [roadmap de tarjetas de grupo](../roadmap-tarjetas-grupo.md).
Diagramas en
[diagrama-secuencia-contrato.md](../diagrama-secuencia-contrato.md);
código comentado en
[codigo-explicado/paso-15-contrato.md](../codigo-explicado/paso-15-contrato.md);
revisión criptográfica en
[revisiones/paso-15-revision-criptografica.md](../revisiones/paso-15-revision-criptografica.md).

### Qué añade

- **Contrato de corresponsabilidad por grupo.** Un texto legal básico en el
  que los participantes se hacen responsables del uso de las tarjetas del
  grupo. Se genera a partir de una plantilla
  (`client/src/contrato/plantilla.js`) con el nombre del grupo, los miembros,
  el administrador y la fecha. No incluye datos de las tarjetas.
- El navegador del administrador lo **cifra** con una clave propia `K_C`, la
  envuelve con `K_G` y guarda también su resumen `h_C`. El servidor guarda
  solo lo cifrado y no lo puede leer.
- **Una sola vez por grupo**, justo después de crearlo. Si falla, o el grupo
  es anterior a este paso, su creador ve «Generar contrato». Un segundo
  contrato responde `409`.
- **Descarga.** En «Mis grupos», cada miembro (también el administrador)
  pulsa «Descargar contrato»: su navegador lo abre, comprueba `h_C`, lo
  descarga como `contrato-grupo-<G>.md` y muestra la huella para comparar
  copias.
- Tabla nueva `GROUP_CONTRACT`; rutas nuevas
  `POST /api/private/admin/groups/:groupId/contract` y
  `GET /api/private/groups/:groupId/contract`; los listados de grupos añaden
  `hasContract`.
- **`K_G` del grupo recién creado en la sesión.** La generación
  (`generarClaveGrupoYClave`) devuelve también `K_G` como `CryptoKey` no
  exportable, para cifrar el contrato sin volver a iniciar sesión. De paso,
  el administrador puede crear tarjetas en el grupo nuevo sin volver a entrar.
- La semilla genera el contrato de «Viajes de empresa» con una fecha fija.
- **Todavía no se firma** (decisión D3 del roadmap): `h_C` queda guardado
  para la fase de firmas.

### Notación

```
contrato = rellenar(plantilla, { grupo, miembros, administrador, fecha })   texto UTF-8, ≤ 32 KiB
K_C      ← {0,1}^256                                     clave del contrato, una por contrato
VI_C     ← {0,1}^96
AAD_C    = UTF-8("contrato:" ‖ G)
c_C      = AES-256-GCM(K_C, VI_C, contrato, AAD_C)        |contrato| + 16 bytes
VI_w     ← {0,1}^96
AAD_w    = UTF-8("contrato:" ‖ G ‖ ":v" ‖ v)               v = keyVersion de K_G
w_C,G    = AES-256-GCM(K_G, VI_w, K_C, AAD_w)             K_C envuelta con K_G: 32 + 16 = 48 bytes
h_C      = SHA-256(contrato)                              32 bytes
```

`G` es el id del grupo, que asigna el servidor. La huella que se muestra es
`h_C` en hexadecimal, en grupos de 4 caracteres.

### Flujo

1. **Alta del grupo** (sin cambios, pasos 12 y 13): el navegador genera
   `K_G`, la envuelve para cada miembro y envía `POST /admin/groups`. Ahora
   se queda además con `K_G` como `CryptoKey` no exportable y la guarda en la
   sesión con el `G` que devuelve el servidor.
2. **Contrato.** Con `G`, rellena la plantilla, genera `K_C`, `VI_C` y
   `VI_w`, calcula `c_C`, `w_C,G` y `h_C`, sobrescribe los bytes de `K_C` y
   envía `POST /admin/groups/:G/contract` con
   `{ contract: { iv, ciphertext }, wrappedKey, wrappedKeyIv, keyVersion, hash }`.
   El texto en claro no sale del navegador.
3. **Servidor.** Comprueba el token y el rol, y la forma exacta del cuerpo:
   base64 estricto, VI de 12 bytes, `c_C` de 17 a 32 784, `w_C,G` de 48,
   `h_C` de 32, `keyVersion` entera ≥ 1 y sin campos de más (si no, `400`).
   En una transacción comprueba que el grupo lo creó quien escribe (si no,
   `404`), que `keyVersion` es la actual (si no, `409`) y que no hay contrato
   (si lo hay, `409`; la clave primaria lo garantiza también frente a dos
   altas a la vez). Guarda la fila o nada.
4. **Si falla el paso 2 o 3**, el grupo queda sin contrato: el panel avisa
   «El grupo se ha creado, pero no se ha podido guardar su contrato» y
   ofrece «Generar contrato», que repite solo el paso 2 (con la `K_G` de la
   sesión, o abriéndola de nuevo si hace falta).
5. **Lectura.** Un miembro pide `GET /groups/:G/contract`. El servidor lo
   devuelve solo si el usuario del token está en `GROUP_MEMBER` (un `JOIN` en
   la misma consulta); si no, `404` sin distinguir el caso.
6. **Apertura y descarga.** El navegador abre `K_C` con `unwrapKey` como
   clave no exportable y solo con el uso `decrypt`, descifra `c_C`, recalcula
   `SHA-256` y lo compara con `h_C`. Si algo falla muestra «No se ha podido
   abrir el contrato.», sin distinguir la causa. Si todo cuadra, crea un
   `Blob` `text/markdown`, lo descarga con un enlace temporal, revoca la URL
   `blob:` y muestra la huella.
7. **Borrado del grupo.** Borra su contrato (`ON DELETE CASCADE`).

El contrato se envía en una **segunda petición** (decisión D2 del cambio)
porque el AAD necesita `G` y `G` lo asigna el servidor. Generar un
identificador en el cliente obligaría a cambiar la clave primaria de
`USER_GROUP` y las rutas de los pasos 12 a 14; quitar `G` del AAD perdería la
vinculación al grupo. El precio es que un grupo puede quedar un momento sin
contrato, lo que no revela nada.

### Justificación de los algoritmos

- **AES-256-GCM para el contrato.** Es el mismo cifrado autenticado de las
  tarjetas (paso 10): la etiqueta de 128 bits detecta cualquier cambio en
  `c_C`, y el AAD lo ata a su grupo. Cada `K_C` cifra un único mensaje, así
  que el VI aleatorio de 96 bits no se puede repetir con la misma clave.
- **Una clave propia `K_C`, envuelta con `K_G`**, en vez de cifrar el
  contrato directamente con `K_G`:
  - en la rotación del paso 16 bastará con volver a envolver 32 bytes, sin
    descifrar ni volver a cifrar el contrato;
  - `K_G` conserva solo sus usos `wrapKey` y `unwrapKey`;
  - es el mismo patrón que las tarjetas de grupo, así que se revisa una vez.
- **Envoltura con AES-GCM** (`wrapKey`), como `w_t,G`. El AAD lleva el grupo
  y la versión: una envoltura no se puede presentar en otro grupo ni con otra
  versión de `K_G`. Los prefijos `contrato:` y `tarjeta:` separan los dos
  usos de `K_G`: una `w_t,G` no se abre como si fuera `w_C,G`, aunque las dos
  estén cifradas con la misma clave. Igual que en el paso 14, `wrapKey` exige
  una copia exportable de `K_C`, que solo sirve para envolver, y sus bytes se
  sobrescriben en un `finally`.
- **SHA-256 para `h_C`**, sobre los bytes UTF-8 del contrato en claro. Lo
  ofrece Web Crypto igual en el navegador y en Node, y es el resumen que
  firmará ECDSA P-256 en la fase siguiente. Al abrir, el navegador lo
  recalcula y lo compara con el guardado.
- **Alternativas descartadas:**
  - **Cifrar el contrato directamente con `K_G`:** obligaría a recifrarlo en
    cada rotación y a ampliar los usos de `K_G`.
  - **Envolver `K_C` con RSA-OAEP para cada miembro:** n envolturas en lugar
    de una, que habría que rehacer en cada alta; además sería un uso nuevo de
    `K_U` que necesitaría su propia etiqueta OAEP. `K_G` ya resuelve el
    reparto.
  - **AES-KW (RFC 3394):** no admite datos asociados; la envoltura no quedaría
    atada al grupo ni a la versión.
  - **AES-CBC con HMAC:** dos claves y dos operaciones para lo que GCM ya da.
  - **ChaCha20-Poly1305:** Web Crypto no lo ofrece.
  - **SHA3-256 para `h_C`:** Web Crypto no lo ofrece, y la firma ECDSA de la
    fase siguiente usa SHA-256.
  - **HMAC para `h_C`:** necesita una clave, y `h_C` tiene que poder
    comprobarlo cualquiera que tenga el contrato, también un tercero.
  - **Firmar ya el contrato:** queda para la fase siguiente (D3).

### Quién conoce cada dato

| Dato | Creador del grupo | Miembro | Servidor y base de datos |
|---|---|---|---|
| Texto del contrato | Sí, al generarlo | Sí, al descargarlo | **No** (solo `c_C`) |
| `K_C` | Bytes un momento al generarla; después se borran | `CryptoKey` no exportable, solo `decrypt` | **No** (solo `w_C,G`) |
| `K_G` | Sí, en memoria (también la del grupo recién creado) | Sí, en memoria | **No** |
| `c_C`, `VI_C`, `w_C,G`, `VI_w`, `keyVersion` | Los calcula | Los recibe | Los guarda |
| `h_C` | Lo calcula | Lo recalcula y lo compara | Sí, en claro |
| Grupo, miembros, administrador y fecha (lo que rellena la plantilla) | Sí | Sí | Sí, en claro (los necesita para autorizar) |
| Si el grupo tiene contrato | Sí | Sí (`hasContract`) | Sí |

### Relleno seguro de la plantilla

Los nombres de los usuarios solo se recortan de espacios al darlos de alta,
así que pueden contener saltos de línea, Markdown o `{{…}}`. Como el contrato
se descarga como `.md`, un nombre como `[pulsa aquí](https://…)` se vería
como un enlace al abrirlo. `rellenarContrato` lo evita en tres pasos
(decisión D4 del cambio):

1. **Neutraliza cada valor:** los saltos de línea, tabuladores, caracteres de
   control (`\p{Cc}`), los separadores U+2028 y U+2029 y los controles de
   dirección del texto (bidi: U+061C, U+200E, U+200F, U+202A a U+202E y
   U+2066 a U+2069, que harían que el contrato se viera en un orden distinto
   del real) se cambian por un espacio, los espacios repetidos se colapsan y los caracteres de Markdown
   `` \ ` * _ { } [ ] < > ( ) # ! | ~ & `` se escapan con `\`. Un nombre no
   puede abrir un título, una lista, un enlace, una imagen, HTML ni un campo.
2. **Sustituye los campos en una sola pasada**
   (`replace(/\{\{(\w+)\}\}/g, …)`): lo que se inserta no se vuelve a
   procesar, así que un nombre que contenga `{{fecha}}` no se sustituye. Un
   campo desconocido lanza un error, para no dejar `{{…}}` sin rellenar.
3. **Formatea los campos:** una línea `- Nombre (correo)` por miembro,
   ordenada por id; el administrador como `Nombre (correo)`; la fecha larga
   en español (`22 de diciembre de 2026`), que se recibe como parámetro para
   que los tests y la semilla sean reproducibles.

Por ejemplo, el nombre `Ana [jefa](https://x)` queda en el contrato como
`Ana \[jefa\]\(https://x\)`. Las `\` se ven en el texto plano, pero al abrir el
`.md` el nombre sale tal cual y no es un enlace; se prefiere así. El panel
nunca interpreta el contrato como HTML: solo muestra la huella y el botón.

### Pruebas

- **Cliente:** 146 tests en verde.
  - `plantilla.test.js` (nuevo, 12): Markdown y HTML en un nombre, salto de
    línea, caracteres de control y controles bidi, `{{fecha}}` dentro de un
    nombre, campo desconocido, orden de los miembros, fecha en español y que
    la plantilla no pide datos de tarjetas.
  - `contrato.test.js` (nuevo, 16): tamaños (`n + 16`, 12, 48, 12 y 32), dos
    cifrados distintos con el mismo `h_C`, dos miembros con la misma `K_G`
    leen lo mismo, `K_C` no exportable, y fallo con otro grupo, otra versión,
    una `w_t,G` de tarjeta, un byte cambiado en `c_C` o en `w_C,G`, otro `h_C`
    u otra `K_G`; una versión no válida no genera nada.
  - `groups-contract.test.js` (nuevo, 9): `404`, `409`, nada se descarga si
    falla la apertura, la URL `blob:` se revoca y nada va a la consola.
  - `claves-grupo.test.js`: `generarClaveGrupoYClave` devuelve `K_G` no
    exportable y abre lo que envuelve otra copia de la misma clave.
- **Servidor:** 429 tests en verde. Validación
  (`group-contract-request.test.js`, cada límite de tamaño), servicio y
  repositorio con creador, versión y unicidad en la transacción, migración
  (sube y baja, `NOT NULL`, clave primaria, cascada y contrato de la
  semilla), `hasContract` en los listados y 23 escenarios HTTP en
  `group-contracts.test.js`: alta `201`, segundo contrato `409`, empleado
  `403`, versión `409`, `400` por cada forma no válida, no miembro `404` y que
  la base de datos no contiene texto en claro del contrato.
- **Prueba contra el servidor real** (base de datos de desarrollo con copia
  previa, migrada y vuelta a sembrar): «Viajes de empresa» tiene
  `hasContract`; el empleado lo lee y lo abre, con el mismo `h_C`; segundo
  contrato `409`; grupo nuevo `201` y contrato `201`, el siguiente `409`;
  `POST` del empleado `403`; `keyVersion` 2 `409`; un usuario que no es
  miembro recibe `404` para un grupo ajeno, para `99999` y para `abc`; sin
  token `401`. `GROUP_CONTRACT` no contiene ni el nombre del grupo, ni los
  nombres o correos de los miembros, ni palabras de la plantilla, tampoco
  decodificando el base64. Borrar el grupo borró su contrato.
- **Coste medido** (Node 24, i7-8750H): con 2 miembros, contrato de 1 811
  bytes, cifrar 0,37 ms y abrir 0,29 ms, cuerpo JSON de 2 673 bytes; con 50
  miembros, 3 285 bytes, 0,38 / 0,23 ms y 4 641 bytes; con el máximo de
  32 KiB, 1,5 / 2,2 ms y 43 949 bytes. Despreciable frente a la red.
- **Pendiente:** la comprobación en el navegador (tarea 5.4: crear un grupo,
  descargar el contrato desde el administrador y el empleado y comparar
  huellas) queda para el usuario, porque Chrome rechazó el certificado de
  desarrollo en los pasos anteriores; la cubre la prueba de la API.

### Lo que este paso no protege

- **El contrato no se regenera al cambiar los miembros** (decisión D4 del
  roadmap). Tras un alta o una baja sigue nombrando a los miembros
  originales. Se resolverá con las altas y bajas del paso 16.
- **`h_C` va en claro y es predecible.** El servidor conoce la plantilla (está
  en el repositorio) y todos los datos que la rellenan (grupo, miembros,
  administrador y fecha de alta), así que puede recalcular el contrato y
  confirmar que coincide con `h_C`. No aprende nada que no sepa ya: el
  contrato no lleva datos secretos. Por lo mismo, el tamaño de `c_C` revela
  aproximadamente cuánto miden los nombres, que el servidor ya conoce.
- **Sin firma.** Todavía nadie firma el contrato: `h_C` solo comprueba que el
  texto descifrado es el que se cifró, no quién lo escribió ni que los
  miembros lo aceptan. La firma ECDSA de los miembros queda para la fase
  siguiente (D3).
- **Un administrador malicioso** puede escribir lo que quiera en el contrato
  (cambiando el código de su navegador): los miembros lo descifrarán sin
  error. La huella ayuda a comparar copias, no a saber quién las escribió.
  Es el mismo riesgo que con las tarjetas de grupo (H4 del paso 14).
- **Un servidor malicioso puede ocultar el contrato** (responder `404` o
  `hasContract: false`) o, tras la rotación del paso 16, servir uno antiguo
  si lo guardara. Lo que no puede es cambiarlo sin que falle GCM y la
  comprobación de `h_C`, ni moverlo a otro grupo.
- **El texto en claro en memoria**: mientras se descarga existe como cadena
  de JavaScript, que no se puede sobrescribir. Está fuera del modelo de
  amenazas, como la vista en claro del paso 14.
- **El registro de errores** del servidor (H7 del paso 14) sigue abierto: con
  SQLite puede incluir la consulta con los valores cifrados, nunca claves ni
  el contrato en claro.

## Trabajo futuro

- Sustituir la firma provisional del token por la firma asimétrica del
  servidor (equipo).
- Sustituir el SHA-256 provisional de `claves-usuario.js` por SHA3-256
  (equipo) y considerar una derivación lenta de `K_D` en el cliente.
- Elegir la KDF definitiva de la clave de login y medir sus parámetros
  (equipo); versionar la pimienta por usuario para poder rotarla.
- Compartir tarjetas (fase 2): añadir a `USER_CARD` una fila con `w_V`, la
  misma `K_t` envuelta para el otro usuario; rotar `K_t` (volver a cifrar
  los valores con una clave nueva) al dejar de compartir; decidir qué pasa
  con las compartidas de un propietario eliminado.
- Proteger la integridad de `c_kU` (AES-GCM, como ya se hace con las
  tarjetas, o un MAC). La firma de `K_U` está hecha desde el paso 11.
- Que el propio usuario verifique su certificado `σ_U` al iniciar sesión, y
  usar el mismo par `(K_S, k_S)` para la firma ES256 del JWT.
- Grupos: altas y bajas de miembros con rotación de `K_G` y reenvoltura de
  las `w_t,G` y de `w_C,G` (paso 16), y decidir si el contrato se regenera
  al cambiar los miembros. Firmar el contrato (fase de firmas): cada miembro
  firma `h_C` con ECDSA P-256 y la tarjeta del grupo solo se activa cuando
  han firmado todos; la firma del administrador permitirá además comprobar
  quién lo escribió. Firmar las tarjetas de grupo
  para que un miembro pueda comprobar que los datos vienen de su
  administrador, y un contador por tarjeta contra la reposición de valores
  antiguos.
  Indicar en el panel qué usuarios tienen clave certificada antes de
  marcarlos. Firmar las envolturas o el alta para que un miembro pueda
  comprobar que `K_G` viene de su administrador (fase de firmas).
- Subir las claves de usuario a RSA de 3072 bits o pasar a curvas elípticas:
  con 2048 bits (unos 112 bits de seguridad) son el eslabón más débil que
  protege `K_t` y `K_G` (revisión criptográfica del paso 13, apartado 3.3).
- Sustituir ECDSA por Ed25519 cuando todos los navegadores lo soporten, que
  no depende de un nonce aleatorio por firma.
- Que la confianza en las claves no dependa solo del servidor: huella de
  `K_U` comprobada en persona, o certificados firmados por el administrador.
- Revocar o renovar los tokens, para poder cerrar sesión en el servidor.
- Autenticación mutua TLS entre el proxy de Vite y la API, con el
  certificado del cliente (descartada por ahora; se puede retomar).
- Cifrar las claves privadas de los certificados con una frase de paso y
  añadir las cabeceras de seguridad (HSTS, CSP…).
- Decidir si la sesión debe sobrevivir a una recarga de la página (por
  ejemplo, pasando el token a una cookie `HttpOnly`, `Secure` y `SameSite`).
- Limitar los intentos de login fallidos para dificultar ataques de fuerza
  bruta.
- Extender el control de acceso por rol a los endpoints que vengan (tarjetas,
  contratos) y decidir si la comprobación contra la base de datos del paso 3
  se aplica a toda la sección privada, para que un usuario eliminado pierda el
  acceso en cuanto se le borra.
- Sustituir el alta con contraseña inicial por la invitación de la fase 1 y
  añadir la desactivación de cuentas y un registro de auditoría.
