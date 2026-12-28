import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { GlobalSearch } from "@/layout/search";
import { createClient } from "@/root";

const reply = { hackathons: [{ id: "h1", name: "Blue Sky", is_calibration: false }], hackathons_total: 1, teams: [{ id: "t1", team_name: "Blue & Co", hackathon_id: "h1", hackathon_name: "Blue Sky", status: "QUEUED" }], teams_total: 9 };
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); return new Response(JSON.stringify(reply)); }));
});
const open = async (viewer: boolean) => {
  render(<QueryClientProvider client={createClient()}><MemoryRouter><GlobalSearch viewer={viewer} /></MemoryRouter></QueryClientProvider>);
  await userEvent.click(screen.getByRole("button", { name: "Search hackathons and teams" }));
  return screen.getByRole("searchbox", { name: "Name of a hackathon or team" });
};

it("asks the server once for a word that is typed quickly, not for each letter", async () => {
  await userEvent.type(await open(false), "blue & c");
  expect((await screen.findByRole("link", { name: /Blue & Co/ })).getAttribute("href")).toBe("/h/h1/projects/t1");
  expect(asked).toEqual(["/api/v1/search?q=blue%20%26%20c"]);
  expect(screen.getByText("10 found")).toBeDefined();
  expect(screen.getByText("Teams, first 1 of 9")).toBeDefined();
});

it("sends a Viewer to the list, because there is no page for one project", async () => {
  await userEvent.type(await open(true), "blue");
  expect((await screen.findByRole("link", { name: /Blue & Co/ })).getAttribute("href")).toBe("/h/h1/projects?search=Blue%20%26%20Co");
});

it("asks nothing for an empty field or only spaces", async () => {
  await userEvent.type(await open(false), "   ");
  await new Promise((done) => setTimeout(done, 400));
  expect(asked).toEqual([]);
  expect(screen.getByText("Results appear as you type.")).toBeDefined();
});
