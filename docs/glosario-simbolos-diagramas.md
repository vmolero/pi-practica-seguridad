# Correspondencia entre los símbolos de los diagramas y el glosario de clase

Esta tabla relaciona cada símbolo de los diagramas de secuencia con el término
y la notación que usan los apuntes de la asignatura (temas 1 a 4):

- [diagrama-secuencia-alta-usuario.md](diagrama-secuencia-alta-usuario.md) (**Alta**)
- [diagrama-secuencia-login.md](diagrama-secuencia-login.md) (**Login**)
- [diagrama-secuencia-crear-tarjeta.md](diagrama-secuencia-crear-tarjeta.md) (**Tarjeta**)

Temas de referencia:

- **T1:** Fundamentos de la protección de la información.
- **T2:** Introducción a la criptografía.
- **T3.1:** Criptografía simétrica: cifrado en flujo.
- **T3.2:** Criptografía simétrica: cifrado en bloque.
- **T4:** Criptografía con teoría de números.

## 1. Elementos de un criptosistema

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| `m_num`, `m_cad`, `m_cvv` | Texto en claro (mensaje en claro) | `m` | T1, T3, T4 | Tarjeta |
| `k_U` antes de cifrarla, `K_t` antes de envolverla | Texto en claro: lo que se cifra es una clave, pero para el algoritmo es el mensaje | `m` | T1, T4 | Alta, Tarjeta |
| `c_num`, `c_cad`, `c_cvv`, `c_kU`, `w_U` | Criptograma (texto cifrado) | `c` | T1 a T4 | Alta, Login, Tarjeta |
| `E_k(m)` | Transformación (función) de cifrado con la clave `k` | `Ek` | T1 | Todos |
| `D_k(c)` | Transformación de descifrado con la clave `k` | `Dk` | T1 | Login, Tarjeta |
| `K_L`, `K_D`, `K_t` | Clave, un elemento del espacio de claves | `k ∈ K` | T1 | Todos |
| Valores de 128 bits de `K_D` y de 256 bits de `K_t` | Tamaño del espacio de claves: 2¹²⁸ o 2²⁵⁶ claves posibles | `K` | T1 | Todos |
| HTTPS/TLS entre el cliente y la API | Canal seguro frente a canal inseguro | — | T1 | Todos |
| Cliente → servidor | Emisor → receptor (A → B, Alicia y Benito) | `A`, `B` | T1, T4 | Todos |
| Atacante que prueba contraseñas («fuerza bruta») | Criptoanalista, ataque de fuerza bruta | — | T1 | Alta, Login |

## 2. Criptografía simétrica (AES y modos de operación)

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| AES-128 (`K_D`), AES-256 (`K_t`) | Algoritmo AES (Rijndael): bloque de 128 bits y clave de 128 bits (10 rondas) o de 256 bits (14 rondas) | AES128, AES256 | T3.2 | Todos |
| `K_D`, `K_t` | Clave secreta de un criptosistema simétrico (la misma para cifrar y descifrar) | `k` | T1, T3 | Alta, Login, Tarjeta |
| CBC | Modo de encadenamiento de bloques cifrados (Cipher Block Chaining); se usa para `c_kU` | `c1 = Ek(m1⊕VI)`, `ci = Ek(mi⊕ci-1)` | T3.2 | Alta, Login |
| `VI`, `VI_num`, `VI_cad`, `VI_cvv` | Vector de inicialización: un número aleatorio que puede ser público (16 bytes en CBC, 12 en GCM) | `VI` | T3.2 | Todos |
| Relleno al cifrar con CBC | Relleno (padding) del último bloque | — | T3.2 | Alta, Login |
| Relleno con espacios antes de GCM | No es el relleno de bloque: GCM no lo necesita. Sirve para que el tamaño del cifrado no revele la longitud del valor | — | — | Tarjeta |
| AES-GCM (paso 10) | Cifrado autenticado: se basa en el modo contador (CTR) y añade una etiqueta de 128 bits que detecta cambios | `[nonce ‖ contador]` | T3.2 (solo CTR) | Tarjeta |
| `AAD_x` (`"<id>:<campo>"`) | Datos asociados: se autentican con la etiqueta pero no se cifran; ligan cada valor a su tarjeta y a su campo | — | No aparece en los apuntes | Tarjeta |
| `←` aleatorio (`VI`, `K_t`, `sal`, `r`) | Número aleatorio (secuencias pseudoaleatorias) | — | T3.1 | Todos |
| `‖` | Concatenación (en el modo CTR, `[nonce ‖ contador]`) | `‖` | T3.2 | Alta, Login |

