import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
        {description && <div className="mt-1 text-muted">{description}</div>}
      </div>
      {action}
    </header>
  );
}

export function Panel({ title, description, action, children, className, flush }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("min-w-0 rounded-md border bg-surface shadow-sm", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4">
        <div className="min-w-0 flex-1 basis-48">
          <h2 id={id} className="text-base font-semibold">{title}</h2>
          {description && <p className="text-[13px] text-muted">{description}</p>}
        </div>
        {action}
      </div>
      <div className={flush ? "pt-3" : "px-5 pt-3 pb-5"}>{children}</div>
    </section>
  );
}
