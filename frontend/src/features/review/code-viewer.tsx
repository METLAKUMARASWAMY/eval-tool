import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { CodeTarget } from "@/features/review/types";
import { cn } from "@/lib/cn";

/** Submitted code is untrusted. React shows it as plain text only. */
export function CodeViewer({ files, target, onClose }: { files: Record<string, string[]>; target: CodeTarget; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const firstLine = useRef<HTMLLIElement>(null);
  const lines = files[target.file];
  const { from, to = from } = target;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "nearest" });
    if (box.current && firstLine.current) box.current.scrollTop = Math.max(0, firstLine.current.offsetTop - 72);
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
        <div ref={box} tabIndex={0} role="region" aria-label={`Contents of ${target.file}`} className="relative max-h-[calc(100dvh-14rem)] min-h-60 overflow-auto py-2">
          <ol className="w-max min-w-full font-mono text-[13px] leading-6">
            {lines.map((line, index) => {
              const number = index + 1;
              const marked = from !== undefined && number >= from && number <= to!;
              return (
                <li key={number} ref={number === from ? firstLine : undefined} aria-current={marked ? "location" : undefined}
                  className={cn("flex border-l-3 border-transparent pr-6", marked && "border-primary bg-primary-soft")}>
                  <span className={cn("nums w-12 shrink-0 pr-4 text-right select-none", marked ? "text-primary" : "text-muted")}>{number}</span>
                  <span className="whitespace-pre">{line || " "}</span>
                </li>
              );
            })}
          </ol>
        </div>
      ) : <p className="p-5 text-muted">This file is not in the packed project, so it cannot be shown.</p>}
    </section>
  );
}
