import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ErrorState, LoadingRows } from "@/components/ui/states";
import { ChoosePasswordPage, LoginPage } from "@/features/auth/auth-page";
import { HomePage } from "@/features/home/home-page";
import { ApiError } from "@/lib/api";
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
    defaultOptions: { queries: { retry: (count, error) => count < 1 && !isSignedOut(error) } },
  });
  return client;
}

export function Root() {
  const me = useMe();
  if (me.isPending) return <main className="mx-auto max-w-xl pt-24"><LoadingRows label="Opening the app" /></main>;
  if (me.isError) return <main className="pt-24"><ErrorState message={me.error.message} onRetry={() => me.refetch()} /></main>;
  if (!me.data) return <LoginPage />;
  return me.data.must_change_password ? <ChoosePasswordPage /> : <HomePage me={me.data} />;
}
