import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";

interface Props<T extends string> {
  legend: string;
  hideLegend?: boolean;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode }[];
  className?: string;
}

/** A small set of choices built on real radio buttons, so arrow keys work. */
export function Segmented<T extends string>({ legend, hideLegend, value, onChange, options, className }: Props<T>) {
  const name = useId();
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className={hideLegend ? "sr-only" : "mb-1.5 font-medium"}>{legend}</legend>
      <div className="flex rounded-md border border-control bg-surface p-0.5">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "flex min-h-7 flex-1 items-center justify-center gap-1.5 rounded-sm px-3 text-[13px] font-medium whitespace-nowrap has-focus-visible:outline-2 has-focus-visible:outline-primary",
              option.value === value ? "bg-primary-soft text-primary" : "text-muted hover:text-text",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
