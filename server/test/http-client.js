import assert from 'node:assert/strict';
import { loginKeyFor } from './helpers.js';

const EMPLOYEE_LOGIN_KEY = await loginKeyFor('demo1234');
const ADMIN_LOGIN_KEY = await loginKeyFor('admin1234');

/**
 * Cliente HTTP mínimo contra un servidor de pruebas (startTestServer).
 * `loginAs(email, password)` deriva K_L como el navegador y devuelve el token.
 */
export function createClient(server) {
  async function login(email, loginKey) {
    const response = await fetch(`${server.baseUrl}/api/public/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, loginKey }),
    });
    return { status: response.status, token: response.ok ? (await response.json()).token : null };
  }

  function request(method, path, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(`${server.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  return {
    login,
    request,
    loginAs: async (email, password) => (await login(email, await loginKeyFor(password))).token,
    adminToken: async () => (await login('admin@empresa.com', ADMIN_LOGIN_KEY)).token,
    employeeToken: async () => (await login('empleado@empresa.com', EMPLOYEE_LOGIN_KEY)).token,
  };
}

/** Espera la respuesta, comprueba el estado y, si se da, el cuerpo JSON. */
export async function expectResponse(responsePromise, status, body) {
  const response = await responsePromise;
  assert.equal(response.status, status);
  if (body !== undefined) assert.deepEqual(await response.json(), body);
  return response;
}
