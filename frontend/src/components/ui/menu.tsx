import { Check } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type ComponentProps, type ReactNode, useRef } from "react";
import { cn } from "@/lib/cn";
import { giveFocusBack } from "@/lib/focus";

export function Menu({ trigger, children, align = "start" }: { trigger: ReactNode; children: ReactNode; align?: "start" | "end" }) {
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger ref={opener} asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content onCloseAutoFocus={(event) => giveFocusBack(event, opener.current)} align={align} sideOffset={6} collisionPadding={12} className="z-50 max-w-[calc(100vw-1.5rem)] min-w-56 rounded-md border bg-surface p-1 shadow-pop">
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const item = "flex min-h-9 items-center gap-2 rounded-sm px-2.5 outline-none data-highlighted:bg-subtle [&_svg]:size-4 [&_svg]:shrink-0";

export const MenuItem = ({ className, ...props }: ComponentProps<typeof DropdownMenu.Item>) => (
  <DropdownMenu.Item className={cn(item, "cursor-pointer", className)} {...props} />
);

export function MenuChoice({ checked, children, onSelect }: { checked: boolean; children: ReactNode; onSelect: () => void }) {
  return (
    <DropdownMenu.CheckboxItem checked={checked} onSelect={onSelect} className={cn(item, "cursor-pointer justify-between")}>
      {children}
      <DropdownMenu.ItemIndicator><Check className="text-primary" aria-hidden /></DropdownMenu.ItemIndicator>
    </DropdownMenu.CheckboxItem>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <DropdownMenu.Label className="px-2.5 py-1.5 text-xs text-muted">{children}</DropdownMenu.Label>
);
export const MenuSeparator = () => <DropdownMenu.Separator className="my-1 h-px bg-border" />;
