import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingRows } from "@/components/ui/states";
import { ChoosePasswordPage, LoginPage } from "@/features/auth/auth-page";
import { ApiError } from "@/lib/api";
import { AppRoutes } from "@/routes";
import { type Me, useMe } from "@/lib/session";

const isSignedOut = (error: unknown) => error instanceof ApiError && error.code === "NOT_AUTHENTICATED";

/** When the server says the session is over, on any screen, go back to the sign-in page. */
export function createClient(): QueryClient {
  const onError = (error: unknown) => {
    if (!isSignedOut(error) || !client.getQueryData<Me | null>(["me"])) return;
    client.setQueryData(["session-ended"], true);
    client.setQueryData(["me"], null);
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== "me" && queryKey[0] !== "session-ended" });
  };
  const client = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    // "always": without a connection a request fails at once and says so, instead of waiting silently.
    defaultOptions: { mutations: { networkMode: "always" }, queries: { networkMode: "always", retry: (count, error) => count < 1 && !isSignedOut(error) } },
  });
  return client;
}

/** Instead of the router's own page, which shows technical details to everybody. */
export const Crashed = () => (
  <main className="mx-auto max-w-xl pt-24">
    <EmptyState page icon={CircleAlert} title="This page stopped working" action={<span className="flex gap-2"><Button variant="primary" onClick={() => window.location.reload()}>Load it again</Button><Button asChild><a href="/">Go to the start page</a></Button></span>}>
      Your saved work is safe. If it happens again, tell the person who runs the server what you did.
    </EmptyState>
  </main>
);

export function Root() {
  const me = useMe();
  if (me.isPending) return <main className="mx-auto max-w-xl pt-24"><LoadingRows label="Opening the app" /></main>;
  if (me.isError) return <main className="pt-24"><ErrorState page message={me.error.message} onRetry={() => me.refetch()} /></main>;
  if (!me.data) return <LoginPage />;
  return me.data.must_change_password ? <ChoosePasswordPage /> : <AppRoutes me={me.data} />;
}
