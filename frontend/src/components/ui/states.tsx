import { CircleAlert, CircleCheck, Info, Lock, type LucideIcon, RotateCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={cn("animate-pulse rounded-sm bg-subtle", className)} />
);

export function LoadingRows({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" className="grid gap-3 p-5">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
    </div>
  );
}

function Message({ icon: Icon, title, children, action, alert, page }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode; alert?: boolean; /** It replaces the whole page, so its title is the main heading. */ page?: boolean }) {
  const Title = page ? "h1" : "p";
  return (
    <div role={alert ? "alert" : undefined} className="grid justify-items-center gap-1 px-6 py-10 text-center">
      <Icon className="mb-2 size-6 text-muted" aria-hidden />
      <Title className="text-base font-semibold">{title}</Title>
      <div className="max-w-md text-muted">{children}</div>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const EmptyState = ({ title, children, action, icon = Info, page }: { title: string; children: ReactNode; action?: ReactNode; icon?: LucideIcon; page?: boolean }) => (
  <Message page={page} icon={icon} title={title} action={action}>{children}</Message>
);

export function ErrorState({ message, reference, page, onRetry }: { message: string; reference?: string; page?: boolean; onRetry: () => void }) {
  return (
    <Message page={page} alert icon={CircleAlert} title="This did not load" action={<Button onClick={onRetry}><RotateCw aria-hidden />Try again</Button>}>
      {message}
      {reference && <span className="mt-1 block text-xs">Reference for support: <code className="font-mono">{reference.slice(0, 8)}</code></span>}
    </Message>
  );
}

export const NoPermission = ({ page = true }: { page?: boolean }) => (
  <Message page={page} icon={Lock} title="You do not have access to this page">
    Ask an Admin if you need it for your work.
  </Message>
);

const NOTICE = {
  info: ["bg-primary-soft", "text-primary", Info],
  success: ["bg-success-soft", "text-success", CircleCheck],
  warning: ["bg-warning-soft", "text-warning", TriangleAlert],
  danger: ["bg-danger-soft", "text-danger", CircleAlert],
} as const;

export function Notice({ tone = "info", children, className, role }: { tone?: keyof typeof NOTICE; children: ReactNode; className?: string; role?: "alert" | "status" }) {
  const [background, color, Icon] = NOTICE[tone];
  return (
    <div role={role} className={cn("flex items-start gap-2.5 rounded-md px-3 py-2.5", background, className)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", color)} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
