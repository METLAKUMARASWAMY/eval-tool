import { ConfirmDialog } from "@/components/ui/confirm";
import { ApiError } from "@/lib/api";

/** The server says this when the projects were compared, also if the page has not heard of it yet. */
export const mustConfirm = (error: Error | null) => error instanceof ApiError && error.code === "CONFIRM_COMPARE_AGAIN";

interface Props { open: boolean; onClose: () => void; confirm: string; busy: boolean; error?: Error | null; onConfirm: () => void }
export const CompareAgain = (props: Props) => (
  <ConfirmDialog {...props} title="Compare all projects again?">
    The projects were already compared. They are compared again with the new starter code. Teams that match only because of it are released. New matches go on hold, and their scores are taken back until you decide. Your earlier decisions stay.
  </ConfirmDialog>
);
