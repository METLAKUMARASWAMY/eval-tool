import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Badge, type Judge, type Tone, JudgeLabel } from "@/components/ui/badge";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { api } from "@/lib/api";
import { plural } from "@/lib/format";

export interface SettingsData {
  mode: "fake" | "test" | "live"; environment: "development" | "production";
  judges: { judge: Judge; model: string; server: string; context: number; price_in: number; price_out: number; tokens_per_minute: number; tokens_per_day: number }[];
  scoring: { second_round: boolean; gap_limit: number; evidence_percent: number; project_tokens: number; problem_tokens: number; answer_tokens: number; similar_from: number };
  uploads: { zip_mb: number; unpacked_mb: number; ratio: number; entries: number; problem_file_mb: number; problem_files: number; problem_pages: number; keep_days: number };
  sign_in: { password_length: number; access_minutes: number; session_days: number; login_per_minute: number; api_per_minute: number; uploads_per_hour: number; secure_cookies: boolean };
}

const count = (n: number) => n.toLocaleString("en");
const limit = (n: number) => (n ? count(n) : "No limit set");
const price = (n: number) => `$${n.toFixed(2)}`;
const MODE: Record<SettingsData["mode"], [string, Tone, string]> = {
  fake: ["Fake server", "warning", "A fake server on this computer plays the judges. No code leaves it, nothing is paid, and results cannot be published."],
  test: ["Test models", "warning", "Cheaper real models answer. Code is sent to the provider, requests cost money, and results cannot be published."],
  live: ["Real judges", "success", "The real judges answer. Code is sent to the provider, and requests cost money. Results can be published."],
};

const Rows = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="divide-y">
    {rows.map(([name, value]) => (
      <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 py-2 first:pt-0 last:pb-0">
        <dt className="text-muted">{name}</dt><dd className="nums ml-auto text-right font-medium break-words">{value}</dd>
      </div>
    ))}
  </dl>
);

export function SettingsPage() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<SettingsData>("GET", "/settings") });
  return (
    <>
      <PageHeader title="Settings" description="What the server was started with. These values cannot be changed here." />
      <div className="mt-5">
        <Loaded query={settings} label="Loading the settings">
          {({ mode, environment, judges, scoring, uploads, sign_in: signIn }) => (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
              <Notice>To change a value, the person who runs the server edits its <code className="font-mono text-[13px]">.env</code> file and starts the app again. The keys of the judges are only in the worker. This page cannot read or show them.</Notice>
              <Panel title="Judges" description={MODE[mode][2]} action={<Badge tone={MODE[mode][1]}>{MODE[mode][0]}</Badge>}>
                <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
                  {judges.map((j) => (
                    <div key={j.judge} className="min-w-0">
                      <h3 className="mb-3"><JudgeLabel judge={j.judge} model={j.model} /></h3>
                      <Rows rows={[
                        ["Server", j.server],
                        ["Can read at once", `${count(j.context)} tokens`],
                        ["Price for a million tokens in", price(j.price_in)],
                        ["Price for a million tokens out", price(j.price_out)],
                        ["Tokens for each minute", limit(j.tokens_per_minute)],
                        ["Tokens for each day", limit(j.tokens_per_day)],
                      ]} />
                    </div>
                  ))}
                </div>
              </Panel>
              <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
                <Panel title="Scoring">
                  <Rows rows={[
                    ["Largest gap between the judges", `${scoring.gap_limit.toFixed(1)} marks`],
                    ["When the gap is larger", scoring.second_round ? "Second round, then a person" : "A person decides"],
                    ["Evidence that must be found", `At least ${scoring.evidence_percent}%`],
                    ["Longest project", `${count(scoring.project_tokens)} tokens`],
                    ["Longest problem statement", `${count(scoring.problem_tokens)} tokens`],
                    ["Longest answer of a judge", `${count(scoring.answer_tokens)} tokens`],
                    ["Shown as similar", `From ${scoring.similar_from}%`],
                  ]} />
                  <p className="mt-3 text-[13px] text-muted">The limit for a hold is set for each hackathon, on its Setup page.</p>
                </Panel>
                <Panel title="Uploads">
                  <Rows rows={[
                    ["Largest ZIP", `${count(uploads.zip_mb)} MB`],
                    ["Largest unpacked size", `${count(uploads.unpacked_mb)} MB`],
                    ["Largest compression", `${uploads.ratio} to 1`],
                    ["Most files in a ZIP", count(uploads.entries)],
                    ["File for a problem statement", `${count(uploads.problem_file_mb)} MB, ${plural(uploads.problem_pages, "page")}`],
                    ["Files for a problem statement", count(uploads.problem_files)],
                    ["ZIP files for each Admin in an hour", count(signIn.uploads_per_hour)],
                    ["Code of the projects is deleted", `${uploads.keep_days} days after publishing`],
                  ]} />
                </Panel>
                <Panel title="Sign-in and safety">
                  <Rows rows={[
                    ["Shortest password", `${signIn.password_length} characters`],
                    ["Sign in again after", plural(signIn.session_days, "day")],
                    ["Access is renewed after", plural(signIn.access_minutes, "minute")],
                    ["Sign-in attempts in a minute", count(signIn.login_per_minute)],
                    ["Requests in a minute", count(signIn.api_per_minute)],
                    ["Cookies only over HTTPS", signIn.secure_cookies ? "Yes" : "No, only for this computer"],
                    ["Started for", environment === "production" ? "Production" : "Development"],
                  ]} />
                </Panel>
              </div>
            </div>
          )}
        </Loaded>
      </div>
    </>
  );
}
