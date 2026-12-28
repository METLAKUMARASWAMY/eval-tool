import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/states";

interface Props { open: boolean; onClose: () => void; title: string; children: ReactNode; confirm: string; danger?: boolean; busy: boolean; error?: Error | null; /** The button that changes nothing. */ keep?: string; onConfirm: () => void }

/** Asks before something that is hard to undo. */
export const ConfirmDialog = ({ open, onClose, title, children, confirm, danger, busy, error, keep = "Cancel", onConfirm }: Props) => (
  <Dialog open={open} onOpenChange={(next) => !next && onClose()} title={title} description={children}
    footer={<><Button onClick={onClose}>{keep}</Button><Button variant={danger ? "danger" : "primary"} loading={busy} onClick={onConfirm}>{confirm}</Button></>}>
    {error && <Notice tone="danger" role="alert">{error.message}</Notice>}
  </Dialog>
);
