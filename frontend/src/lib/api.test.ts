import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, api } from "@/lib/api";

const reply = (status: number, body: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => { vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset(); document.cookie = "csrf_token=abc"; });
afterEach(() => { document.cookie = "csrf_token=; max-age=0"; });

it("sends the CSRF header on changes only", async () => {
  fetchMock.mockImplementation(async () => reply(200));
  await api("GET", "/x");
  await api("POST", "/x", { a: 1 });
  const headers = fetchMock.mock.calls.map(([, init]) => init!.headers as Record<string, string>);
  expect(headers[0]).not.toHaveProperty("X-CSRF-Token");
  expect(headers[1]).toMatchObject({ "X-CSRF-Token": "abc" });
});

it("refreshes once for several expired requests, then repeats them", async () => {
  let fresh = false;
  fetchMock.mockImplementation(async (url) => {
    if (String(url).endsWith("/auth/refresh")) { fresh = true; return reply(200); }
    return fresh ? reply(200, { ok: true }) : reply(401);
  });
  await expect(Promise.all([api("GET", "/a"), api("GET", "/b")])).resolves.toEqual([{ ok: true }, { ok: true }]);
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/refresh"))).toHaveLength(1);
});

it("shows the server's plain message, and a friendly one when offline", async () => {
  fetchMock.mockResolvedValueOnce(reply(409, { error: { code: "EMAIL_IN_USE", message: "Already exists.", request_id: "r1" } }));
  await expect(api("POST", "/users", {})).rejects.toMatchObject({ status: 409, message: "Already exists.", requestId: "r1" });
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(api("GET", "/x")).rejects.toBeInstanceOf(ApiError);
});

it("explains the replies of the web server, which have no message of ours", async () => {
  for (const [status, message] of [[413, /too large/], [502, /not available/], [503, /not available/], [504, /too long/]] as const) {
    fetchMock.mockResolvedValueOnce(new Response("<html></html>", { status }));
    await expect(api("GET", "/x")).rejects.toMatchObject({ status, message: expect.stringMatching(message) });
  }
});