## 3. Criptografía de clave pública (RSA)

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| `K_U = (n, e)` | Clave pública del usuario | `KA`, `KB` (`K = e`) | T4 | Alta, Login, Tarjeta |
| `k_U = d` | Clave privada del usuario | `kA`, `kB` (`k = d`) | T4 | Alta, Login, Tarjeta |
| `E_K_U(x)` | Cifrado con la clave pública del receptor: `c = m^e mod n` | `EKB(m)` | T4 | Login, Tarjeta |
| `D_k_U(c)` | Descifrado con la clave privada: `m = c^d mod n` | `DkB(c)` | T4 | Login, Tarjeta |
| `p`, `q` | Números primos grandes, elegidos al azar y secretos | `p`, `q` | T4 | Alta |
| `n = p·q` | Módulo RSA (problema de la factorización) | `n` | T4 | Alta |
| `Φ(n) = (p−1)(q−1)` | Función de Euler | `Φ(n)` | T4 | Alta |
| `e`, `mcd(e, Φ(n)) = 1` | Exponente público, primo con `Φ(n)` | `e` | T4 | Alta |
| `d = e⁻¹ mod Φ(n)` | Exponente privado: inverso de `e` módulo `Φ(n)` | `d·e mod Φ(n) = 1` | T2, T4 | Alta |
| `K_t` envuelta con `w_U = E_K_U(K_t)` | Clave de sesión (simétrica): la criptografía asimétrica solo cifra la clave de sesión | — | T4 | Tarjeta |
| `w_V = E_K_V(K_t)` (compartir en la fase 2) | Cifrar con la clave pública de cada receptor | `EKB` | T4 | Tarjeta |

## 4. Servicios de seguridad

| Lo que hace el diagrama | Término de clase | Tema |
|---|---|---|
| Cifrar los datos de la tarjeta y la clave privada | Confidencialidad | T1, T2 |
| Comprobar `K_L` en el login | Autenticidad | T1, T2 |
| Detectar si se ha modificado `c_x` (AES-GCM, paso 10) o `c_kU` (pendiente: CBC no lo hace) | Integridad | T1, T2 |

## 5. Símbolos que no aparecen en los temas 1 a 4

Estos símbolos se usan en los diagramas, pero los apuntes de los temas 1 a 4
no los definen. Por el título de los apuntes, se verán en temas posteriores o
salen de las anotaciones de clase.

| Símbolo en los diagramas | Qué es | Dónde se verá u origen |
|---|---|---|
| `H(x)` (SHA3-256) | Función resumen (hash) | T5 *Funciones resumen* y anotaciones de clase |
| `KDF(x, sal)` (scrypt, bcrypt o Argon2) | Hash lento para guardar contraseñas | T5 y anotaciones de clase |
| `sal`, `sal_falsa` | Valor aleatorio por usuario que se añade antes del hash | Anotaciones de clase |
| `pimienta` | Valor aleatorio común a todos los usuarios, fuera de la base de datos | Anotaciones de clase |
| `h_L`, `h'_L` | Resumen guardado y resumen calculado de `K_L` | T5 |
| `=ct` | Comparación en tiempo constante | Práctica de implementación |
| `JWT` | Token de sesión firmado por el servidor | T6 *Firma digital* y T7 *Identidad digital* |
| Reto-respuesta firmado con `k_U` (mejora) | Autenticación con firma | T6 y T7 |
| Relleno OAEP de RSA | Relleno aleatorio para RSA | No aparece en los apuntes |
| `id` (UUID v4 de la tarjeta) | Identificador de la tarjeta, generado en el navegador; entra en `AAD_x` | No es criptográfico |

