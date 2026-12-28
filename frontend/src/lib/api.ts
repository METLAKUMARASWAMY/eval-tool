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

async function ask(method: string, path: string, body?: unknown): Promise<Response> {
  let response = await send(method, path, body);
  if (response.status === 401 && !NO_REFRESH.has(path) && cookie("csrf_token")) {
    // Another tab may have refreshed already, so try again even if this refresh was refused.
    await refresh();
    response = await send(method, path, body);
  }
  if (!response.ok) throw toError(response.status, await response.json().catch(() => undefined));
  return response;
}

/** Downloads a file with the name that the server gives it. A plain link could not refresh the session. */
export async function download(path: string): Promise<void> {
  const response = await ask("GET", path);
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = name ? decodeURIComponent(name) : "report";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export async function api<T>(method: string, path: string, body?: unknown, reply: "json" | "text" = "json"): Promise<T> {
  const response = await ask(method, path, body);
  if (response.status === 204) return undefined as T;
  return (await response[reply]()) as T;
}

/** For replies that come from the web server in front of the app, which knows no messages of ours. */
const PLAIN: Record<number, string> = {
  413: "This file is too large. A team project can have at most 100 MB, a file for the problem statement 20 MB.",
  502: "The server is starting or not available. Wait a moment and try again.",
  503: "The server is starting or not available. Wait a moment and try again.",
  504: "The server took too long to answer. Wait a moment and try again.",
};

function toError(status: number, body?: { error?: { code?: string; message?: string; request_id?: string } }) {
  const { code = "REQUEST_FAILED", message = PLAIN[status] ?? "The server could not complete this. Please try again.", request_id } = body?.error ?? {};
  return new ApiError(status, code, message, request_id);
}

/** Sends one file as the request body. XMLHttpRequest, because fetch cannot report upload progress. */
export async function uploadFile<T>(method: "POST" | "PUT", path: string, file: File, names: Record<string, string>, onProgress: (part: number) => void): Promise<T> {
  const attempt = () => new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, `/api/v1${path}`);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.setRequestHeader("X-CSRF-Token", cookie("csrf_token"));
    for (const [name, value] of Object.entries(names)) request.setRequestHeader(name, encodeURIComponent(value));
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () => {
      let body: unknown;
      try { body = JSON.parse(request.responseText); } catch { body = undefined; }
      resolve({ status: request.status, body });
    };
    request.onerror = () => reject(new ApiError(0, "OFFLINE", "The upload was interrupted. Check your connection and try again."));
    request.send(file);
  });
  let answer = await attempt();
  if (answer.status === 401 && cookie("csrf_token")) {
    await refresh();
    answer = await attempt();
  }
  if (answer.status >= 200 && answer.status < 300) return answer.body as T;
  throw toError(answer.status, answer.body as Parameters<typeof toError>[1]);
}
