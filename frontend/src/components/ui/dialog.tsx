import { X } from "lucide-react";
import { Dialog as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  side?: "center" | "left";
  /** For forms that need more room. */
  wide?: boolean;
}

export function Dialog({ open, onOpenChange, title, description, children, footer, side = "center", wide }: Props) {
  return (
    <Radix.Root open={open} onOpenChange={onOpenChange}>
      <Radix.Portal>
        {/* Not Radix.Overlay: it adds an inline <style>, which our security policy blocks. */}
        <div aria-hidden data-dialog-backdrop className="fixed inset-0 z-40 bg-overlay" />
        <Radix.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn(
            "fixed z-50 bg-surface shadow-pop",
            side === "left"
              ? "inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto p-3"
              : "top-1/2 left-1/2 max-h-[85dvh] -translate-1/2 overflow-y-auto rounded-md border p-6",
            side === "center" && (wide ? "w-[min(48rem,calc(100vw-2rem))]" : "w-[min(32rem,calc(100vw-2rem))]"),
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <Radix.Title className={cn("text-lg font-semibold", side === "left" && "px-2 py-1 text-base")}>{title}</Radix.Title>
            <Radix.Close asChild>
              <Button variant="ghost" size="icon" className="-mt-1 -mr-2" aria-label="Close"><X /></Button>
            </Radix.Close>
          </div>
          {description && <Radix.Description asChild><div className="mt-1 text-muted">{description}</div></Radix.Description>}
          {children && <div className="mt-4">{children}</div>}
          {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
