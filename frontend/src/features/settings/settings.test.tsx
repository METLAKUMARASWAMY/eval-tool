import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { type SettingsData, SettingsPage } from "@/features/settings/settings-page";
import { createClient } from "@/root";

const judge = { model: "maker/model", server: "judge.example", context: 131072, price_in: 0.09, price_out: 0.36, tokens_per_minute: 0, tokens_per_day: 500000 };
const data: SettingsData = {
  mode: "live", environment: "production", judges: [{ judge: "A", ...judge }, { judge: "B", ...judge }],
  scoring: { second_round: false, gap_limit: 5, evidence_percent: 70, project_tokens: 90000, problem_tokens: 8000, answer_tokens: 8000, similar_from: 40 },
  uploads: { zip_mb: 100, unpacked_mb: 500, ratio: 100, entries: 20000, problem_file_mb: 20, problem_files: 20, problem_pages: 1, keep_days: 90 },
  sign_in: { password_length: 12, access_minutes: 10, session_days: 1, login_per_minute: 5, api_per_minute: 100, uploads_per_hour: 300, secure_cookies: true },
};

it("says clearly when real judges cost money and get the code", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(data))));
  render(<QueryClientProvider client={createClient()}><SettingsPage /></QueryClientProvider>);
  expect(await screen.findByText("Real judges")).toBeDefined();
  for (const text of [/Code is sent to the provider/, "A person decides", "1 day", "20 MB, 1 page", "Production"]) expect(screen.getByText(text)).toBeDefined();
  expect(screen.getAllByText("No limit set")).toHaveLength(2);
  expect(screen.getAllByText("500,000")).toHaveLength(2);
  expect(screen.queryByRole("textbox")).toBeNull();
});
