# Manual de usuario

# Antes de empezar: conexión segura

La aplicación solo funciona por **HTTPS**. Ábrela en
<https://localhost:5173>; por `http://` no responde.

La primera vez hay que generar los certificados del cliente y del servidor
desde la raíz del proyecto:

```bash
npm run cert
```

El comando muestra la huella SHA-256 de cada certificado. Anota la del
cliente: es la que verás en el navegador.

Como los certificados son autofirmados, la primera vez que abras la
aplicación el navegador avisará de que la conexión no es privada
(`NET::ERR_CERT_AUTHORITY_INVALID`). Hay dos formas de continuar:

- **Aceptar la excepción:** comprueba en el aviso («Ver certificado») que la
  huella SHA-256 coincide con la del cliente y pulsa «Configuración
  avanzada» y después «Acceder a localhost (sitio no seguro)». En Firefox es
  «Avanzado…» y después «Aceptar el riesgo y continuar».
- **Importar el certificado** `client/certs/cert.pem` en el navegador o en el
  sistema para que no vuelva a avisar.

Los pasos detallados, también para Windows, están en
[certificados autofirmados](certificados-autofirmados.md).

Si el cliente o el servidor no arrancan y piden ejecutar `npm run cert`,
faltan los certificados. Si el navegador avisa de que el certificado ha
caducado, regenéralos con `npm run cert -- --force` y vuelve a aceptarlos.

## Clave de firma del servidor

Antes del primer arranque genera también el par de firma del servidor:

```bash
npm run claves:servidor
```

El servidor lo usa para certificar la clave pública de cada usuario, y el
cliente incluye la parte pública al compilarse. Si falta, el servidor no
arranca y muestra este mismo comando. Si lo regeneras con `--force`, vuelve a
certificar a los usuarios con `node scripts/certificar-usuarios.mjs --todos`
y reinicia el cliente.

# Pantalla de Login

Es la primera pantalla que ve cualquier usuario (gestor o empleado) al abrir la
aplicación. Para acceder al resto de funcionalidades es necesario iniciar
sesión.

## Qué ve el usuario

En la parte superior aparece el nombre de la aplicación, **Tarjetas de
empresa**. Mientras la aplicación está en desarrollo, a su lado se muestra la
etiqueta **Desarrollo**.

A la izquierda (o arriba, en pantallas estrechas) se muestra una presentación:

> **Acceso de empleados**
> Tus tarjetas, a salvo.
> Inicia sesión con tu email de empresa para gestionar tus tarjetas.

Junto a ella aparece el panel **Identificación — Iniciar sesión**, con:

- Campo **Email**.
- Campo **Contraseña** (el texto se oculta mientras se escribe).
- Botón **Iniciar sesión**.

Al pie de la página se indica **Acceso exclusivo para empleados**.

## Campos

| Campo      | Descripción                                          | Obligatorio |
|------------|------------------------------------------------------|-------------|
| Email      | Dirección de correo con la que el usuario está dado de alta en la empresa. Es su identificador. Se ignoran los espacios al principio y al final. | Sí |
| Contraseña | Contraseña personal del usuario.                     | Sí          |

## Validaciones y mensajes de error

Al pulsar **Iniciar sesión**, antes de enviar los datos, la aplicación
comprueba los campos y muestra el mensaje debajo del campo que falla:

| Situación                               | Mensaje                                         |
|-----------------------------------------|-------------------------------------------------|
| El email está vacío                     | *Introduce tu email.*                           |
| El email no tiene un formato válido     | *Introduce un email con un formato válido.*     |
| La contraseña está vacía                | *Introduce tu contraseña.*                      |

Mientras haya algún error, el formulario no se envía.

Si el email y la contraseña no corresponden a ningún usuario, se muestra encima
del botón el mensaje:

> *Email o contraseña incorrectos.*

Por seguridad, el mensaje es siempre el mismo, tanto si el email no existe como
si la contraseña es incorrecta: la aplicación no indica cuál de los dos datos ha
fallado. El email no distingue mayúsculas y minúsculas; la contraseña sí.

