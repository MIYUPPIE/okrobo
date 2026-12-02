import { describe, expect, it } from "vitest";
import { isOutOfBounds, resolvePush, stepOpponentAi, type Pose } from "./sumo";

const WHEEL_BASE = 0.15;
const ARENA = { wheel_base: WHEEL_BASE, robot_radius: 0.15 };

describe("stepOpponentAi", () => {
  it("drives straight forward when the player is directly ahead", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: 1, y: 0, theta: 0 };
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect(left).toBeCloseTo(right, 9);
    expect(left).toBeGreaterThan(0);
  });

  it("turns left (right wheel faster) when the player is to its left", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: 0, y: 1, theta: 0 }; // +y is to the left of facing +x
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect(right).toBeGreaterThan(left);
  });

  it("turns right (left wheel faster) when the player is to its right", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: 0, y: -1, theta: 0 };
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect(left).toBeGreaterThan(right);
  });

  it("keeps charging on contact instead of backing off (a sitting-still player gets pushed)", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: 0.29, y: 0, theta: 0 }; // overlapping two 0.15 m radii
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect(left + right).toBeGreaterThan(0);
    expect(left).toBeCloseTo(right, 9);
  });

  it("stops steering once engaged (touching), and drives straight on", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: 0.3 * Math.cos(0.4), y: 0.3 * Math.sin(0.4), theta: 0 }; // touching, 23 deg to its left
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect(left).toBeCloseTo(right, 9);
    expect(left).toBeGreaterThan(0);
  });

  it("steers again as soon as contact breaks", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: 0.4 * Math.cos(0.4), y: 0.4 * Math.sin(0.4), theta: 0 };
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect(right).toBeGreaterThan(left);
  });

  it("never reverses, even when the player is directly behind it", () => {
    const opponent: Pose = { x: 0, y: 0, theta: 0 };
    const player: Pose = { x: -1, y: 0.001, theta: 0 };
    const { left, right } = stepOpponentAi(opponent, player, ARENA);
    expect((left + right) / 2).toBeCloseTo(0, 9); // cos(~pi) clamped to 0: turn in place
    expect(right).not.toBeCloseTo(left, 6);
  });

  it("charges at half the player's own 0.2 m/s cruise, so head-on is winnable", () => {
    const { left, right } = stepOpponentAi({ x: 0, y: 0, theta: 0 }, { x: 1, y: 0, theta: 0 }, ARENA);
    expect((left + right) / 2).toBeCloseTo(0.1, 9);
  });

  it("caps its turn rate", () => {
    const { left, right } = stepOpponentAi({ x: 0, y: 0, theta: 0 }, { x: 0, y: 1, theta: 0 }, ARENA);
    expect((right - left) / WHEEL_BASE).toBeCloseTo(2.0, 9);
  });
});

describe("resolvePush", () => {
  it("returns null when the two circles don't overlap", () => {
    const player: Pose = { x: 0, y: 0, theta: 0 };
    const opponent: Pose = { x: 1, y: 0, theta: 0 };
    expect(resolvePush(player, opponent, 0.3)).toBeNull();
  });

  it("returns null when exactly touching (not yet overlapping)", () => {
    const player: Pose = { x: 0, y: 0, theta: 0 };
    const opponent: Pose = { x: 0.3, y: 0, theta: 0 };
    expect(resolvePush(player, opponent, 0.3)).toBeNull();
  });

  it("splits the correction 50/50 along the center-to-center vector", () => {
    const player: Pose = { x: 0, y: 0, theta: 1.2 };
    const opponent: Pose = { x: 0.1, y: 0, theta: -0.4 };
    const combinedRadius = 0.3;
    const result = resolvePush(player, opponent, combinedRadius);
    expect(result).not.toBeNull();
    const { player: p, opponent: o } = result!;
    // Exactly combinedRadius apart after correction.
    expect(Math.hypot(p.x - o.x, p.y - o.y)).toBeCloseTo(combinedRadius, 9);
    // Each moved by exactly half the overlap, in opposite directions.
    // Opponent sits at +x from the player, so pushing them apart moves the
    // player toward -x and the opponent toward +x.
    const overlap = combinedRadius - 0.1;
    expect(p.x - player.x).toBeCloseTo(-overlap / 2, 9);
    expect(o.x - opponent.x).toBeCloseTo(overlap / 2, 9);
    // Headings are untouched -- this is a position-only correction.
    expect(p.theta).toBe(player.theta);
    expect(o.theta).toBe(opponent.theta);
  });

  it("handles exactly coincident centers without dividing by zero", () => {
    const pose: Pose = { x: 1, y: 1, theta: 0 };
    const result = resolvePush(pose, { ...pose }, 0.3);
    expect(result).not.toBeNull();
    const { player: p, opponent: o } = result!;
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(o.x) && Number.isFinite(o.y)).toBe(true);
    expect(Math.hypot(p.x - o.x, p.y - o.y)).toBeCloseTo(0.3, 9);
  });
});

describe("isOutOfBounds", () => {
  const arena = { arena_width: 3, arena_height: 3, robot_radius: 0.15 };

  it("is false at the center of the arena", () => {
    expect(isOutOfBounds({ x: 1.5, y: 1.5, theta: 0 }, arena)).toBe(false);
  });

  it("is false just inside the wall-clamp boundary", () => {
    expect(isOutOfBounds({ x: 0.2, y: 1.5, theta: 0 }, arena)).toBe(false);
    expect(isOutOfBounds({ x: 2.8, y: 1.5, theta: 0 }, arena)).toBe(false);
  });

  it("is true exactly at the wall-clamp boundary (each of the 4 edges)", () => {
    expect(isOutOfBounds({ x: 0.15, y: 1.5, theta: 0 }, arena)).toBe(true);
    expect(isOutOfBounds({ x: 2.85, y: 1.5, theta: 0 }, arena)).toBe(true);
    expect(isOutOfBounds({ x: 1.5, y: 0.15, theta: 0 }, arena)).toBe(true);
    expect(isOutOfBounds({ x: 1.5, y: 2.85, theta: 0 }, arena)).toBe(true);
  });

  it("is true past the boundary", () => {
    expect(isOutOfBounds({ x: 0.05, y: 1.5, theta: 0 }, arena)).toBe(true);
    expect(isOutOfBounds({ x: 2.95, y: 1.5, theta: 0 }, arena)).toBe(true);
  });
});
