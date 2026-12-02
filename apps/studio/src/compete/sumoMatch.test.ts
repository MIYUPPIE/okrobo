// Robot Battle/Sumo, end to end against the REAL WASM engine: whole matches
// played tick by tick through the exact code path App.tsx runs (player World
// steps, then stepSumo, then evaluateTick). sumo.test.ts/score.test.ts prove
// each piece against hand-built numbers; this proves the pieces add up to a
// match with the intended balance, in the engine's own physics (wall clamp
// included), with no browser:
//
//   - a player that does nothing loses (pushed out)
//   - a player that charges blindly straight ahead loses (drives itself out)
//   - a player that keeps re-aiming at the opponent wins
//   - the Robot Sumo lesson's own camera program wins
//
// across the shipped start AND several nearby opponent starts, so a future
// tweak to the AI or push physics that quietly breaks the balance (e.g. an
// endless orbit stalemate, which the first version of this AI had) fails here.

import { describe, expect, it } from "vitest";
import { EngineWorld } from "../engine/EngineWorld";
import { loadEngine } from "../engine/loader";
import { findColor } from "../lib/vision";
import { PROGRAM_SPEED, PROGRAM_TURN_SPEED } from "../program/ProgramRunner";
import { bundledCompetitions } from "./bundledCompetitions";
import type { CompetitionDef } from "./competitionDef";
import { evaluateTick, initRunState, type CompetitionRunState } from "./score";
import { stepSumo, SUMO_OPPONENT_COLOR } from "./sumo";

const DT = 0.01; // the studio's fixed simulation step

function sumoShowdown(): CompetitionDef {
  const sumo = bundledCompetitions().find((c) => c.label === "Sumo Showdown");
  if (!sumo) throw new Error("sumo-showdown.json not found");
  return sumo.make();
}

/** The shipped competition with the opponent moved to (x, y), facing the player. */
function withOpponentAt(x: number, y: number): CompetitionDef {
  const def = sumoShowdown();
  const theta = Math.atan2(def.arena.start.y - y, def.arena.start.x - x);
  return { ...def, opponent: { ...def.opponent!, start: { x, y, theta } } };
}

/** A student-program-shaped controller: blocking calls, like okrobo.Robot. */
interface Program {
  forward(meters: number): void;
  turnLeft(degrees: number): void;
  turnRight(degrees: number): void;
  wait(seconds: number): void;
  /** One tick of raw wheel speeds, for the test-only "ideal" controller. */
  drive(left: number, right: number): void;
  camera(): ReturnType<EngineWorld["camera"]>;
  player: EngineWorld;
  opponent: EngineWorld;
}

async function playMatch(def: CompetitionDef, loopBody: (robot: Program) => void): Promise<CompetitionRunState> {
  const module = await loadEngine();
  const player = new EngineWorld(module, def.arena);
  const opponent = new EngineWorld(module, { ...def.arena, start: def.opponent!.start });
  let run = initRunState(def);

  const driveFor = (left: number, right: number, seconds: number) => {
    const ticks = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < ticks && !run.finished; i++) {
      player.apply({ type: "drive", left, right });
      player.step(DT);
      const { playerPose, opponentPose } = stepSumo(player, opponent, def.arena, DT, SUMO_OPPONENT_COLOR);
      run = evaluateTick(def, run, playerPose, DT, opponentPose);
    }
  };
  // Same timing as okrobo.Robot / ProgramRunner: PROGRAM_SPEED forward,
  // PROGRAM_TURN_SPEED wheels when turning in place.
  const omega = (2 * PROGRAM_TURN_SPEED) / def.arena.wheel_base;
  const robot: Program = {
    forward: (m) => driveFor(PROGRAM_SPEED, PROGRAM_SPEED, m / PROGRAM_SPEED),
    turnLeft: (deg) => driveFor(-PROGRAM_TURN_SPEED, PROGRAM_TURN_SPEED, (deg * Math.PI) / 180 / omega),
    turnRight: (deg) => driveFor(PROGRAM_TURN_SPEED, -PROGRAM_TURN_SPEED, (deg * Math.PI) / 180 / omega),
    wait: (s) => driveFor(0, 0, s),
    drive: (l, r) => driveFor(l, r, DT),
    camera: () => player.camera(),
    player,
    opponent,
  };

  // First frame: the opponent's dynamic obstacle is in place before the
  // program's first sensor read, as it is in the app after the first step.
  stepSumo(player, opponent, def.arena, DT, SUMO_OPPONENT_COLOR);
  const hardStop = 120 / DT; // well past the 60 s limit, guards a broken time_limit
  for (let i = 0; i < hardStop && !run.finished; i++) loopBody(robot);

  player.destroy();
  opponent.destroy();
  return run;
}

// ---- the four reference "students" -------------------------------------

const idle = (robot: Program) => robot.wait(0.1);

const blindCharge = (robot: Program) => robot.forward(0.05);

/** Test-only ideal: steers every tick from the opponent's TRUE pose. */
const perfectAim = (robot: Program) => {
  const me = robot.player.state().pose;
  const them = robot.opponent.state().pose;
  const bearing = Math.atan2(them.y - me.y, them.x - me.x) - me.theta;
  const error = Math.atan2(Math.sin(bearing), Math.cos(bearing));
  const turn = Math.max(-0.1, Math.min(0.1, error * 0.3));
  robot.drive(0.2 - turn, 0.2 + turn);
};

/** The lesson's SECOND program (naive camera aim, 10 deg deadband), which
 * the lesson says ends in a circling stalemate. */
