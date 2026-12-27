import { type VariantProps, cva } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const styles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary text-on-primary not-disabled:hover:bg-primary-hover",
        secondary: "border border-control bg-surface text-text not-disabled:hover:bg-subtle",
        ghost: "text-text not-disabled:hover:bg-subtle",
        danger: "bg-danger text-on-danger not-disabled:hover:opacity-90",
        link: "text-primary underline underline-offset-3 not-disabled:hover:text-primary-hover",
      },
      size: { md: "h-9 px-4", sm: "h-8 px-3 text-[13px]", icon: "size-9", inline: "h-auto min-h-6" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

interface Props extends ComponentProps<"button">, VariantProps<typeof styles> {
  asChild?: boolean;
  loading?: boolean;
}

export function Button({ variant, size, asChild, loading, className, children, disabled, ...props }: Props) {
  const classes = cn(styles({ variant, size }), className);
  if (asChild) return <Slot.Root className={classes} {...props}>{children}</Slot.Root>;
  return (
    <button type="button" className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
