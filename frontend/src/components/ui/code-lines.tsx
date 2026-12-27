import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/** Submitted code is untrusted. React shows it as plain text only. */
export function CodeLines({ lines, marked = [], label, className }: { lines: string[]; marked?: number[][]; label: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLLIElement>(null);
  const start = marked[0]?.[0];
  useEffect(() => {
    if (box.current) box.current.scrollTop = first.current ? Math.max(0, first.current.offsetTop - 72) : 0;
  }, [lines, start]);
  return (
    <div ref={box} tabIndex={0} role="region" aria-label={label} className={cn("relative max-h-[calc(100dvh-14rem)] min-h-60 overflow-auto py-2", className)}>
      <ol className="w-max min-w-full font-mono text-[13px] leading-6">
        {lines.map((line, index) => {
          const number = index + 1;
          const isMarked = marked.some(([from = 0, to = 0]) => number >= from && number <= to);
          return (
            <li key={number} ref={number === start ? first : undefined} aria-current={isMarked ? "location" : undefined}
              className={cn("flex border-l-3 border-transparent pr-6", isMarked && "border-primary bg-primary-soft")}>
              <span className={cn("nums w-14 shrink-0 pr-4 text-right select-none", isMarked ? "text-primary" : "text-muted")}>{number}</span>
              <span className="whitespace-pre">{line || " "}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
