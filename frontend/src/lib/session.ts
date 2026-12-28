import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";

export type Role = "ADMIN" | "REVIEWER" | "VIEWER";
export const ROLE_LABEL: Record<Role, string> = { ADMIN: "Admin", REVIEWER: "Reviewer", VIEWER: "Viewer" };

export interface Me {
  id: string;
  name: string;
  email: string;
  role: Role;
  must_change_password: boolean;
}

/** Remembers only that somebody was signed in here, so an ended session can be explained after a reload. */
const HINT = "was-signed-in";
export const wasSignedIn = () => { try { return localStorage.getItem(HINT) === "1"; } catch { return false; } };
export function rememberSignedIn(signedIn: boolean) {
  try { if (signedIn) localStorage.setItem(HINT, "1"); else localStorage.removeItem(HINT); } catch { /* Storage is blocked. Only the explanation is missing then. */ }
}

/** `data` is null when nobody is signed in. */
export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: () =>
      api<Me>("GET", "/auth/me").then((me) => { rememberSignedIn(true); return me; }).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }),
    staleTime: 60_000,
    // While the server cannot be reached, look again. After a restart the page comes back by itself.
    refetchInterval: (query) => (query.state.status === "error" ? 3000 : false),
  });

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<void>("POST", "/auth/logout").catch((error: unknown) => {
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }),
    onSuccess: () => {
      rememberSignedIn(false);
      // Keep the "me" query, because the page is watching it. Remove everything else.
      client.setQueryData(["me"], null);
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== "me" });
    },
  });
}
