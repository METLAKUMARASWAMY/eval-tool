import {
  Ban, CircleCheck, CircleDashed, CirclePause, CircleX, Eye, Globe, LoaderCircle, type LucideIcon, UserCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

const TONES = {
  neutral: "bg-subtle text-muted",
  info: "bg-primary-soft text-primary",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};
export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-sm px-2 text-xs font-medium whitespace-nowrap", TONES[tone])}>
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

const STATUS = {
  UPLOADED: ["Uploaded", "neutral", CircleDashed],
  PACKED: ["Packed", "neutral", CircleDashed],
  ON_HOLD: ["On hold", "warning", CirclePause],
  DISQUALIFIED: ["Disqualified", "danger", Ban],
  QUEUED: ["Queued", "neutral", CircleDashed],
  EVALUATING: ["Evaluating", "info", LoaderCircle],
  VERIFYING: ["Verifying", "info", LoaderCircle],
  AUTO_FINALISED: ["Auto-finalised", "success", CircleCheck],
  NEEDS_REVIEW: ["Needs review", "warning", Eye],
  MANUALLY_FINALISED: ["Manually finalised", "success", UserCheck],
  PUBLISHED: ["Published", "success", Globe],
  FAILED: ["Failed", "danger", CircleX],
  /** Only Viewers get this one. */
  NOT_RANKED: ["Not ranked", "neutral", CircleDashed],
} as const satisfies Record<string, readonly [string, Tone, LucideIcon]>;
export type Status = keyof typeof STATUS;
export const STATUSES = Object.keys(STATUS) as Status[];

/** Always an icon and words, never colour alone. */
export function StatusBadge({ status }: { status: Status }) {
  const [label, tone, icon] = STATUS[status];
  return <Badge tone={tone} icon={icon}>{label}</Badge>;
}

export type Judge = "A" | "B";

export function JudgeMark({ judge, className }: { judge: Judge; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid size-5 shrink-0 place-items-center rounded-sm text-xs font-semibold",
        judge === "A" ? "bg-judge-a text-on-judge-a" : "bg-judge-b text-on-judge-b",
        className,
      )}
    >
      {judge}
    </span>
  );
}

export const JudgeName = ({ judge }: { judge: Judge }) => (
  <span className="inline-flex items-center gap-2 font-medium">
    <JudgeMark judge={judge} />
    Judge {judge}
  </span>
);

export const JudgeLabel = ({ judge, model }: { judge: Judge; model: string }) => (
  <span className="flex min-w-0 items-center gap-2"><JudgeMark judge={judge} /><span className="min-w-0"><span className="font-medium">Judge {judge}</span><span className="block truncate text-xs text-muted">{model}</span></span></span>
);
