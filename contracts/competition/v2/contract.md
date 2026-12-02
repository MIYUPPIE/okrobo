# Competition Definition v2

A self-contained challenge: an arena plus a list of objectives a student's own robot program is scored against while it runs. Defined in [schema.json](schema.json), examples in [examples/](examples/), one fixture per validation rule in [invalid/](invalid/).

v1's model is unchanged and documented in [../v1/contract.md](../v1/contract.md); this file covers only what's new.

## New in v2: Competition Arena's first multi-robot mode (Robot Battle / Sumo)

v1's own "Non-goals" section said outright: *"No multi-robot competitions, no AI opponents... Those are product-level features layered on top of a single competition run, not part of this document."* v2 is that layer, added additively — every v1-shaped competition (no `opponent` field, no `push_opponent_out` objective) still parses and behaves identically.

- **`opponent`** (optional object): a second, independently-simulated robot sharing the arena. Has its own `start` pose (same shape as `arena.start`) and a `behavior` — in v2, only `"wander_toward_player"` exists (an explicit enum-of-one, not assumed, so a fuller bot roster — defensive, aggressive, strategic — can be added later with no version fork; see `nextphase.md`'s own bot list). The opponent is a fixed, built-in AI, **not** student-programmable and **not** a Robot Builder-authored (custom) robot — those stay separate concerns.
- **`push_opponent_out`** objective: awarded once, the first time the opponent's own pose reaches the arena's **wall-clamp boundary** (`robot_radius` from any edge) — the Sumo win condition. Not "leaves the `arena_width` x `arena_height` rectangle": each robot is its own engine `World`, and `World::step`'s wall clamp snaps any pose back to `[robot_radius, size - robot_radius]` on the next step, so a pose pushed past the rectangle would be silently undone one tick later. Requires `opponent` to be present (enforced by the hand-written validator, `objective-push-opponent-out-without-opponent` in `invalid/`, the same way `time_limit`'s at-most-one rule is validator-enforced rather than schema-expressed).

## New in v2: a ring-out ends the match

Whenever a competition has an `opponent`, a ring-out ends the run on the spot, the same way the time limit does (`score.ts`'s `evaluateTick`):

| What happened | `finishReason` | Score |
|---|---|---|
| Opponent reached the boundary | `"opponent_out"` | `push_opponent_out`'s points, if the competition has that objective |
| Player reached the boundary (pushed, or drove there) | `"player_out"` | nothing for `push_opponent_out` |
| Both on the same tick | `"opponent_out"` | the opponent only gets there if something pushed it |
| Ring-out and time limit on the same tick | the ring-out reason | it's the more specific reason |

A competition without an `opponent` never produces either reason: touching a wall in a single-robot competition is not a ring-out.

## Why this still needs no student-facing API change, but does need two small engine additions

v1's own core claim — "the student's program never sees this" — still holds: a student writing against `okrobo.Robot`/Blocks/C++ has no idea an opponent exists, calls the exact same `forward()`/`distance()`/`lidar()` it always has. But unlike every other Competition Arena addition so far, Sumo needed two small, genuinely new capabilities in `engine/src/world.hpp`/`.cpp` (mirrored in `runtime/python/okrobo/_sim.py`, parity-gated):

1. **`World::set_pose(Pose)`** — a raw pose overwrite, bypassing `drive()`/`step()`. The mutual push-out between the player's robot and the opponent (two independently-simulated dynamic circles) is resolved in TypeScript (`apps/studio/src/compete/sumo.ts`'s `resolvePush`), the same architectural layer as every other Competition Arena mechanic — but applying the correction requires writing a computed pose back into each `World`, which no export supported before v2.
2. **`World::set_dynamic_obstacle(Obstacle)` / `clear_dynamic_obstacle()`** — a second body's footprint (the opponent's) that `ray()`/`ray_hit()`/`distance()` check against, in addition to the arena's real static obstacles, without it being a real `Obstacle` in the fixed `obstacles[]` array. This is what makes the pedagogical point of Sumo real: the student's **existing** `distance()`/`lidar()` blocks gain genuine opponent awareness for free, with zero new student-facing API. It is deliberately **not** checked by `step()`'s own wall/static-obstacle push-out loop — that stays exactly as before; two dynamic bodies pushing each other is resolved one layer up, in TS, so the same contact is never resolved twice.

