import { zodResolver } from "@hookform/resolvers/zod";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, UserSearch } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "@/lib/zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { temporaryPassword } from "@/features/accounts/temporary-password";
import { type Member, type Page, useHackathons } from "@/features/hackathon/data";
import { api } from "@/lib/api";
import { plural } from "@/lib/format";
import { type Me, ROLE_LABEL, type Role } from "@/lib/session";

export interface Account extends Member { must_change_password: boolean; created_at: string; hackathons: { id: string; name: string }[] }
const ROLES: Role[] = ["REVIEWER", "VIEWER", "ADMIN"];
const ROLE_HELP: Record<Role, string> = {
  REVIEWER: "Sees projects and judge details, gives final marks and downloads full reports, only in the chosen hackathons.",
  VIEWER: "Sees teams and statuses, and scores after publishing, only in the chosen hackathons.",
  ADMIN: "Can do everything in every hackathon, including accounts and publishing.",
};

/** Sends a change, then loads the accounts and everything that lists people again. */
function useAccountChange<Input, Output>(send: (input: Input) => Promise<Output>, onSuccess?: (output: Output) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    // Also after an error, because a change of several hackathons can stop halfway.
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: ["users"] }), client.invalidateQueries({ queryKey: ["h"] })]),
    onSuccess,
  });
}

async function setHackathons(user: string, before: string[], after: string[]) {
  for (const id of after.filter((h) => !before.includes(h))) await api("PUT", `/hackathons/${id}/members/${user}`);
  for (const id of before.filter((h) => !after.includes(h))) await api("DELETE", `/hackathons/${id}/members/${user}`);
}

function HackathonChoice({ chosen, onChange }: { chosen: string[]; onChange: (ids: string[]) => void }) {
  const list = useHackathons();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-medium">Hackathons this person can open</legend>
      <Loaded query={list} label="Loading hackathons">
        {({ items }) => items.length === 0 ? <p className="text-muted">There are no hackathons yet. You can choose them here later.</p> : (
          <div className="max-h-48 divide-y overflow-y-auto rounded-md border" tabIndex={0} role="group" aria-label="Hackathons">
            {items.map((h) => (
              <label key={h.id} className="flex min-h-9 items-center gap-2.5 px-3 py-1.5">
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={chosen.includes(h.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, h.id] : chosen.filter((id) => id !== h.id))} />
                <span className="min-w-0 break-words">{h.name}</span>
              </label>
            ))}
          </div>
        )}
      </Loaded>
    </fieldset>
  );
}

