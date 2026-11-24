# Tareas

Primer paso del [roadmap de tarjetas de grupo](../../../docs/roadmap-tarjetas-grupo.md).
Requisito previo: `paso-10-tarjetas-cifradas` implementado. Como en el paso
10, Claude implementa todo y el equipo revisa la parte criptográfica antes de
archivar (ver Open Questions de `design.md`). Orden: claves del servidor →
módulo del cliente → servidor → cliente → scripts y verificación →
documentación.

## 1. Par de firma del servidor

- [x] 1.1 [claude] `scripts/generar-claves-servidor.mjs` según D3: ECDSA P-256 con `node:crypto`, `server/keys/firma-privada.pem` (PKCS#8, permisos `600`) y `firma-publica.pem` (SPKI); no sobrescribe sin `--force`; funciona en Windows; script `claves:servidor` en `package.json`; `server/keys/` en `.gitignore`
- [x] 1.2 [claude] `server/src/config.js`: `signingKeyFile` (`SERVER_SIGNING_KEY_FILE` o la ruta por defecto); `server/index.js` carga la clave y termina con un mensaje claro si falta o no es ECDSA P-256; tests en `server/test/config.test.js`
- [x] 1.3 [claude] `server/src/infrastructure/security/signing-service.js`: `createSigningService(privateKeyPem)` con `sign(bytes)` → firma P1363 de 64 bytes (`dsaEncoding: 'ieee-p1363'`); no expone la clave; comentario de cabecera con la notación `Sig_kS`

## 2. Módulo de certificados (cliente)

- [x] 2.1 [claude] `client/src/security/certificados.js` según D2 y D6: `mensajeCertificado`, `importarClaveServidor`, `verificarClavePublica` y `CertificadoError`; solo Web Crypto; comentario de cabecera con la notación
- [x] 2.2 [claude] `client/src/security/certificados.test.js`: ida y vuelta firmando con `signing-service` (test cruzado Node → Web Crypto, D1); falla con `publicKey` sustituida por otra clave válida, con el certificado de otro usuario, con email o id cambiados, con un byte del certificado alterado y con una firma válida de `k_S` sobre un mensaje sin la etiqueta; firma DER rechazada

## 3. Servidor

- [x] 3.1 [claude] Migración `server/migrations/…_add_public_key_certificate.cjs` (D4) y ampliación de `server/test/database.test.js`
- [x] 3.2 [claude] `user-repository.js`: `create` dentro de una transacción que admite un callback para firmar con el id asignado y guarda `publicKeyCertificate`; `findPublicKeys(ids)` devuelve solo `id`, `email`, `publicKey`, `publicKeyCertificate` de usuarios con clave y certificado; tests
- [x] 3.3 [claude] `user-admin-service.js`: el alta firma `M_U` con `signing-service` y `mensajeCertificado`; si la firma falla no se guarda el usuario; `publicKeys(ids)`; tests
- [x] 3.4 [claude] `admin-router.js` y `user-request.js`: `GET /public-keys?ids=` según D5 (validación de `ids`, `400`, respuesta solo con los cuatro campos); tests HTTP en `server/test/admin-users.test.js` con todos los escenarios de «Consulta de claves públicas certificadas» (`200`, `403`, `401`, `400`, sin fugas, ids ausentes)
- [x] 3.5 [claude] Test de alta: el usuario creado tiene un certificado que `verificarClavePublica` acepta con la `K_S` de prueba
- [x] 3.6 [claude] Semilla: certificar a los dos usuarios de prueba con la clave de `server/keys/` (o la de `SERVER_SIGNING_KEY_FILE`)

## 4. Cliente

- [x] 4.1 [claude] `client/vite.config.js`: leer `server/keys/firma-publica.pem` y definir `__CLAVE_PUBLICA_SERVIDOR__`; mensaje claro si falta, igual que con los certificados; `vite build` también la necesita
- [x] 4.2 [claude] `client/src/api/admin-users.js`: `getCertifiedPublicKeys(ids)` (sin verificar, D6), con el mismo tratamiento de errores que el resto

## 5. Scripts y verificación

- [x] 5.1 [claude] `scripts/certificar-usuarios.mjs` (D4, con `--todos`) y `scripts/certificado-clave.mjs <email> [--alterar]` (D7)
- [x] 5.2 [claude] Base de datos de cero: `npm run claves:servidor`, migrar, sembrar, `npm run dev`; dar de alta un usuario desde el panel y comprobar con `certificado-clave.mjs` que verifica; cambiar su `publicKey` en SQLite y comprobar que deja de verificar; `curl` a la ruta como admin, como empleado y sin token
  - Nota: hecho sobre la base de desarrollo migrada (copia en `/tmp`) y con un servidor real en el puerto 3999. El alta desde el panel y la clave cambiada en SQLite se comprueban con tests HTTP (`admin-users.test.js`); falta probarlo a mano en el navegador.
- [x] 5.3 [claude] Servidor sin `server/keys/`: no arranca y explica qué hacer
- [x] 5.4 [claude] `npm test --workspace=server`, `npm test --workspace=client`, `npm run build --workspace=client`, `npx openspec validate paso-11-certificacion-claves-publicas --strict`

## 6. Seguridad

- [x] 6.1 [claude] Tests de seguridad: los escenarios de sustitución, copia, firma de otro contexto, `403`/`401`, entrada mal formada y ausencia de material secreto en la respuesta (tareas 2.2 y 3.4) están en verde
- [x] 6.2 [claude] Autorrevisión de seguridad del diff: ningún secreto ni clave privada en el repositorio (`git status`, `server/keys/` ignorado), autorización de la ruta nueva, tratamiento de `ids`, nada sensible en logs, sin dependencias nuevas
  - Nota: sin hallazgos. Ninguna clave privada en el diff; los `console.log` de los scripts solo muestran `K_S` y rutas; `server/keys/` está ignorado y `firma-privada.pem` tiene permisos `600`; la ruta pasa por `requireAdmin`; `ids` limitado a 50 enteros distintos.

## 7. Documentación

- [x] 7.1 [claude] `README.md`: «Puesta en marcha» (`npm run claves:servidor` antes del primer arranque), «Seguridad» (certificación de claves) y «API» (ruta `public-keys` con ejemplo `curl`)
- [x] 7.2 [claude] `docs/primera-memoria/implementacion-y-seguridad.md`: sección «Certificación de claves públicas (paso 11)» con `K_S`, `k_S`, `M_U`, `σ_U`, `Sig`/`Ver`, por qué ECDSA P-256, por qué id y email en el mensaje y la etiqueta de contexto, y «Lo que este paso no protege» (servidor comprometido, confianza en el primer uso); actualizar el paso 9 (`K_U` ya está firmada) y «Trabajo futuro»
- [x] 7.3 [claude] `docs/primera-memoria/manual-de-usuario.md` (generar las claves del servidor) y `docs/primera-memoria/stack-tecnologico.md` (ECDSA P-256 de `node:crypto` y Web Crypto, sin librerías nuevas)
- [x] 7.4 [claude] `docs/criptografia-implementada.md`: `signing-service.js`, `certificados.js` y los scripts en «Dónde está el código»; operación «Certificar y verificar una clave pública (paso 11)» paso a paso; ejemplo con valores reales del empleado de prueba reproducible con `scripts/certificado-clave.mjs` (incluido `--alterar`); fila nueva en «Qué es provisional y qué falta»
- [x] 7.5 [claude] `docs/glosario-simbolos-diagramas.md`: `K_S`, `k_S`, `M_U`, `σ_U`
- [x] 7.7 [claude] `docs/diagrama-secuencia-certificacion-claves.md`: diagramas Mermaid del alta con certificación, de la consulta de claves certificadas y de la verificación en el cliente (válida y clave sustituida), con el mismo estilo y capas que los diagramas existentes
- [x] 7.8 [claude] `docs/codigo-explicado/paso-11-certificacion-claves.md`: extractos del código real (`signing-service.js`, `certificados.js`, alta en `user-admin-service.js`, ruta `public-keys`, `vite.config.js`) comentados línea a línea, con la notación de la memoria
- [x] 7.9 [claude] Justificación de algoritmos (ECDSA P-256, SHA-256, formato P1363, mensaje JSON con etiqueta) en la memoria y en el extracto de código, con la tabla de alternativas de D1
- [x] 7.6 [claude] Revisar `signing-service.js` y `certificados.js` (algoritmo, formato de firma, mensaje con etiqueta) y la sección de la memoria antes de archivar
  - Nota: era [equipo]; el equipo la delegó en Claude el 24-nov-2026. Revisión en `docs/revisiones/paso-11-revision-criptografica.md`: aprobada, con 20 comprobaciones y 6 hallazgos. Corregido H2 (el cliente exige 2048 bits en `K_U`); se añaden tests para H1 (maleabilidad de ECDSA) y H4 (renombrar no rompe el certificado).

## Workflow follow-up

- Archivar con `/opsx:archive` cuando los grupos 1 a 7 estén hechos. Al
  archivar, `certificacion-claves` pasa a ser spec principal.
- Siguiente: `paso-12-grupos` (ver el roadmap).
- Cuando el equipo retome `paso-2-middleware-jwt` 3.2 a 3.4, puede usar este
  mismo par (ES256).