Both additions are small, mechanical, and parity-gated exactly like every other engine primitive — see `engine/tests/test_world.cpp`'s `test_set_pose_*`/`test_dynamic_obstacle_*` cases and the extended `engine/tests/parity/scenario.json`. Neither is competition-specific in the engine's own eyes: they're generic `World` capabilities a competition-layer caller happens to be the only current user of, the same relationship `World::add_obstacle` already has to the (non-competition) camera/vision lessons.

## Sumo scoring lives entirely in TypeScript, same as everything else in this contract

`apps/studio/src/compete/sumo.ts` (new) holds:
- `stepOpponentAi(opponentPose, playerPose, arena)`: the one v2 behavior (see below).
- `resolvePush(playerPose, opponentPose, combinedRadius)`: circle-vs-circle mutual push-out, split 50/50 — the two-dynamic-body case the engine's own `step()` push-out loop was never built for (see above).
- `isOutOfBounds(pose, arena)`: the ring-out test, against the wall-clamp boundary (see above), no new geometry type.
- `stepSumo(player, opponent, arena, dt, color)`: one whole Sumo tick (AI, opponent step, push-out, dynamic obstacle), shared by `App.tsx` and the real-engine match tests.

`score.ts`'s `evaluateTick` gained an optional opponent-pose parameter (defaulted away for every existing single-robot competition) to evaluate `push_opponent_out` and the ring-outs. `FinishReason` gained `"opponent_out"`/`"player_out"`. `CompetitionRunState`/`ObjectiveOutcome` needed no shape changes — the new objective fits the existing `{index, objective, points, achieved, hits, locked}` shape with `hits`/`locked` unused, the same way `time_limit` already leaves them unused.

## The `wander_toward_player` behavior

Turns toward the player and charges at 0.1 m/s (half the player's own 0.2 m/s `forward()` speed), forward speed scaled by `cos(bearing error)` clamped at 0. It never reverses. Once **engaged** (centres within `2 x robot_radius + 0.02 m`) it stops steering and drives straight. Two robots locked in a shove can't pivot freely, and without this rule the opponent (re-aiming every 10 ms tick) out-steers any student program (re-aiming between blocking `turn_left()`/`forward()` calls), so every glancing contact became an endless orbit. Its colour is exactly the student's named `"red"`, so `find_color(robot.camera(), "red")` and the Blocks colour blocks can find it.

The resulting balance is pinned by `apps/studio/src/compete/sumoMatch.test.ts`, played against the real WASM engine across 8 opponent start positions: a robot that does nothing loses, one that drives blindly straight loses, one that keeps aiming wins, and the Robot Sumo lesson's camera program wins.

## Non-goals (v2)

Everything v1 already excluded still applies. Additionally, deliberately not in v2:
- Only one opponent behavior (`wander_toward_player`). `nextphase.md`'s fuller roster (Beginner/Defensive/Aggressive/Strategic/Adaptive bots) is real future scope once this lands and is played with.
- No separate win/lose/draw field. The outcome is carried by `finishReason` (`opponent_out` / `player_out` / `time_up`) plus the points, the same model every other competition uses. A first-class match-result record (for tournaments, head-to-head history) is a product-level addition, same reasoning v1 gave for deferring tournaments/leaderboards.
- No dedicated "opponent bearing" sensor. Students sense the opponent through what they already have: `distance()`/`lidar()` and `camera()` + `find_color()` all see it through the dynamic-obstacle mechanism above. Its sensed footprint is an axis-aligned square of side `2 x robot_radius` (the engine's existing obstacle shape), while contact uses circles, so `distance()` can read up to ~6 cm long when approaching it diagonally.
- Still no Robot Builder-authored opponents, and still car-only (`robot: "car"` — the opponent is also always a car-shaped body, matching the player).

## Versioning

`v1` is frozen — its own single-robot model is a complete, still-valid contract; nothing here changes it. This directory follows the same "changes go to v3/" policy once its own mirror ships.
