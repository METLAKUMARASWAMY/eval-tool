import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/states";
import { ApiError, api } from "@/lib/api";
import { type Me, useLogout } from "@/lib/session";

function AuthLayout({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5 text-base font-semibold">
          <img src="/favicon.svg" alt="" className="size-8" />Hackathon Evaluation
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 mb-6 text-muted">{description}</p>
        {children}
      </div>
    </main>
  );
}

const loginSchema = z.object({
  email: z.email("Enter your email address, such as name@company.com."),
  password: z.string().min(1, "Enter your password."),
});

const COOKIES_BLOCKED =
  "Your email and password are correct, but this browser did not keep your sign-in. Allow cookies for this site. If you are using Safari without https, use Chrome, Edge or Firefox.";

export function LoginPage() {
  const client = useQueryClient();
  const sessionEnded = client.getQueryData(["session-ended"]) === true;
  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const login = useMutation({
    mutationFn: async (body: z.infer<typeof loginSchema>) => {
      await api<Me>("POST", "/auth/login", body);
      // Ask again, to be sure the browser kept the sign-in cookies. Safari drops them on http.
      return api<Me>("GET", "/auth/me").catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) throw new ApiError(401, "COOKIES_BLOCKED", COOKIES_BLOCKED);
        throw error;
      });
    },
    onSuccess: (me) => {
      client.setQueryData(["session-ended"], false);
      client.setQueryData(["me"], me);
    },
    onError: () => { form.resetField("password"); form.setFocus("password"); },
  });
  const { errors } = form.formState;
  return (
    <AuthLayout title="Sign in" description="Fair, traceable scoring for Calibo hackathons.">
      <form noValidate className="grid gap-4" onSubmit={form.handleSubmit((values) => login.mutate(values))}>
        {login.error ? <Notice tone="danger" role="alert">{login.error.message}</Notice>
          : sessionEnded && <Notice role="status">Your session has ended. Please sign in again.</Notice>}
        <Field label="Email" error={errors.email?.message}>
          {(field) => <Input {...field} type="email" autoComplete="username" autoFocus {...form.register("email")} />}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {(field) => <Input {...field} type="password" autoComplete="current-password" {...form.register("password")} />}
        </Field>
        <Button type="submit" variant="primary" loading={login.isPending}>Sign in</Button>
      </form>
      <p className="mt-6 text-[13px] text-muted">Need an account or a new password? Ask your Admin.</p>
    </AuthLayout>
  );
}

const passwordSchema = z
  .object({
    current_password: z.string().min(1, "Enter the password you were given."),
    new_password: z.string().min(12, "Use at least 12 characters.").max(128, "Use at most 128 characters."),
    repeat: z.string(),
  })
  .refine((v) => v.new_password === v.repeat, { path: ["repeat"], message: "The passwords do not match." });

export function ChoosePasswordPage() {
  const client = useQueryClient();
  const logout = useLogout();
  const form = useForm({
    resolver: zodResolver(passwordSchema),
    defaultValues: { current_password: "", new_password: "", repeat: "" },
  });
  const change = useMutation({
    mutationFn: ({ current_password, new_password }: z.infer<typeof passwordSchema>) =>
      api<Me>("POST", "/auth/password", { current_password, new_password }),
    onSuccess: (me) => client.setQueryData(["me"], me),
  });
  const { errors } = form.formState;
  return (
    <AuthLayout title="Choose your password" description="You signed in with a temporary password. Set your own to continue.">
      <form noValidate className="grid gap-4" onSubmit={form.handleSubmit((values) => change.mutate(values))}>
        {change.error && <Notice tone="danger" role="alert">{change.error.message}</Notice>}
        <Field label="Temporary password" error={errors.current_password?.message}>
          {(field) => <Input {...field} type="password" autoComplete="current-password" autoFocus {...form.register("current_password")} />}
        </Field>
        <Field label="New password" hint="At least 12 characters. Several unrelated words work well." error={errors.new_password?.message}>
          {(field) => <Input {...field} type="password" autoComplete="new-password" {...form.register("new_password")} />}
        </Field>
        <Field label="Repeat new password" error={errors.repeat?.message}>
          {(field) => <Input {...field} type="password" autoComplete="new-password" {...form.register("repeat")} />}
        </Field>
        <Button type="submit" variant="primary" loading={change.isPending}>Save password</Button>
        <Button variant="ghost" onClick={() => logout.mutate()}>Sign out</Button>
      </form>
    </AuthLayout>
  );
}
