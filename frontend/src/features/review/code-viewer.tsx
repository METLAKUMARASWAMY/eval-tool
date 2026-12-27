import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { CodeLines } from "@/components/ui/code-lines";
import type { CodeTarget } from "@/features/review/types";

export function CodeViewer({ files, target, onClose }: { files: Record<string, string[]>; target: CodeTarget; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const lines = files[target.file];
  const { from, to = from } = target;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, [target]);

  return (
    <section aria-label="Code viewer" className="overflow-hidden rounded-md border bg-surface shadow-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
        <Button size="sm" onClick={onClose}><ArrowLeft aria-hidden />Back to judges</Button>
        <h2 ref={heading} tabIndex={-1} className="min-w-0 scroll-mt-20 font-mono text-[13px] font-medium break-all outline-none">
          {target.file}{from && <span className="font-sans text-muted"> {from === to ? `line ${from}` : `lines ${from} to ${to}`}</span>}
        </h2>
      </div>
      {lines ? (
        <CodeLines lines={lines} marked={from ? [[from, to!]] : []} label={`Contents of ${target.file}`} />
      ) : <p className="p-5 text-muted">This file is not in the packed project, so it cannot be shown.</p>}
    </section>
  );
}
