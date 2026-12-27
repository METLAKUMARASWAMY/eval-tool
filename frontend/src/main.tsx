import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type RouteObject, RouterProvider, createBrowserRouter } from "react-router";
import { Crashed, Root, createClient } from "@/root";
import "@/styles.css";

const routes: RouteObject[] = [{ path: "*", element: <Root />, errorElement: <Crashed /> }];

// Design previews with sample data. Builds without this flag do not contain them at all.
if (import.meta.env.VITE_PREVIEW === "1") {
  const { previewRoutes } = await import("@/preview/routes");
  routes.unshift(...previewRoutes);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={createClient()}>
      <RouterProvider router={createBrowserRouter(routes)} />
    </QueryClientProvider>
  </StrictMode>,
);
