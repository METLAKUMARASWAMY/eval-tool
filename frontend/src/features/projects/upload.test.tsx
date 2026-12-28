import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { problemWith, teamFromFile } from "@/features/projects/upload-list";
import { UploadPage } from "@/features/projects/upload-page";
import { ApiError, uploadFile } from "@/lib/api";
import { createClient } from "@/root";

vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), uploadFile: vi.fn() }));
const zip = (name: string) => new File(["x"], name, { type: "application/zip" });
beforeEach(() => vi.mocked(uploadFile).mockReset());

it("suggests a team name and checks files before sending", () => {
  expect(teamFromFile("team-river_final.zip")).toBe("River final");
  expect(teamFromFile("team.zip")).toBe("Team");
  expect(problemWith({ file: zip("a.zip"), team: "A" })).toBeUndefined();
  expect(problemWith({ file: new File([], "a.rar"), team: "A" })).toMatch(/not a ZIP/);
  expect(problemWith({ file: zip("a.zip"), team: " " })).toMatch(/team name/);
});

function open(status: string) {
  render(
    <QueryClientProvider client={createClient()}>
      <MemoryRouter initialEntries={["/h/h1/upload"]}>
        <Routes><Route path="/h/:id" element={<Outlet context={{ me: { role: "ADMIN" }, hackathon: { id: "h1", status } }} />}><Route path="upload" element={<UploadPage />} /></Route></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("goes on after a bad file, and can try it again", async () => {
  vi.mocked(uploadFile)
    .mockResolvedValueOnce({ id: "p1", is_kept: true })
    .mockRejectedValueOnce(new ApiError(422, "ZIP_REJECTED", "This ZIP is unsafe."))
    .mockResolvedValue({ id: "p3", is_kept: null });
  const user = userEvent.setup();
  open("OPEN");
  await user.upload(screen.getByLabelText(/Choose ZIP files/), [zip("ant.zip"), zip("bad.zip"), zip("cat.zip")]);
  await user.click(screen.getByRole("button", { name: "Upload 3 projects" }));
  expect(await screen.findByText("2 uploaded, 1 not accepted")).toBeTruthy();
  expect(screen.getByText("Not accepted. This ZIP is unsafe.")).toBeTruthy();
  expect(screen.getByText(/several uploads, so choose/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("3 uploaded")).toBeTruthy();
  expect(vi.mocked(uploadFile).mock.calls.map((c) => (c[2] as File).name)).toEqual(["ant.zip", "bad.zip", "cat.zip", "bad.zip"]);
});

it("asks before late uploads", async () => {
  vi.mocked(uploadFile).mockResolvedValue({ id: "p1", is_kept: true });
  const user = userEvent.setup();
  open("CLOSED");
  await user.upload(screen.getByLabelText(/Choose ZIP files/), zip("late.zip"));
  const send = screen.getByRole("button", { name: "Upload 1 project" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  await user.click(screen.getByLabelText("Accept these as late projects"));
  await user.click(send);
  expect(await screen.findByText("1 uploaded")).toBeTruthy();
  expect(vi.mocked(uploadFile).mock.calls[0]![1]).toContain("?late=true");
});
