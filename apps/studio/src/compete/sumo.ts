// Robot Battle / Sumo (Competition Arena v2): the opponent's built-in AI,
// and the mutual push-out physics between the player's own robot and the
// opponent -- both independently-simulated EngineWorlds (see App.tsx). Pure
// functions, no engine/DOM dependency, same posture as score.ts. See
// docs/decisions/robot-battle-sumo.md for the full design reasoning.

import { COLORS } from "../lib/vision";
import type { WorldDef } from "../lib/validateWorld";

/** The opponent's colour, used both as the dynamic obstacle's ray/camera
 * colour and as Viewport3D's mesh colour. Deliberately the student's own
 * named "red" (lib/vision.ts / okrobo.vision.COLORS), so find_color(camera,
 * "red") and the Blocks "find red" block can hunt it -- the player's car is
 * blue and a Sumo ring has no other obstacles, so it is unambiguous. */
export const SUMO_OPPONENT_COLOR: [number, number, number] = [...COLORS.red] as [number, number, number];

export interface Pose {
  x: number;
  y: number;
  theta: number;
}

const CHARGE_SPEED = 0.1; // m/s, half the player's own 0.2 m/s PROGRAM_SPEED
const TURN_GAIN = 1.5; // proportional response to bearing error
const MAX_ANGULAR_SPEED = 2.0; // rad/s cap, avoids an unrealistic spin-in-place
/** Extra gap beyond touching (2 x robot_radius) that still counts as
 * "engaged" -- covers the one-tick jitter of push-out resolution. */
const ENGAGED_MARGIN = 0.02; // m

/**
 * The one v2 opponent behavior, "wander_toward_player": turn toward the
 * player and charge, forward speed scaled by cos(bearing error) clamped at 0
 * (full charge when facing the player, turning in place when the player is
 * behind it -- it never reverses and never backs off).
 *
 * Once ENGAGED (touching, within ENGAGED_MARGIN), it stops steering and just
 * drives straight: two sumo robots locked in a shove can't pivot freely.
 * This rule is what makes the match winnable by a real student program.
 * Without it the opponent re-aims every 10 ms tick, while a student's
 * blocking turn_left()/forward() calls re-aim every few hundred ms, and any
 * glancing contact turns into an endless orbit (measured: every camera-
 * based strategy timed out). With it, a player that keeps re-aiming at the
 * opponent wins, and one that doesn't still loses -- see sumoMatch.test.ts
 * for the full matrix, played against the real engine.
 *
 * CHARGE_SPEED is half the player's own PROGRAM_SPEED/CRUISE_SPEED (0.2
 * m/s): a player that sits still gets pushed out (~25 s), a player that
 * meets it head-on and keeps aiming out-pushes it (mutual push-out splits
 * the overlap 50/50, so the net drift is (0.2 - 0.1) / 2 = 0.05 m/s).
 *
 * No internal state -- purely reactive to the two current poses each call,
 * same "pure logic" posture as score.ts. Returns wheel speeds in the same
 * (left, right) shape World.drive expects, converted from a target
 * (forward, angular) using the arena's own wheel_base -- the same
 * v = (left+right)/2, w = (right-left)/wheelBase relationship
 * engine/src/world.cpp integrates, just solved in reverse.
 */
export function stepOpponentAi(
  opponentPose: Pose,
  playerPose: Pose,
  arena: Pick<WorldDef, "wheel_base" | "robot_radius">,
): { left: number; right: number } {
  const dx = playerPose.x - opponentPose.x;
  const dy = playerPose.y - opponentPose.y;
  const bearing = Math.atan2(dy, dx);
  const angleDiff = Math.atan2(Math.sin(bearing - opponentPose.theta), Math.cos(bearing - opponentPose.theta));

  const engaged = Math.hypot(dx, dy) < arena.robot_radius * 2 + ENGAGED_MARGIN;
  const forward = CHARGE_SPEED * Math.max(0, Math.cos(angleDiff));
  const angular = engaged ? 0 : Math.max(-MAX_ANGULAR_SPEED, Math.min(MAX_ANGULAR_SPEED, TURN_GAIN * angleDiff));

  return {
    left: forward - (angular * arena.wheel_base) / 2,
    right: forward + (angular * arena.wheel_base) / 2,
  };
}

/**
 * Circle-vs-circle mutual push-out: if the player's and opponent's own
 * collision circles (each of radius `combinedRadius / 2` in the common
 * case of equal-sized robots, though this only needs their sum) overlap,
 * split the correction 50/50 along the center-to-center vector so each
 * body moves exactly half the overlap -- the two-dynamic-body case
 * engine/src/world.cpp's own push-out loop was never built for (it always
 * assigns 100% of the correction to the one moving circle, against a
 * static box). Returns null when not touching. Degenerate-center guard
 * mirrors the C++ pattern exactly (push along an arbitrary axis rather
 * than dividing by ~0).
 */