## Posibles confusiones con la notación de clase

- **Mayúscula y minúscula de la clave.** En clase, `K` (mayúscula) es la clave
  pública y `k` (minúscula) la privada. Los diagramas siguen ese criterio:
  `K_U` es la pública y `k_U` la privada. En cambio, `K_L`, `K_D` y `K_t` son
  claves simétricas y van en mayúscula. Si se quiere evitar la ambigüedad en
  la memoria, se pueden escribir en minúscula (`k_L`, `k_D`, `k_t`).
- **`r`.** En el tema 4 `r = DkA(m)` es el resultado de «descifrar» con la
  clave privada para autenticar al emisor (la idea de la firma). En el login,
  `r` es solo un valor aleatorio de prueba. Conviene renombrarlo (por ejemplo,
  `m_prueba`) para no confundirlos.
- **`c`.** En clase `c` es siempre un criptograma. En los diagramas se
  mantiene: todo lo que empieza por `c_` está cifrado.

## Firma digital y certificación de claves (paso 11)

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| `(K_S, k_S)` | Par de claves del servidor para firmar: la privada firma, la pública verifica | `KA`, `kA` | T6 | Certificación |
| `Sig_kS(M)` | Firma digital: se firma el resumen del mensaje con la clave privada | `S = Dk(h(M))` | T5, T6 | Certificación |
| `Ver_KS(M, σ)` | Verificación de la firma con la clave pública del firmante | `Ek(S) = h(M)` | T6 | Certificación |
| ECDSA P-256 | Firma de curva elíptica, logaritmo discreto en una curva de 256 bits | — | T4, T6 | Certificación |
| `G`, `n` | Punto generador de la curva y su orden (primo) | — | T4 | Certificación |
| `M_U` | Mensaje firmado: etiqueta, id, email y `K_U` | `M` | T6 | Certificación |
| `σ_U` | Certificado de la clave pública de U: firma del servidor que la ata a U | Certificado digital | T7 | Certificación |
| SHA-256 en la firma | Función resumen | `h(M)` | T5 | Certificación |

## Clave de grupo (paso 13)

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| `K_G` | Clave simétrica (secreta) compartida por los miembros de un grupo; AES-256 aleatoria | `K` | T2, T3 | Clave de grupo |
| `w_G,U` | `K_G` cifrada (envuelta) con la clave pública de U: `w_G,U = E_K_U(K_G)`; solo `k_U` la abre | `EKB(m)` | T4 | Clave de grupo |
| `v` (`keyVersion`) | Versión de `K_G`; empieza en 1 y sube al rotar (paso 16) | — | No es criptográfico | Clave de grupo |
| `L_v` | Etiqueta (*label*) de RSA-OAEP: `"pi-tarjetas/clave-grupo/v1:v<v>"`. Entra en el relleno; si no coincide al descifrar, falla. Separa las envolturas de grupo de las de tarjeta y fija la versión | — | No aparece en los apuntes | Clave de grupo |
| `RSA-OAEP⁻¹` | Descifrado RSA con relleno OAEP con la clave privada: `K_G = D_k_U(w_G,U)` | `DkB(c)` | T4 | Clave de grupo |
| Envolver (*wrap*) una clave | Cifrar una clave con otra clave; `CryptoKey` con usos `wrapKey`/`unwrapKey` | — | T2, T4 | Clave de grupo |

