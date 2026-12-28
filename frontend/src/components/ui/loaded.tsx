import type { UseQueryResult } from "@tanstack/react-query";
import { SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, ErrorState, LoadingRows, NoPermission } from "@/components/ui/states";
import { ApiError } from "@/lib/api";

/** Shows loading, no access, not found and errors the same way everywhere. */
export function Loaded<T>({ query, label, page, children }: { query: UseQueryResult<T>; label: string; /** It draws the whole page, so without data its message is the main heading. */ page?: boolean; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.isPending) return <LoadingRows label={label} />;
  const error = query.error;
  if (error instanceof ApiError && error.status === 403) return <NoPermission page={page ?? false} />;
  if (error instanceof ApiError && error.status === 404) return <EmptyState page={page} icon={SearchX} title="Not found">It does not exist, or you do not have access to it.</EmptyState>;
  return <ErrorState page={page} message={error?.message ?? ""} reference={error instanceof ApiError ? error.requestId : undefined} onRetry={() => query.refetch()} />;
}