export function resolvePush(playerPose: Pose, opponentPose: Pose, combinedRadius: number): { player: Pose; opponent: Pose } | null {
  const dx = playerPose.x - opponentPose.x;
  const dy = playerPose.y - opponentPose.y;
  let dist = Math.hypot(dx, dy);
  if (dist >= combinedRadius) return null;

  let ux: number;
  let uy: number;
  if (dist < 1e-9) {
    ux = 1;
    uy = 0;
    dist = 0;
  } else {
    ux = dx / dist;
    uy = dy / dist;
  }
  const half = (combinedRadius - dist) / 2;

  return {
    player: { x: playerPose.x + ux * half, y: playerPose.y + uy * half, theta: playerPose.theta },
    opponent: { x: opponentPose.x - ux * half, y: opponentPose.y - uy * half, theta: opponentPose.theta },
  };
}

/**
 * The Sumo win condition: has this pose been pushed to (or past) the
 * arena's own wall-clamp boundary? Deliberately NOT "past the raw
 * arena_width/height rectangle" -- the opponent is its own independent
 * EngineWorld, and World::step's own wall clamp (engine/src/world.cpp)
 * unconditionally re-clamps every pose to [robot_radius, size - robot_radius]
 * on the very next step() regardless of how it got there, so a pose that
 * was pushed geometrically outside the rectangle would just get silently
 * snapped back inside one tick later -- "out" could never durably register.
 * Checking against the same boundary the engine itself enforces means the
 * win condition latches at the exact moment the opponent is pinned against
 * the wall, which is also the correct visual: it settles at the boundary,
 * the same way the player's own robot already visibly stops at a wall today.
 */
export function isOutOfBounds(pose: Pose, arena: Pick<WorldDef, "arena_width" | "arena_height" | "robot_radius">): boolean {
  const eps = 1e-6;
  return (
    pose.x <= arena.robot_radius + eps ||
    pose.x >= arena.arena_width - arena.robot_radius - eps ||
    pose.y <= arena.robot_radius + eps ||
    pose.y >= arena.arena_height - arena.robot_radius - eps
  );
}

/** The slice of EngineWorld a Sumo tick needs. Structural, so this module
 * stays free of any engine/WASM import (tests pass real EngineWorlds; the
 * shape is all that matters). */
export interface SumoBody {
  state(): { pose: Pose };
  apply(command: { type: "drive"; left: number; right: number }): void;
  step(dt: number): void;
  setPose(x: number, y: number, theta: number): void;
  setDynamicObstacle(x: number, y: number, width: number, height: number, color: [number, number, number]): void;
}

/**
 * One Sumo tick, run right AFTER the player's own World has already stepped
 * (App.tsx calls this from onEngineStep, which ProgramRunner.tick invokes
 * once per simulated step):
 *
 *   1. the opponent's AI picks wheel speeds from both current poses, and
 *      its own World steps by the same dt;
 *   2. mutual push-out resolves any overlap, writing corrected poses back
 *      into both Worlds;
 *   3. the opponent's footprint is handed to the player's World as its
 *      dynamic obstacle, so the student's existing distance()/lidar() see it.
 *
 * Returns both final poses for score.ts's evaluateTick. The one shared code
 * path for the real app and sumoMatch.test.ts, which plays whole matches
 * through it against the real WASM engine.
 */
export function stepSumo(
  player: SumoBody,
  opponent: SumoBody,
  arena: Pick<WorldDef, "robot_radius" | "wheel_base">,
  dt: number,
  opponentColor: [number, number, number],
): { playerPose: Pose; opponentPose: Pose } {
  let playerPose = player.state().pose;
  const { left, right } = stepOpponentAi(opponent.state().pose, playerPose, arena);
  opponent.apply({ type: "drive", left, right });
  opponent.step(dt);

  const corrected = resolvePush(playerPose, opponent.state().pose, arena.robot_radius * 2);
  if (corrected) {
    player.setPose(corrected.player.x, corrected.player.y, corrected.player.theta);
    opponent.setPose(corrected.opponent.x, corrected.opponent.y, corrected.opponent.theta);
    playerPose = corrected.player;
  }

  const opponentPose = opponent.state().pose;
  const size = arena.robot_radius * 2;
  player.setDynamicObstacle(opponentPose.x, opponentPose.y, size, size, opponentColor);
  return { playerPose, opponentPose };
}
