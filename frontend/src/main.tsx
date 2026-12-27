import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type RouteObject, RouterProvider, createBrowserRouter } from "react-router";
import { ErrorState, LoadingRows } from "@/components/ui/states";
import { ChoosePasswordPage, LoginPage } from "@/features/auth/auth-page";
import { HomePage } from "@/features/home/home-page";
import { useMe } from "@/lib/session";
import "@/styles.css";

function Root() {
  const me = useMe();
  if (me.isPending) return <main className="mx-auto max-w-xl pt-24"><LoadingRows label="Opening the app" /></main>;
  if (me.isError) return <main className="pt-24"><ErrorState message={me.error.message} onRetry={() => me.refetch()} /></main>;
  if (!me.data) return <LoginPage />;
  return me.data.must_change_password ? <ChoosePasswordPage /> : <HomePage me={me.data} />;
}

const routes: RouteObject[] = [{ path: "*", element: <Root /> }];

// Design previews with sample data. Builds without this flag do not contain them at all.
if (import.meta.env.VITE_PREVIEW === "1") {
  const { previewRoutes } = await import("@/preview/routes");
  routes.unshift(...previewRoutes);
}

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <RouterProvider router={createBrowserRouter(routes)} />
    </QueryClientProvider>
  </StrictMode>,
);
