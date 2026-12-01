// Talks to the backend. Mutations carry X-SU-Panel, which the server requires (protects against CSRF).
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let onSignedOut = () => {};
export function whenSignedOut(callback) {
  onSignedOut = callback;
}

export async function api(method, path, body, headers = {}) {
  const init = { method, headers: { "X-SU-Panel": "1", ...headers }, credentials: "same-origin" };
  if (body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body) || typeof body === "string") init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["Content-Type"] = "application/json";
  }
  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection.");
  }
  const type = response.headers.get("Content-Type") ?? "";
  const data = type.includes("application/json") ? await response.json().catch(() => ({})) : await response.text();
  if (response.status === 401 && !path.startsWith("/api/login") && !path.startsWith("/api/me/")) onSignedOut();
  if (!response.ok) throw new ApiError(response.status, data?.error ?? `The server answered ${response.status}.`);
  return data;
}

export const get = (path) => api("GET", path);
export const post = (path, body, headers) => api("POST", path, body, headers);
export const patch = (path, body) => api("PATCH", path, body);
export const del = (path, body) => api("DELETE", path, body);