Si no se puede contactar con el servidor o este falla, se muestra:

> *No se ha podido iniciar sesión. Inténtalo de nuevo.*

Si el servidor ha aceptado tus datos pero tu navegador no ha podido abrir tu
clave privada, no se inicia la sesión y aparece:

> *No se ha podido abrir tu clave privada. Vuelve a intentarlo.*

Vuelve a intentarlo. Si se repite, avisa a tu administrador: tus claves
guardadas pueden estar dañadas y hará falta volver a darte de alta.

Después de cualquier intento fallido, el campo de contraseña se vacía y hay que
volver a escribirla.

## Iniciar sesión

1. Escribe tu email y tu contraseña. La contraseña no sale de tu navegador:
   de ella se obtiene una clave de acceso que es lo único que se envía al
   servidor, y el servidor no la guarda ni puede recuperar la contraseña. De
   la contraseña se obtiene también la clave con la que tu navegador abre tu
   clave privada, que el servidor te devuelve cifrada y no puede leer.
2. Pulsa **Iniciar sesión**.
3. Mientras se comprueban los datos, el botón cambia a **Iniciando sesión…** y
   los campos y el botón quedan deshabilitados.
4. Si los datos son correctos, se muestra la pantalla de sesión iniciada:
   - el saludo **Hola de nuevo.** y el texto *Has iniciado sesión
     correctamente.*;
   - el panel **Tu cuenta — Sesión activa**, con el nombre del usuario en la
     fila **Nombre**, su email en la fila **Usuario** y la fila **Clave
     privada: Abierta en este navegador**, que indica que tu clave privada
     está lista para usarse (solo en este navegador y solo hasta que cierres
     sesión o recargues la página). Estos datos los
     devuelve el servidor tras comprobar la sesión;
   - el botón **Cerrar sesión**;
   - debajo, el panel **Tu cartera — Mis tarjetas** (ver
     [Rol de empleado](#rol-de-empleado)), que tienen todos los usuarios;
   - si eres gestor, además, el panel **Usuarios** (ver
     [Rol de gestor](#rol-de-gestor)).

En desarrollo existen estos usuarios de prueba:

| Email                  | Contraseña  | Rol           |
|------------------------|-------------|---------------|
| `empleado@empresa.com` | `demo1234`  | Empleado      |
| `admin@empresa.com`    | `admin1234` | Administrador |

Estos usuarios solo existen en la base de datos de desarrollo. El empleado de
prueba tiene ya una tarjeta de prueba (`•••• 1111`, caducidad 12/30).
**Aviso:** es una práctica docente que guarda el CVV; no uses una tarjeta
real.

## Cerrar sesión

En la pantalla de sesión iniciada, pulsa **Cerrar sesión**. La sesión termina y
vuelves a la pantalla de login con los campos vacíos. Para volver a entrar
tendrás que introducir de nuevo tu email y tu contraseña.

En esta versión la sesión solo existe mientras la página está abierta: si
recargas la página o la cierras, la sesión se pierde y vuelve a aparecer la
pantalla de login.

## Sesión caducada

Por seguridad, la sesión caduca pasado un tiempo (una hora, salvo que el
administrador del servidor configure otro valor). La aplicación lo comprueba
al iniciar sesión y cada vez que vuelves a su ventana. Si la sesión ha
caducado, vuelves a la pantalla de login con el aviso:

> *Tu sesión ha caducado. Vuelve a iniciar sesión.*

Introduce de nuevo tu email y tu contraseña para seguir. Este aviso no aparece
cuando cierras la sesión tú mismo.

## Rol de gestor

Un gestor (administrador) inicia sesión igual que cualquier empleado y tiene
también su propio panel **Mis tarjetas**, que funciona igual que el de un
empleado (ver [Rol de empleado](#rol-de-empleado)). Ser gestor **no** permite
ver ni cambiar las tarjetas de los empleados. Debajo ve además el panel
**Usuarios**, desde el que gestiona las cuentas de la aplicación. Los
empleados no ven este panel.

### Ver los usuarios

La tabla muestra el nombre, el email y el rol (*Empleado* o *Administrador*)
de cada usuario. Tu propia fila lleva la marca *(tú)*. En el móvil, cada
usuario aparece como una tarjeta con los mismos datos.

### Dar de alta un usuario

1. En *Dar de alta un usuario*, escribe el **nombre**, el **email** y una
   **contraseña inicial** de entre 8 y 128 caracteres. Si no cumple la
   longitud, el panel muestra *La contraseña debe tener entre 8 y 128
   caracteres* y no envía nada.
2. Repite la contraseña en **Repite la contraseña**. Si las dos no coinciden,
   el panel muestra *Las contraseñas no coinciden* y no da de alta a nadie.
3. Marca **Administrador** si la nueva cuenta debe poder gestionar usuarios.
4. Pulsa **Dar de alta**. El botón pasa a *Generando claves…* durante uno o
   dos segundos: el navegador está creando las claves con las que el nuevo
   usuario cifrará sus datos. Espera a que termine.

El usuario aparece en la tabla y el formulario se vacía. Comunícale su email y
su contraseña inicial: con ellos ya puede iniciar sesión. El email se guarda
en minúsculas, así que da igual cómo lo escribas. Si el alta falla, el
formulario conserva el nombre, el email y el rol, pero vacía las dos
contraseñas.

La contraseña sirve, además, para proteger las claves del usuario, así que lo
ideal es que la escriba el propio usuario: déjale el teclado para los campos
de contraseña.

> **Provisional:** de momento la contraseña inicial la elige el gestor (o el
> propio usuario, si le dejas el teclado). No se envía ni se guarda: el
> servidor solo recibe una clave de acceso derivada de ella. Más adelante se
> sustituirá por una invitación en la que cada empleado elige su propia
> contraseña.

### Cambiar el nombre de un usuario

1. Pulsa **Editar** en su fila.
2. Escribe el nuevo nombre y pulsa **Guardar** (o Intro). **Cancelar** deja el
   nombre como estaba.

Solo se puede cambiar el nombre. El email, el rol y la contraseña no se pueden
modificar desde el panel. Si cambias tu propio nombre, la tarjeta *Sesión
activa* seguirá mostrando el anterior hasta que vuelvas a iniciar sesión.

### Eliminar un usuario

1. Pulsa **Eliminar** en su fila.
2. La fila pregunta *¿Eliminar a …?*. Pulsa **Confirmar** para borrarlo o
   **Cancelar** para dejarlo.

La eliminación es definitiva: el usuario desaparece de la tabla y ya no puede
iniciar sesión. No puedes eliminar tu propia cuenta (tu fila no tiene el botón
*Eliminar*).

Tampoco puedes eliminar a un usuario que pertenece a algún grupo: aparece el
mensaje *El usuario pertenece a algún grupo*. Borra antes el grupo (ver
[Grupos](#grupos)).

### Mensajes de error

Los mensajes aparecen en rojo encima de la tabla:

| Mensaje | Causa |
| --- | --- |
| *Ya existe un usuario con ese email* | El email ya pertenece a otra cuenta. El formulario conserva el nombre y el email, pero tendrás que volver a escribir la contraseña. |
| *Datos de usuario no válidos* | Algún campo no cumple las reglas: nombre de 1 a 100 caracteres, email válido o contraseña de 8 a 128 caracteres. |
| *Usuario no encontrado* | Otro gestor ha eliminado ese usuario mientras tanto. |
| *No tienes permiso para gestionar usuarios.* | Tu cuenta ya no es de administrador (por ejemplo, otro gestor la ha eliminado). El panel oculta los botones. |
| *El usuario pertenece a algún grupo* | Ese usuario es miembro o creador de algún grupo. Borra antes el grupo. |
| *No se ha podido completar la operación. Inténtalo de nuevo.* | El servidor no responde o ha fallado. |

Si tu sesión caduca mientras usas el panel, vuelves a la pantalla de login con
el aviso de sesión caducada.

### Grupos

Debajo del panel de usuarios está la sección **Grupos**, con los grupos que
has creado tú. Los grupos de otros administradores no aparecen.

Para **crear un grupo**:

1. Escribe el **nombre del grupo** (de 1 a 100 caracteres).
2. Marca a los miembros en la lista de usuarios. Tú no apareces en ella
   porque te añade siempre como miembro. Hace falta marcar al menos a uno.
3. Pulsa **Crear grupo**. Mientras el botón dice **Verificando claves…**, tu
   navegador comprueba que la clave pública de cada miembro, la tuya
   incluida, está certificada por el servidor. Después genera la **clave del
   grupo** y la cifra para cada miembro. El servidor solo recibe la clave
   cifrada y no la puede leer. El grupo aparece en la lista con todos sus
   miembros.
4. Justo después, tu navegador genera el **contrato de corresponsabilidad**
   del grupo (ver [Contrato del grupo](#contrato-del-grupo)) y lo envía
   cifrado. No tienes que hacer nada más: la fila del grupo pasa a indicar
   **Con contrato**.

Si la clave de algún miembro no está certificada, el grupo **no se crea** y
el mensaje dice de quién se trata. Puede ser un usuario creado antes de que
existieran los certificados, o una clave alterada en el servidor: avisa a
quien mantiene el sistema antes de volver a intentarlo.

> **Aviso:** el nombre del grupo se guarda **sin cifrar**. No pongas en él
> datos sensibles (números de tarjeta, importes, nombres de clientes…).

Para **borrar un grupo**, pulsa **Eliminar** en su fila y después
**Confirmar**. El grupo desaparece para ti y para todos sus miembros.

Borrar un grupo borra también **sus tarjetas**, para todos los miembros.

Por ahora no se pueden añadir ni quitar miembros de un grupo ya creado: borra
el grupo y créalo de nuevo. Llegará en un paso posterior, porque exige cambiar
la clave del grupo.

| Mensaje | Causa |
| --- | --- |
| *Elige al menos un miembro además de ti.* | No has marcado a nadie. |
| *La clave de <nombre> no está certificada por el servidor.* | Ese usuario no tiene clave pública certificada, o su clave no coincide con el certificado. Tu navegador no ha enviado nada. |
| *No se ha encontrado tu usuario en la lista. Recarga la página.* | La lista de usuarios no te incluye (por ejemplo, ha cambiado tu email). Recarga la página. |
| *Datos de grupo no válidos* | El nombre está vacío o pasa de 100 caracteres, o hay más de 49 miembros marcados. |
| *Algún miembro no existe o no tiene clave certificada* | Algún usuario marcado se ha borrado mientras tanto o ha perdido su clave. Ningún grupo se ha creado. |
| *Alguna clave de grupo envuelta no es válida* | La clave de grupo cifrada para algún miembro no tiene el tamaño correcto. No debería ocurrir desde el panel; vuelve a intentarlo. Ningún grupo se ha creado. |
| *Grupo no encontrado* | El grupo ya no existe (por ejemplo, lo has borrado en otra pestaña). |
| *No tienes permiso para gestionar grupos.* | Tu cuenta ya no es de administrador. |

#### Contrato del grupo

Cada grupo tiene un **contrato de corresponsabilidad**: un texto legal básico
en el que los miembros se comprometen a usar bien las tarjetas del grupo. Se
genera a partir de una plantilla fija con el nombre del grupo, la lista de
miembros (nombre y correo), tu nombre y correo como administrador y la fecha.
No incluye datos de las tarjetas. Tu navegador lo **cifra** con la clave del
grupo antes de enviarlo: el servidor lo guarda, pero no lo puede leer.

Cada fila de la sección **Grupos** indica **Con contrato** o **Sin contrato**.
Un grupo puede quedar sin contrato si falló el envío justo después de crearlo
(aparece el aviso *El grupo se ha creado, pero no se ha podido guardar su
contrato*) o si se creó antes de que existieran los contratos. En ese caso,
pulsa **Generar contrato** en su fila. Mientras el botón dice
**Generando…**, tu navegador rellena la plantilla, cifra el contrato y lo
envía. El contrato se genera **una sola vez** por grupo y no se puede
sustituir.

> **Aviso:** el contrato nombra a los miembros que tenía el grupo cuando se
> generó. Todavía no se firma: por ahora sirve para que todos tengan el mismo
> texto y puedan comprobarlo con su huella (ver [Mis grupos](#mis-grupos)).

| Mensaje | Causa |
| --- | --- |
| *El grupo se ha creado, pero no se ha podido guardar su contrato (…). Usa «Generar contrato».* | El grupo existe, pero el contrato no llegó a guardarse. Pulsa **Generar contrato**. |
| *No tienes la clave de este grupo en la sesión. Vuelve a iniciar sesión.* | Tu navegador no tiene la clave del grupo, que hace falta para cifrar el contrato. No se ha enviado nada. |
| *El grupo ya tiene contrato* | El contrato ya existe (por ejemplo, lo has generado en otra pestaña). Recarga la página. |
| *La clave del grupo ha cambiado* | La clave del grupo es más nueva que la que usaba tu navegador. Cierra sesión y vuelve a entrar. No se ha guardado nada. |
| *Datos de contrato no válidos* | El contrato cifrado no tiene la forma esperada. No debería ocurrir desde el panel; vuelve a intentarlo. |

#### Tarjetas de un grupo

En tu panel **Mis tarjetas**, el formulario *Añadir una tarjeta* tiene un
selector **Guardar en** si has creado algún grupo. Elige **Mis tarjetas**
para una tarjeta personal o **Grupo: <nombre>** para guardarla en ese grupo.

Una tarjeta de grupo la ven **todos los miembros** del grupo, con la
etiqueta *Grupo: <nombre>*. Tu navegador la cifra con una clave propia de la
tarjeta, y esa clave con la clave del grupo: el servidor no puede leerla.
Solo **tú**, que creaste el grupo, puedes **Editar** o **Eliminar** sus
tarjetas; los demás miembros solo pueden verlas.

| Mensaje | Causa |
| --- | --- |
| *No se ha podido abrir la clave de este grupo.* | Tu navegador no tiene la clave del grupo (no se pudo abrir al cargar). No se ha enviado nada. Cierra sesión y vuelve a entrar. |
| *La clave del grupo ha cambiado* | La clave del grupo es más nueva que la que usaba tu navegador. Cierra sesión y vuelve a entrar. No se ha guardado nada. |
| *Grupo no encontrado* | El grupo se ha borrado mientras tanto. |

### Pendiente

* Asociar/Quitar tarjeta de empresa a empleados
* Firmar el contrato del grupo y exigir las firmas de todos los miembros para
  activar sus tarjetas (fase siguiente).

## Rol de empleado

Tras iniciar sesión, cualquier usuario ve el panel **Tu cartera — Mis
tarjetas**, donde guarda y gestiona sus tarjetas. Nadie más puede verlas, ni
siquiera un gestor. En el mismo panel aparecen también las **tarjetas de tus
grupos** (ver más abajo).

### Ver tus tarjetas

Cada tarjeta aparece con el número **enmascarado**, del que solo se ven los
cuatro últimos dígitos (por ejemplo, `•••• 1111`), y su caducidad en la forma
*Caduca MM/AA*. El número completo y el CVV solo se muestran si pulsas
**Ver datos** (ver más abajo). Si todavía no tienes ninguna, el panel indica
*Todavía no has guardado ninguna tarjeta.*

Los datos de tus tarjetas **se cifran en tu navegador antes de enviarse** y
solo tu navegador puede descifrarlos, con la clave privada que abre al
iniciar sesión. El servidor guarda y te devuelve los datos cifrados; por eso
la lista tarda un instante en aparecer y por eso nadie que lea la base de
datos, ni el servidor mismo, puede ver tus tarjetas.

Si una tarjeta aparece como **Tarjeta dañada: no se ha podido descifrar.**,
sus datos guardados se han alterado o no se corresponden con tu clave. No se
puede editar ni mostrar; solo **Eliminar**. Elimínala y vuelve a darla de
alta. Si te ocurre con todas tus tarjetas, avisa al administrador: puede
indicar un problema con tus claves.

### Ver los datos completos de una tarjeta

Pulsa **Ver datos** en una tarjeta. Tu navegador la descifra en ese momento
y muestra el número completo, la caducidad y el CVV, con el aviso *Se
ocultará en 30 s* y una cuenta atrás.

Los datos se vuelven a ocultar:

- a los **30 segundos**;
- al pulsar **Ocultar**;
- al pulsar **Ver datos** en otra tarjeta, **Editar** o **Eliminar**: solo se
  ve una tarjeta a la vez;
- al cambiar de pestaña o minimizar la ventana;
- al cerrar sesión.

No hay botón de copiar: el portapapeles lo pueden leer otras aplicaciones.
Asegúrate de que nadie ve tu pantalla. Si aparece *No se han podido
descifrar los datos de esta tarjeta.*, la tarjeta está dañada (ver arriba).

### Tarjetas de tus grupos

Si perteneces a un grupo que tiene tarjetas, aparecen en tu lista con la
etiqueta **Grupo: <nombre>**. Puedes ver su resumen y sus datos completos con
**Ver datos**, igual que las tuyas, pero **no** puedes modificarlas ni
eliminarlas: solo lo puede hacer el administrador que creó el grupo, y por
eso no ves esos botones.

Tu navegador las descifra con la clave del grupo, que abre al iniciar sesión.
Si no ha podido abrirla, las tarjetas de ese grupo aparecen como **Tarjeta
dañada** y tus tarjetas personales se siguen viendo con normalidad.

### Añadir una tarjeta

1. En *Añadir una tarjeta*, escribe el **número de tarjeta** (puedes separar
   los dígitos con espacios o guiones), la **caducidad** (mes y año de cuatro
   cifras) y el **CVV** (el texto se oculta mientras se escribe).
2. Pulsa **Guardar tarjeta**.

El navegador comprueba los datos, los cifra y los envía. La tarjeta aparece
en la lista y el formulario se vacía. El navegador puede
ofrecerte autocompletar los datos de tus tarjetas guardadas.

### Modificar una tarjeta

1. Pulsa **Editar** en la tarjeta. Se abre un formulario con la caducidad
   rellenada y el número y el CVV vacíos.
2. Cambia solo lo que quieras corregir. **Deja vacío** el número o el CVV si
   no quieres cambiarlos.
3. Pulsa **Guardar**. **Cancelar** deja la tarjeta como estaba. Solo se cifra
   y se envía lo que has cambiado.

### Eliminar una tarjeta

1. Pulsa **Eliminar** en la tarjeta.
2. La fila pregunta *¿Eliminar la tarjeta •••• 1234?* (o *¿Eliminar la
   tarjeta dañada?*). Pulsa **Confirmar** para borrarla o **Cancelar** para
   dejarla.

La eliminación es definitiva.

### Mensajes de error

Antes de enviar nada, la aplicación comprueba los datos y muestra el mensaje
debajo del campo que falla:

| Situación | Mensaje |
| --- | --- |
| El número no tiene de 13 a 19 dígitos o no es un número de tarjeta válido (no supera la comprobación de Luhn) | *El número de tarjeta no es válido.* |
| El mes no está entre 1 y 12, el año no tiene cuatro cifras o está a más de 20 años | *La fecha de caducidad no es válida.* |
| La tarjeta caducó antes del mes actual (una tarjeta vale hasta el último día de su mes) | *La tarjeta está caducada.* |
| Al editar, se ha rellenado el mes sin el año o al revés | *Indica el mes y el año de caducidad.* |
| El CVV no tiene 3 o 4 dígitos | *El CVV debe tener 3 o 4 dígitos.* |
| Al editar, no se ha cambiado nada | *No has cambiado ningún dato.* |

Los errores que devuelve el servidor aparecen en rojo encima de la lista:

| Mensaje | Causa |
| --- | --- |
| *Datos de tarjeta no válidos* | El servidor ha rechazado la petición (no puede ver los datos: comprueba solo su forma). El formulario conserva el número y la caducidad, pero tendrás que volver a escribir el CVV. |
| *La tarjeta ya existe* | El identificador generado para la tarjeta ya estaba en uso. No ocurre en la práctica; vuelve a guardarla. |
| *Tarjeta no encontrada* | La tarjeta se ha eliminado mientras tanto (por ejemplo, desde otra ventana). Desaparece de la lista. |
| *No se ha podido completar la operación. Inténtalo de nuevo.* | El servidor no responde o ha fallado. |

Si tu sesión caduca mientras usas el panel, vuelves a la pantalla de login con
el aviso de sesión caducada.

> **Aviso:** se guarda el CVV (cifrado) porque lo pide la práctica; en un
> sistema real no se guardaría nunca.

### Mis grupos

Todos los usuarios, administradores incluidos, ven el panel **Mis grupos**
con los grupos a los que pertenecen. De cada uno se ve el nombre, quién lo
administra y sus miembros. Si no perteneces a ninguno, el panel muestra *No
perteneces a ningún grupo*. Los grupos los crea un administrador; tú no
puedes crearlos ni salir de ellos.

Al cargar el panel, tu navegador abre con tu clave privada la **clave de
cada grupo** y la guarda solo en memoria hasta que cierres sesión. Cada grupo
lo indica:

- **Clave del grupo abierta:** todo correcto. Con ella ves las tarjetas del
  grupo en **Mis tarjetas** y abres el contrato del grupo.
- **No se ha podido abrir la clave de este grupo:** la clave cifrada para ti
  falta, está dañada o no se cifró con tu clave. Los demás grupos y tu sesión
  siguen funcionando. Avisa al administrador del grupo: tendrá que borrarlo y
  crearlo de nuevo.

Si el grupo tiene contrato de corresponsabilidad, su fila muestra el botón
**Descargar contrato**; si no, indica **Sin contrato** (el administrador del
grupo lo puede generar). Al pulsarlo, el botón dice **Abriendo…** mientras tu
navegador:

1. pide al servidor el contrato cifrado (solo lo entrega a los miembros);
2. lo descifra con la clave del grupo;
3. comprueba que su resumen SHA-256 coincide con el que se guardó al
   generarlo, para asegurarse de que el texto no ha cambiado;
4. lo descarga como `contrato-grupo-<número>.md`, un archivo de texto que
   puedes abrir con cualquier editor o visor de Markdown.

El contrato **no se muestra en la página**: solo se descarga. Después
aparece su **huella**: *Huella del contrato (SHA-256)*, 64 caracteres
hexadecimales en grupos de cuatro (por ejemplo, `b4d3 fe92 75ff …`). Todos
los miembros del mismo grupo deben ver **la misma huella**. Para comprobar
que tienes el mismo contrato que los demás, compárala con la de otro miembro
por un canal distinto de la aplicación (en persona o por teléfono). Si no
coincide, avisa al administrador del grupo.

En el texto descargado, algunos caracteres de los nombres aparecen con una
barra delante (por ejemplo, `\_` o `\(`). Es a propósito: evita que un nombre
se convierta en un enlace o en un título al abrir el archivo.

| Mensaje | Causa |
| --- | --- |
| *No se ha podido abrir el contrato.* | Tu navegador no tiene la clave del grupo, o el contrato está dañado o no corresponde a su resumen. No se ha descargado nada. Cierra sesión y vuelve a entrar; si sigue, avisa al administrador del grupo. |
| *Contrato no encontrado* | El grupo ya no tiene contrato o ya no eres miembro (por ejemplo, se ha borrado el grupo). Recarga la página. |

> **Nota para quien mantiene el sistema:** la migración del paso 13 se niega
> a aplicarse si hay grupos creados antes de que existiera la clave de grupo.
> Bórralos desde el panel, migra y créalos de nuevo.

### Pendiente

* Firmar el contrato del grupo (fase siguiente).
* Compartir tarjeta con otro empleado (fase 2)
