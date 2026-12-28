import { FileArchive, type LucideIcon } from "lucide-react";
import { type DragEvent, useState } from "react";
import { cn } from "@/lib/cn";

/** A real file input inside a label, so it works by keyboard, click and drag and drop. */
export function ZipPicker({ label, hint, multiple, accept = ".zip,application/zip", icon: Icon = FileArchive, onFiles }: { label: string; hint?: string; multiple?: boolean; accept?: string; icon?: LucideIcon; onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <label
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn("grid cursor-pointer justify-items-center gap-1 rounded-md border border-dashed border-control px-4 py-6 text-center hover:bg-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary", over && "border-primary bg-primary-soft")}
    >
      <input type="file" accept={accept} multiple={multiple} className="sr-only"
        onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <Icon className="mb-1 size-6 text-muted" aria-hidden />
      <span className="font-medium text-primary">{label}</span>
      {hint && <span className="text-[13px] text-muted">{hint}</span>}
    </label>
  );
}
