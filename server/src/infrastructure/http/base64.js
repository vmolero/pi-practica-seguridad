// Base64 estricto (alfabeto estándar, con relleno, longitud múltiplo de 4),
// compartido por la validación de tarjetas (paso 10) y de grupos (paso 13).

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Bytes que codifica `value` si es base64 estricto; -1 si no lo es. */
export function base64Length(value) {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !BASE64.test(value)) return -1;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}