/** Shown once. The server keeps only a hash of it. */
function PasswordOnce({ name, email, password, onDone }: { name: string; email: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(password).then(() => setCopied(true), () => setCopied(false));
  return (
    <div className="grid gap-4">
      <p>Give this temporary password to {name} ({email}) in person or by phone. It is shown only now. They choose their own password when they sign in.</p>
      <p className="rounded-md bg-subtle px-3 py-2.5 text-center font-mono text-base break-all select-all" data-testid="temporary-password">{password}</p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span role="status" className="mr-auto text-muted">{copied ? "Copied" : ""}</span>
        <Button onClick={copy}>Copy password</Button>
        <Button variant="primary" onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

const details = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(120, "Use at most 120 characters."),
  email: z.string().trim().max(254, "Use at most 254 characters.").pipe(z.email("Enter a complete email address.")),
  role: z.enum(["ADMIN", "REVIEWER", "VIEWER"]),
});
type Details = z.infer<typeof details>;

function NewAccount({ onDone }: { onDone: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const form = useForm<Details>({ resolver: zodResolver(details), defaultValues: { name: "", email: "", role: "REVIEWER" } });
  const role = form.watch("role");
  const create = useAccountChange(async (values: Details) => {
    const password = temporaryPassword();
    const made = await api<Account>("POST", "/users", { ...values, temporary_password: password });
    // The account exists now, so its password must be shown even if this second step fails.
    const problem = values.role === "ADMIN" ? "" : await setHackathons(made.id, [], chosen).then(() => "", (e: Error) => e.message);
    return { made, password, problem };
  });
  const { errors } = form.formState;
  if (create.data) {
    return (
      <>
        {create.data.problem && <Notice tone="danger" role="alert" className="mb-4">The account was created, but not all hackathons were added. {create.data.problem}</Notice>}
        <PasswordOnce name={create.data.made.name} email={create.data.made.email} password={create.data.password} onDone={onDone} />
      </>
    );
  }
  return (
    <form noValidate className="grid gap-4" onSubmit={form.handleSubmit((values) => create.mutate(values))}>
      {create.error && <Notice tone="danger" role="alert">{create.error.message}</Notice>}
      <Field label="Name" error={errors.name?.message}>{(f) => <Input {...f} autoFocus autoComplete="off" {...form.register("name")} />}</Field>
      <Field label="Email" hint="They sign in with it. No email is sent." error={errors.email?.message}>{(f) => <Input {...f} type="email" autoComplete="off" {...form.register("email")} />}</Field>
      <Field label="Role" hint={ROLE_HELP[role]}>{(f) => <Select {...f} {...form.register("role")}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>}</Field>
      {role !== "ADMIN" && <HackathonChoice chosen={chosen} onChange={setChosen} />}
      <Button type="submit" variant="primary" className="justify-self-end" loading={create.isPending}>Create account</Button>
    </form>
  );
}

function EditAccount({ account, isMe, onDone }: { account: Account; isMe: boolean; onDone: () => void }) {
  const before = account.hackathons.map((h) => h.id);
  const [name, setName] = useState(account.name);
  const [role, setRole] = useState(account.role);
  const [chosen, setChosen] = useState(before);
  const [ask, setAsk] = useState<"password" | "status" | null>(null);
  const save = useAccountChange(async () => {
    const change = { ...(name.trim() !== account.name && { name: name.trim() }), ...(role !== account.role && { role }) };
    if (Object.keys(change).length) await api("PATCH", `/users/${account.id}`, change);
    if (role !== "ADMIN") await setHackathons(account.id, before, chosen);
  }, onDone);
  const status = useAccountChange(() => api("PATCH", `/users/${account.id}`, { is_active: !account.is_active }), onDone);
  const reset = useAccountChange(async () => {
    const password = temporaryPassword();
    await api("PATCH", `/users/${account.id}`, { temporary_password: password });
    return password;
  });
  if (reset.data) return <PasswordOnce name={account.name} email={account.email} password={reset.data} onDone={onDone} />;
  if (ask) {
    const [text, label, action] = ask === "password"
      ? [`${account.name} is signed out everywhere, and the old password stops working at once.`, "Create a new password", reset] as const
      : account.is_active
        ? [`${account.name} is signed out at once and cannot sign in again until you turn the account on. Their reviews stay.`, "Turn off account", status] as const
        : [`${account.name} can sign in again with the same role and hackathons.`, "Turn on account", status] as const;
    return (
      <div className="grid gap-4">
        {action.error && <Notice tone="danger" role="alert">{action.error.message}</Notice>}
        <p>{text}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={action.isPending} onClick={() => { setAsk(null); action.reset(); }}>Go back</Button>
          <Button variant={ask === "status" && account.is_active ? "danger" : "primary"} loading={action.isPending} onClick={() => action.mutate()}>{label}</Button>
        </div>
      </div>
    );
  }
  return (
    <form noValidate className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(); }}>
      {save.error && <Notice tone="danger" role="alert">{save.error.message}</Notice>}
      <Field label="Name" error={name.trim() ? undefined : "Enter a name."}>{(f) => <Input {...f} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Role" hint={isMe ? "Another Admin has to change your own role, password or status." : role === account.role ? ROLE_HELP[role] : `${ROLE_HELP[role]} The person has to sign in again.`}>
        {(f) => <Select {...f} disabled={isMe} value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>}
      </Field>
      {role !== "ADMIN" && <HackathonChoice chosen={chosen} onChange={setChosen} />}
      <div className="flex flex-wrap justify-end gap-2">
        {!isMe && <Button className="mr-auto" onClick={() => setAsk("password")}>Reset password</Button>}
        {!isMe && <Button onClick={() => setAsk("status")}>{account.is_active ? "Turn off" : "Turn on"}</Button>}
        <Button type="submit" variant="primary" loading={save.isPending}>Save</Button>
      </div>
    </form>
  );
}

const AccessList = ({ account }: { account: Account }): ReactNode =>
  account.role === "ADMIN" ? "All hackathons" : account.hackathons.length ? account.hackathons.map((h) => h.name).join(", ") : <span className="text-warning">None yet</span>;

export function AccountsPage({ me }: { me: Me }) {
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const list = useQuery({ queryKey: ["users", "list", page, search], queryFn: () => api<Page<Account>>("GET", `/users?page=${page}&search=${encodeURIComponent(search)}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader title="Accounts" description="People who can sign in to this tool." action={<Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden />New account</Button>} />
      <form role="search" className="mt-4 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(typed.trim()); }}>
        <Field label="Name or email" className="min-w-0 flex-1 sm:max-w-64">{(f) => <Input {...f} type="search" maxLength={120} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) { setPage(1); setSearch(""); } }} />}</Field>
        <Button type="submit">Search</Button>
      </form>
      <div className="mt-4 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading accounts">
          {({ items, total, page_size }) => items.length === 0 ? <EmptyState icon={UserSearch} title="No account matches">Search for a part of the name or the email address.</EmptyState> : (
            <>
              <table className="w-full text-left">
                <caption className="sr-only">Accounts</caption>
                <thead className="border-b text-[13px] text-muted">
                  <tr><th className="px-4 py-2.5 font-medium sm:px-5">Person</th><th className="px-3 py-2.5 font-medium">Role</th><th className="hidden px-3 py-2.5 font-medium md:table-cell">Can open</th><th className="px-4 py-2.5 sm:px-5"><span className="sr-only">Change</span></th></tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-2.5 wrap-anywhere sm:px-5">
                        <p className="font-medium">{a.name}{a.id === me.id && <span className="font-normal text-muted"> (you)</span>}</p>
                        <p className="text-[13px] text-muted">{a.email}</p>
                        {(!a.is_active || a.must_change_password) && <span className="mt-1 flex flex-wrap gap-1.5">{!a.is_active ? <Badge tone="danger">Turned off</Badge> : <span className="rounded-sm bg-subtle px-2 py-1 text-xs font-medium text-muted">Has not signed in with the new password</span>}</span>}
                      </td>
                      <td className="px-3 py-2.5"><Badge tone={a.role === "ADMIN" ? "info" : "neutral"}>{ROLE_LABEL[a.role]}</Badge></td>
                      <td className="hidden px-3 py-2.5 wrap-anywhere md:table-cell"><AccessList account={a} /></td>
                      <td className="px-4 py-2.5 text-right sm:px-5"><Button size="sm" aria-label={`Change ${a.name}`} onClick={() => setEditing(a)}>Change</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between gap-3 border-t px-5 py-2.5 text-muted">
                <span>{plural(total, "account")}</span>
                {total > page_size && (
                  <span className="flex items-center gap-2">
                    <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                    <span className="nums">Page {page} of {Math.ceil(total / page_size)}</span>
                    <Button size="sm" disabled={page * page_size >= total} onClick={() => setPage(page + 1)}>Next</Button>
                  </span>
                )}
              </div>
            </>
          )}
        </Loaded>
      </div>
      <Dialog open={creating} onOpenChange={setCreating} title="New account">{creating && <NewAccount onDone={() => setCreating(false)} />}</Dialog>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} title={editing ? `Change ${editing.name}` : ""}>
        {editing && <EditAccount key={editing.id} account={editing} isMe={editing.id === me.id} onDone={() => setEditing(null)} />}
      </Dialog>
    </>
  );
}
