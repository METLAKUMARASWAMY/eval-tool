import { FolderOpen, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge, JudgeName, STATUSES, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState, LoadingRows, NoPermission, Notice } from "@/components/ui/states";

const COLOURS: [string, string, string][] = [
  ["Page background", "--bg", "Behind everything"], ["Surface", "--surface", "Panels, menus, tables"],
  ["Border", "--border", "Thin lines between areas"], ["Main text", "--text", "Headings and body"],
  ["Secondary text", "--muted", "Help, labels, axes"], ["Main action", "--primary", "Buttons, links, active menu"],
  ["Success", "--success", "Finalised, published"], ["Warning", "--warning", "Needs review, on hold"],
  ["Danger", "--danger", "Failed, disqualified"], ["Judge A", "--judge-a", "Judge A everywhere"],
  ["Judge B", "--judge-b", "Judge B everywhere"],
];
const TYPE = [
  ["Page title", "text-2xl font-semibold tracking-tight", "24 / 600"], ["Section title", "text-base font-semibold", "16 / 600"],
  ["Body text for reading and forms", "", "14 / 400"], ["Help text and labels", "text-[13px] text-muted", "13 / 400"],
  ["def submit_order():", "font-mono text-[13px]", "Mono 13 / 400"],
];
const MARKS = [["Copper Lanterns", "91.5", "88.0", "91.5"], ["Quiet Compilers", "71.5", "79.0", "–"], ["Paper Orbit", "9.5", "11.0", "11.0"]];

const State = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="min-w-0"><h3 className="mb-1.5 text-[13px] text-muted">{name}</h3><div className="rounded-md border">{children}</div></div>
);

export function DesignPage() {
  const [choice, setChoice] = useState("A");
  const [dialog, setDialog] = useState(false);
  const [name, setName] = useState("");
  const [retried, setRetried] = useState(0);
  return (
    <div className="grid gap-5">
      <PageHeader title="Design system" description="The colours, type and parts that every screen is built from. Switch between light and dark mode in the top bar." />
      <Panel title="Colours" description="Defined once. Components use the names, never the values.">
        <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {COLOURS.map(([label, token, use]) => (
            <li key={token} className="flex items-center gap-3">
              <span className="size-10 shrink-0 rounded-md border" style={{ background: `var(${token})` }} />
              <span><span className="block font-medium">{label}</span><span className="block text-[13px] text-muted">{use}</span></span>
            </li>
          ))}
        </ul>
      </Panel>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Type" description="Inter for the interface, JetBrains Mono for code. Both are served by the app.">
          <ul className="divide-y">
            {TYPE.map(([text, style, spec]) => <li key={spec} className="flex items-baseline justify-between gap-4 py-2"><span className={`min-w-0 ${style}`}>{text}</span><span className="shrink-0 text-xs text-muted">{spec}</span></li>)}
          </ul>
        </Panel>
        <Panel title="Marks in tables" description="Equal-width digits, aligned right, always one decimal place.">
          <table className="nums w-full">
            <thead className="text-[13px] text-muted"><tr className="border-b">{["Team", "Judge A", "Judge B", "Final"].map((h, i) => <th key={h} scope="col" className={`pb-2 font-medium ${i ? "pl-3 text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
            <tbody>{MARKS.map((row) => <tr key={row[0]} className="border-b last:border-0">{row.map((cell, i) => <td key={i} className={`py-2.5 ${i ? "pl-3 text-right" : "font-medium"}`}>{cell}</td>)}</tr>)}</tbody>
          </table>
        </Panel>
        <Panel title="Status" description="An icon and words, so nothing depends on colour alone.">
          <div className="flex flex-wrap gap-2">{STATUSES.map((s) => <StatusBadge key={s} status={s} />)}</div>
        </Panel>
        <Panel title="Judges" description="A letter always marks the judge. In charts, Judge B is also striped.">
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-6"><JudgeName judge="A" /><JudgeName judge="B" /></div>
            <div className="grid gap-1"><span className="h-3 w-3/5 rounded-r-sm bg-judge-a" /><span className="fill-judge-b-stripes h-3 w-2/3 rounded-r-sm" /></div>
            <div><Badge tone="warning">Biggest difference: 7.0</Badge></div>
          </div>
        </Panel>
        <Panel title="Buttons" description="One main action on each page.">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={() => setDialog(true)}>Open a confirmation</Button>
            <Button onClick={() => setChoice(choice === "A" ? "B" : "A")}>Secondary</Button>
            <Button variant="ghost" onClick={() => setName("")}>Quiet</Button>
            <Button variant="danger" onClick={() => setDialog(true)}><Trash2 aria-hidden />Serious action</Button>
            <Button variant="primary" loading>Saving</Button><Button disabled>Not available</Button>
          </div>
        </Panel>
        <Panel title="Forms" description="Every field has a label. Errors say how to fix the problem.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Hackathon name" hint="Shown to reviewers and viewers.">{(f) => <Input {...f} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Field label="Maximum marks" error="Enter a number from 1 to 100.">{(f) => <Input {...f} defaultValue="120" inputMode="numeric" />}</Field>
            <Field className="sm:col-span-2" label="Reason">{(f) => <Textarea {...f} rows={2} />}</Field>
            <Segmented className="sm:col-span-2" legend="Start from" value={choice} onChange={setChoice} options={[{ value: "A", label: "Judge A" }, { value: "B", label: "Judge B" }, { value: "E", label: "Empty" }]} />
          </div>
        </Panel>
      </div>
      <Panel title="Messages" description="Plain words: what happened and what to do next.">
        <div className="grid gap-3 lg:grid-cols-2">
          <Notice>Submissions are open. Projects are checked after you close them.</Notice>
          <Notice tone="success">The review was saved. Quiet Compilers has a final score of 76.0.</Notice>
          <Notice tone="warning">Changing this rubric means 42 projects will be evaluated again.</Notice>
          <Notice tone="danger">team-07.zip is larger than 100 MB. Ask the team for a smaller file.</Notice>
        </div>
      </Panel>
      <Panel title="Screen states" description="Every screen has all four.">
        <div className="grid gap-5 lg:grid-cols-2">
          <State name="Loading"><LoadingRows /></State>
          <State name="Empty"><EmptyState icon={FolderOpen} title="No submissions yet" action={<Button onClick={() => setDialog(true)}>Upload ZIP files</Button>}>Upload the teams' ZIP files to start.</EmptyState></State>
          <State name="Error"><ErrorState message={retried ? `Still not available. Tried ${retried} more ${retried === 1 ? "time" : "times"}.` : "The server took too long to reply."} reference="4f1c09ab" onRetry={() => setRetried(retried + 1)} /></State>
          <State name="No permission"><NoPermission page={false} /></State>
        </div>
      </Panel>
      <Dialog open={dialog} onOpenChange={setDialog} title="Evaluate 42 projects again?"
        description="The new rubric version replaces version 1. Earlier scores and reviews are kept but no longer count. This will use about 5.1 million tokens."
        footer={<><Button onClick={() => setDialog(false)}>Cancel</Button><Button variant="primary" onClick={() => setDialog(false)}>Evaluate again</Button></>}>
        <Notice>This is an example. Nothing will be evaluated.</Notice>
      </Dialog>
    </div>
  );
}