const naiveCameraProgram = (robot: Program) => {
  const frame = robot.camera();
  const target = frame ? findColor(frame, "red") : null;
  if (target === null) robot.turnLeft(30);
  else if (target.bearing < -10) robot.turnLeft(-target.bearing);
  else if (target.bearing > 10) robot.turnRight(target.bearing);
  else robot.forward(0.1);
};

/** packs/core/lessons/07-robot-sumo.md's FINAL program, line for line. */
const lessonProgram = (robot: Program) => {
  const frame = robot.camera();
  const target = frame ? findColor(frame, "red") : null;
  if (target === null) {
    robot.turnLeft(30);
    return;
  }
  let turn = target.bearing;
  if (target.coverage > 0.5) turn = turn * 2;
  if (turn < -3) robot.turnLeft(-turn);
  else if (turn > 3) robot.turnRight(turn);
  else robot.forward(0.05);
};

// The shipped start first, then nearby variations either side.
const STARTS: [number, number][] = [
  [2.0, 2.0],
  [2.05, 2.05],
  [1.95, 1.95],
  [2.0, 1.0],
  [2.1, 2.2],
  [1.9, 2.3],
  [2.2, 1.2],
  [2.0, 1.55],
];

describe("Sumo Showdown balance, played against the real engine", () => {
  describe.each(STARTS)("opponent starting at (%f, %f)", (x, y) => {
    const def = withOpponentAt(x, y);

    it("a player that never moves gets pushed out and loses, with no points", async () => {
      const run = await playMatch(def, idle);
      expect(run.finishReason).toBe("player_out");
      expect(run.totalScore).toBe(0);
      expect(run.elapsedSeconds).toBeLessThan(60);
    });

    it("a player that charges blindly straight ahead loses", async () => {
      const run = await playMatch(def, blindCharge);
      expect(run.finishReason).toBe("player_out");
    });

    it("a player that keeps aiming at the opponent wins (200 points)", async () => {
      const run = await playMatch(def, perfectAim);
      expect(run.finishReason).toBe("opponent_out");
      expect(run.totalScore).toBe(200);
      expect(run.elapsedSeconds).toBeLessThan(60);
    });

    it("the Robot Sumo lesson's camera program wins (200 points)", async () => {
      const run = await playMatch(def, lessonProgram);
      expect(run.finishReason).toBe("opponent_out");
      expect(run.totalScore).toBe(200);
      expect(run.elapsedSeconds).toBeLessThan(60);
    });
  });

  // The lesson's own narrative, pinned: if a future change makes the naive
  // version win, or stops the straight-ahead version losing, the lesson's
  // text is wrong and needs rewriting along with it.
  it("lesson step 1 (drive straight) loses on the shipped start", async () => {
    const run = await playMatch(sumoShowdown(), blindCharge);
    expect(run.finishReason).toBe("player_out");
  });

  it("lesson step 2 (naive camera aim) circles to a time-out, as the lesson says", async () => {
    const run = await playMatch(sumoShowdown(), naiveCameraProgram);
    expect(run.finishReason).toBe("time_up");
    expect(run.totalScore).toBe(0);
  });

  it("the shipped Sumo Showdown is the first start above, facing the player", () => {
    const shipped = sumoShowdown().opponent!.start;
    expect(shipped.x).toBe(STARTS[0][0]);
    expect(shipped.y).toBe(STARTS[0][1]);
    expect(shipped.theta).toBeCloseTo(withOpponentAt(2.0, 2.0).opponent!.start.theta, 6);
  });

  it("the two robots never end a tick overlapping", async () => {
    const def = sumoShowdown();
    let minGap = Infinity;
    await playMatch(def, (robot) => {
      perfectAim(robot);
      const a = robot.player.state().pose;
      const b = robot.opponent.state().pose;
      minGap = Math.min(minGap, Math.hypot(a.x - b.x, a.y - b.y));
    });
    expect(minGap).toBeGreaterThan(def.arena.robot_radius * 2 - 1e-9);
  });
});

describe("Sumo opponent sensing, through the player's existing sensors", () => {
  it("distance() reads the opponent instead of the far wall when it is dead ahead", async () => {
    const def = withOpponentAt(2.0, 1.5);
    const module = await loadEngine();
    const player = new EngineWorld(module, def.arena);
    const opponent = new EngineWorld(module, { ...def.arena, start: def.opponent!.start });
    expect(player.state().sensors.distance).toBeCloseTo(1.85, 6); // 3 - 1.0 - 0.15: the wall

    stepSumo(player, opponent, def.arena, DT, SUMO_OPPONENT_COLOR);
    const o = opponent.state().pose;
    // The opponent's square footprint's near edge, minus the player's front edge.
    const expected = o.x - def.arena.robot_radius - (def.arena.start.x + def.arena.robot_radius);
    expect(player.state().sensors.distance).toBeCloseTo(expected, 6);
    player.destroy();
    opponent.destroy();
  });

  it("the camera sees the opponent as the student's named colour \"red\"", async () => {
    const def = sumoShowdown();
    const module = await loadEngine();
    const player = new EngineWorld(module, def.arena);
    const opponent = new EngineWorld(module, { ...def.arena, start: def.opponent!.start });
    stepSumo(player, opponent, def.arena, DT, SUMO_OPPONENT_COLOR);
    const target = findColor(player.camera()!, "red");
    expect(target).not.toBeNull();
    // (2,2) from (1,1.5) is ~27 deg to the player's left; negative bearing = left.
    expect(target!.bearing).toBeLessThan(-15);
    expect(target!.bearing).toBeGreaterThan(-35);
    player.destroy();
    opponent.destroy();
  });
});
