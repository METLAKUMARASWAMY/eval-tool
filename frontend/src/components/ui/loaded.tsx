import type { UseQueryResult } from "@tanstack/react-query";
import { SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, ErrorState, LoadingRows, NoPermission } from "@/components/ui/states";
import { ApiError } from "@/lib/api";

/** Shows loading, no access, not found and errors the same way everywhere. */
export function Loaded<T>({ query, label, children }: { query: UseQueryResult<T>; label: string; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.isPending) return <LoadingRows label={label} />;
  const error = query.error;
  if (error instanceof ApiError && error.status === 403) return <NoPermission />;
  if (error instanceof ApiError && error.status === 404) return <EmptyState icon={SearchX} title="Not found">It does not exist, or you do not have access to it.</EmptyState>;
  return <ErrorState message={error?.message ?? ""} reference={error instanceof ApiError ? error.requestId : undefined} onRetry={() => query.refetch()} />;
}

