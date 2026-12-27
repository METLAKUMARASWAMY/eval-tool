import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Loaded } from "@/components/ui/loaded";
import { packedFiles } from "@/features/evaluation/convert";
import { CodeViewer } from "@/features/review/code-viewer";
import type { CodeTarget } from "@/features/review/types";
import { api } from "@/lib/api";

/** The quoted lines, from the same text that the judges got. */
export function PackedCode({ path, target, onClose }: { path: string; target: CodeTarget; onClose: () => void }) {
  const text = useQuery({ queryKey: ["packed", path], queryFn: () => api<string>("GET", path, undefined, "text"), staleTime: Infinity });
  const files = useMemo(() => packedFiles(text.data ?? ""), [text.data]);
  return <Loaded query={text} label="Loading the code">{() => <CodeViewer files={files} target={target} onClose={onClose} />}</Loaded>;
}
