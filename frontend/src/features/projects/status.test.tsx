import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Project } from "@/features/hackathon/data";
import { ProjectStatus } from "@/features/projects/projects-page";

const show = (status: Project["status"], job_state: Project["job_state"]) => render(<ProjectStatus project={{ status, job_state } as Project} />);

it("says Failed only while the project still waits for the work that failed", () => {
  const { unmount } = show("EVALUATING", "FAILED");
  screen.getByText("Failed");
  unmount();
  show("MANUALLY_FINALISED", "FAILED");
  expect(screen.queryByText("Failed")).toBeNull();
  screen.getByText("Manually finalised");
});
