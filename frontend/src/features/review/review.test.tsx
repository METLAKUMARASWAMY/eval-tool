import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodeViewer } from "@/features/review/code-viewer";
import { ReviewView } from "@/features/review/review-view";
import { gapBetween, sumMarks } from "@/lib/marks";
import { SAMPLE_REVIEW as data } from "@/preview/sample-review";

const save = vi.fn(async () => {});
const text = "The payment gap is real but the order flow works.";
let user: ReturnType<typeof userEvent.setup>;

function open() {
  const router = createMemoryRouter([{ path: "/", element: <ReviewView data={data} onSubmit={save} code={(target, onClose) => <CodeViewer files={data.files} target={target} onClose={onClose} />} /> }, { path: "/other", element: <p>Other page</p> }]);
  render(<RouterProvider router={router} />);
  return router;
}
const form = () => within(screen.getByRole("form", { name: "Final marks" }));
const submit = () => user.click(form().getByRole("button", { name: "Submit review" }));

beforeEach(() => { save.mockClear(); user = userEvent.setup(); });

describe("sample data follows the scoring rules", () => {
  it("adds up, explains every lost mark and quotes real lines", () => {
    expect(sumMarks(data.criteria.map((c) => c.max))).toBe(100);
    for (const round of data.rounds) {
      for (const judge of Object.values(round.judges)) {
        for (const { id, max } of data.criteria) {
          const result = judge.criteria[id]!;
          expect(sumMarks([result.score, ...result.deductions.map((d) => d.marksLost)])).toBe(max);
          for (const { evidence: e } of [...result.strengths, ...result.deductions]) {
            if (e.type === "missing") expect(e.lookedIn.every((f) => f in data.files)).toBe(true);
            else expect(data.files[e.file]!.slice(e.from - 1, e.to).join("\n").includes(e.quote)).toBe(e.valid);
          }
        }
      }
      expect(gapBetween(round.judges.A.total, round.judges.B.total)).toBeGreaterThan(5);
    }
  });
});

describe("review form", () => {
  it("needs a reason for every mark when starting empty", async () => {
    open();
    await submit();
    expect(form().getAllByText("Explain this mark.")).toHaveLength(data.criteria.length);
    expect(form().getByText("Write at least 30 characters.")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("asks for a reason only where a mark changed, and adds the total", async () => {
    open();
    await user.click(form().getByRole("radio", { name: "Judge A" }));
    expect(form().getByRole("status").textContent).toContain("71.5");
    expect(form().queryAllByLabelText(/Reason for this mark/)).toHaveLength(0);
    const mark = form().getByLabelText("Functionality");
    await user.clear(mark);
    await user.type(mark, "19.5");
    expect(form().getByRole("status").textContent).toContain("76.0");
    await user.type(form().getByLabelText("Overall justification"), text);
    await submit();
    expect(form().getAllByText("Explain this mark.")).toHaveLength(1);
    await user.type(form().getByLabelText("Reason for this mark: Functionality"), "Payment was allowed to be simulated.");
    await submit();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit review" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ start: "A" }), 76);
  });

  it.each(["26", "-1", "10.55", "abc", ""])("refuses the mark %j for a maximum of 25", async (value) => {
    open();
    await user.click(form().getByRole("radio", { name: "Judge B" }));
    const mark = form().getByLabelText("Functionality");
    await user.clear(mark);
    if (value) await user.type(mark, value);
    await submit();
    expect(form().getByText("Enter 0 to 25, with at most one decimal place.")).toBeTruthy();
  });

  it("warns before leaving with unsaved changes", async () => {
    const router = open();
    await user.type(form().getByLabelText("Overall justification"), "Draft");
    router.navigate("/other");
    const dialog = within(await screen.findByRole("dialog", { name: "Leave without submitting?" }));
    await user.click(dialog.getByRole("button", { name: "Stay on this page" }));
    expect(screen.queryByText("Other page")).toBeNull();
    router.navigate("/other");
    await user.click(await screen.findByRole("button", { name: "Leave and discard" }));
    expect(await screen.findByText("Other page")).toBeTruthy();
  });

  it("opens the exact lines and returns focus to the evidence link", async () => {
    open();
    await user.click(screen.getByRole("button", { name: "src/pay.py:8-12" }));
    const viewer = within(screen.getByRole("region", { name: "Code viewer" }));
    const lines = viewer.getAllByRole("listitem").filter((l) => l.getAttribute("aria-current"));
    expect(lines.map((l) => l.firstChild?.textContent)).toEqual(["8", "9", "10", "11", "12"]);
    expect(lines.at(-1)!.textContent).toContain("return True");
    await user.click(viewer.getByRole("button", { name: "Back to judges" }));
    expect(document.activeElement?.textContent).toBe("src/pay.py:8-12");
  });
});