## Tarjetas de grupo (paso 14)

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| `w_t,G` | `K_t` cifrada (envuelta) con la clave de grupo: `w_t,G = E_K_G(K_t)` con AES-256-GCM; 32 bytes cifrados + 16 de etiqueta = 48 bytes. Cualquier miembro la abre con `K_G` | `EK(m)` | T2, T3 | Tarjeta de grupo |
| `VI_w` | Vector de inicialización (*nonce*) de 12 bytes de la envoltura, aleatorio y distinto del de cada valor | `VI` | T3 | Tarjeta de grupo |
| `AAD_w` | Datos asociados de la envoltura: `"tarjeta:<id>:v<v>"`. No se cifran, pero entran en la etiqueta GCM: atan la envoltura a su tarjeta y a la versión de `K_G`, y el prefijo la separa de la del contrato (paso 15) | — | No aparece en los apuntes (cifrado autenticado con datos asociados, AEAD) | Tarjeta de grupo |
| `AES-256-GCM⁻¹` / `unwrapKey` | Descifrado autenticado: si la etiqueta no cuadra (otra clave, otro AAD, bytes cambiados), falla sin devolver nada | `DK(c)` | T3 | Tarjeta de grupo |
| Vista en claro | Mostrar el número, la caducidad y el CVV descifrados de una tarjeta durante 30 s; no es una operación criptográfica nueva | — | No es criptográfico | Tarjeta de grupo |

## Contrato de corresponsabilidad (paso 15)

| Símbolo en los diagramas | Término de clase | Notación de clase | Tema | Diagramas |
|---|---|---|---|---|
| `contrato` | Texto en claro: la plantilla rellenada con el grupo, los miembros, el administrador y la fecha (UTF-8, como mucho 32 KiB) | `m` | T1 | Contrato |
| `K_C` | Clave simétrica (secreta) del contrato: AES-256 aleatoria, una por contrato. Solo existe en el navegador | `K` | T2, T3 | Contrato |
| `VI_C` | Vector de inicialización (*nonce*) de 12 bytes con el que se cifra el contrato, aleatorio | `VI` | T3 | Contrato |
| `c_C` | Criptograma del contrato: `c_C = E_K_C(contrato)` con AES-256-GCM y `AAD_C`; mide `\|contrato\| + 16` bytes (etiqueta) | `c`, `EK(m)` | T1, T3 | Contrato |
| `AAD_C` | Datos asociados del contrato: `"contrato:<G>"`, con `G` el id del grupo. Atan `c_C` a su grupo | — | No aparece en los apuntes (AEAD) | Contrato |
| `VI_w` | Vector de inicialización de 12 bytes de la envoltura, aleatorio y distinto de `VI_C` (el mismo símbolo que en las tarjetas de grupo) | `VI` | T3 | Contrato |
| `w_C,G` | `K_C` cifrada (envuelta) con la clave de grupo: `w_C,G = E_K_G(K_C)` con AES-256-GCM y `AAD_w`; 32 + 16 = 48 bytes. Cualquier miembro la abre con `K_G` | `EK(m)` | T2, T3 | Contrato |
| `AAD_w` del contrato | Datos asociados de la envoltura: `"contrato:<G>:v<v>"`. Atan `w_C,G` al grupo y a la versión de `K_G`; el prefijo `contrato:` la separa de las envolturas de tarjeta (`"tarjeta:<id>:v<v>"`), aunque las dos usan `K_G` | — | No aparece en los apuntes (AEAD) | Contrato |
| `h_C` | Resumen del contrato: `h_C = SHA-256(contrato)`, 32 bytes. Se guarda en claro para la firma de los miembros (fase siguiente) y el navegador lo recalcula al descargar | `h(M)` | T5 | Contrato |
| Huella | `h_C` en hexadecimal, en grupos de 4 caracteres, para que los miembros comparen sus copias | — | T5 | Contrato |
