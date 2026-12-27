import type { Job } from "@/features/hackathon/data";
import { REASON_TEXT, type ReasonCode } from "@/features/review/types";

export const FLAG_LABEL: Partial<Record<string, string>> = {
  INJECTION_SUSPECTED: "Possible instructions to judges",
  TRIMMED_CORE: "Too large, partly left out",
  UNSUPPORTED_SUBMISSION: "Unsafe or no source code",
};
export const flagText = (flag: string) => REASON_TEXT[flag as ReasonCode] ?? flag;

export const REMOVED_LABEL: Record<string, string> = {
  secret_file: "Can hold passwords or keys",
  dependency_or_generated: "Libraries or generated files",
  lock_file: "Lock file",
  minified: "Minified code",
  nested_archive_not_opened: "Archive inside the ZIP, not opened",
  binary_or_media: "Images, media or binary files",
  binary_or_unknown_type: "Images, media or unknown type",
  over_1_mb: "Larger than 1 MB",
  link_or_special_file: "Link, not a real file",
  repeated_path: "Path is in the ZIP twice",
  trimmed_to_fit: "Left out to fit the size limit",
};
export const JOB_LABEL: Record<Job["kind"], string> = { PACK: "Prepare project", CHECK: "Compare all projects", STARTER: "Read starter code", EVALUATE: "Ask both judges", VERIFY: "Compare the judges" };
