export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId = "",
  ) {
    super(message);
  }
}

const cookie = (name: string) =>
  document.cookie
    .split("; ")
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? "";

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRF-Token"] = cookie("csrf_token");
  try {
    return await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "We could not reach the server. Check your connection and try again.");
  }
}

let refreshing: Promise<boolean> | undefined;

/** Only one refresh at a time in this tab, and across tabs where the browser supports locks. */
function refresh(): Promise<boolean> {
  const run = async () => (await send("POST", "/auth/refresh")).ok;
  refreshing ??= (navigator.locks ? navigator.locks.request("auth-refresh", run) : run()).finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

const NO_REFRESH = new Set(["/auth/login", "/auth/refresh", "/auth/logout"]);

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response = await send(method, path, body);
  if (response.status === 401 && !NO_REFRESH.has(path) && cookie("csrf_token")) {
    // Another tab may have refreshed already, so try again even if this refresh was refused.
    await refresh();
    response = await send(method, path, body);
  }
  if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;
  const error = await response.json().then((b) => b?.error, () => undefined);
  throw new ApiError(
    response.status,
    error?.code ?? "REQUEST_FAILED",
    error?.message ?? "The server could not complete this. Please try again.",
    error?.request_id,
  );
}
