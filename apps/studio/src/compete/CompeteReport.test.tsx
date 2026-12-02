// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompetitionDef } from "./competitionDef";
import { CompeteReport } from "./CompeteReport";
import { evaluateTick, finishRun, initRunState } from "./score";

afterEach(() => cleanup());

const arena = {
  name: "Arena",
  arena_width: 10,
  arena_height: 10,
  robot_radius: 0.1,
  wheel_base: 0.15,
  start: { x: 0, y: 0, theta: 0 },
  obstacles: [{ x: 1, y: 1, width: 0.4, height: 0.4, color: [200, 60, 60] as [number, number, number] }],
};

const competition: CompetitionDef = {
  id: "test",
  name: "Test Competition",
  robot: "car",
  arena,
  objectives: [
    { type: "reach_zone", x: 5, y: 5, radius: 0.3, points: 100 },
    { type: "avoid_obstacle_collision", penaltyPerHit: 10 },
  ],
};

describe("CompeteReport", () => {
  it("shows the score breakdown, total, and finish reason", () => {
    let run = initRunState(competition);
    run = evaluateTick(competition, run, { x: 1, y: 1, theta: 0 }, 0.1);
    run = evaluateTick(competition, run, { x: 5, y: 5, theta: 0 }, 0.1);
    run = finishRun(run, "stopped");

    render(<CompeteReport competition={competition} run={run} onRunAgain={() => {}} onChooseAnother={() => {}} />);
    expect(screen.getByText(/Stopped/)).toBeInTheDocument();
    expect(screen.getByText("achieved")).toBeInTheDocument();
    expect(screen.getByText("1 hit")).toBeInTheDocument();
    expect(screen.getByText("90")).toBeInTheDocument();
  });

  it("shows 'Time ran out' when finished by the time limit", () => {
    const withTime: CompetitionDef = { ...competition, objectives: [...competition.objectives, { type: "time_limit", seconds: 0.05 }] };
    const run = evaluateTick(withTime, initRunState(withTime), { x: 0, y: 0, theta: 0 }, 0.1);
    render(<CompeteReport competition={withTime} run={run} onRunAgain={() => {}} onChooseAnother={() => {}} />);
    expect(screen.getByText(/Time ran out/)).toBeInTheDocument();
  });

  it("shows a Sumo win and a Sumo loss with their own ring-out wording", () => {
    const sumo: CompetitionDef = {
      id: "sumo",
      name: "Sumo",
      robot: "car",
      arena: { ...arena, arena_width: 3, arena_height: 3, robot_radius: 0.15, obstacles: [] },
      opponent: { start: { x: 2, y: 1.5, theta: Math.PI }, behavior: "wander_toward_player" },
      objectives: [{ type: "push_opponent_out", points: 200 }],
    };
    const won = evaluateTick(sumo, initRunState(sumo), { x: 2.5, y: 1.5, theta: 0 }, 0.1, { x: 2.85, y: 1.5, theta: 0 });
    const { unmount } = render(<CompeteReport competition={sumo} run={won} onRunAgain={() => {}} onChooseAnother={() => {}} />);
    expect(screen.getByText(/You pushed the opponent out!/)).toBeInTheDocument();
    expect(screen.getByText("Push the opponent out")).toBeInTheDocument();
    unmount();

    const lost = evaluateTick(sumo, initRunState(sumo), { x: 0.15, y: 1.5, theta: 0 }, 0.1, { x: 0.45, y: 1.5, theta: 0 });
    render(<CompeteReport competition={sumo} run={lost} onRunAgain={() => {}} onChooseAnother={() => {}} />);
    expect(screen.getByText(/You were pushed out/)).toBeInTheDocument();
  });

  it("uses a reach_zone's own label instead of the generic wording when present", () => {
    const labeled: CompetitionDef = {
      ...competition,
      objectives: [{ type: "reach_zone", x: 5, y: 5, radius: 0.3, points: 100, label: "Delivery zone" }],
    };
    const run = finishRun(evaluateTick(labeled, initRunState(labeled), { x: 5, y: 5, theta: 0 }, 0.1), "stopped");
    render(<CompeteReport competition={labeled} run={run} onRunAgain={() => {}} onChooseAnother={() => {}} />);
    expect(screen.getByText("Delivery zone")).toBeInTheDocument();
    expect(screen.queryByText("Reach the zone")).not.toBeInTheDocument();
  });

  // Competition run history: best-score display.
  it("shows nothing when this is the competition's first-ever recorded run", () => {
    const run = finishRun(evaluateTick(competition, initRunState(competition), { x: 0, y: 0, theta: 0 }, 0.1), "stopped");
    render(<CompeteReport competition={competition} run={run} onRunAgain={() => {}} onChooseAnother={() => {}} />);
    expect(screen.queryByText(/New best/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Best:/)).not.toBeInTheDocument();
  });

  it("shows 'New best!' when this run beat the previous best", () => {
    const run = finishRun(evaluateTick(competition, initRunState(competition), { x: 0, y: 0, theta: 0 }, 0.1), "stopped");
    render(
      <CompeteReport
        competition={competition}
        run={run}
        bestScore={{ previousBest: 50, isNewBest: true }}
        onRunAgain={() => {}}
        onChooseAnother={() => {}}
      />,
    );
    expect(screen.getByText(/New best/)).toBeInTheDocument();
    expect(screen.queryByText(/^Best: 50/)).not.toBeInTheDocument();
  });

  it("shows the previous best when this run didn't beat it", () => {
    const run = finishRun(evaluateTick(competition, initRunState(competition), { x: 0, y: 0, theta: 0 }, 0.1), "stopped");
    render(
      <CompeteReport
        competition={competition}
        run={run}
        bestScore={{ previousBest: 500, isNewBest: false }}
        onRunAgain={() => {}}
        onChooseAnother={() => {}}
      />,
    );
    expect(screen.getByText("Best: 500")).toBeInTheDocument();
    expect(screen.queryByText(/New best/)).not.toBeInTheDocument();
  });

  it("Run again and Choose another competition call their own handlers", async () => {
    const run = finishRun(initRunState(competition), "program_ended");
    const onRunAgain = vi.fn();
    const onChooseAnother = vi.fn();
    const user = userEvent.setup();
    render(<CompeteReport competition={competition} run={run} onRunAgain={onRunAgain} onChooseAnother={onChooseAnother} />);

    await user.click(screen.getByRole("button", { name: "Run again" }));
    expect(onRunAgain).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Choose another competition" }));
    expect(onChooseAnother).toHaveBeenCalledTimes(1);
  });
});
