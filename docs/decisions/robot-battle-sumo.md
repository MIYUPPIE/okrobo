# Decision: Robot Battle / Sumo (Competition Arena's first multi-robot mode)

**Date:** 2026-12-02 (started 2026-09-12)

## Scope

`nextphase.md`'s brainstorm lists Robot Sumo as the first Battle mode. This slice ships one playable Sumo competition end to end: a second, independently simulated robot with a built-in AI, mutual push-out physics, ring-out win/lose rules, a red opponent the student's existing sensors can see, a lesson whose program is proven to win, and the contract to describe it (`contracts/competition/v2`). It adds no new student-facing API: the student's program calls the same `forward()`/`distance()`/`camera()` it always has.

Measurable outcome: a student can open Compete → Sumo Showdown, run a program, and get a match that ends on its own with "You pushed the opponent out!" (200 points) or "You were pushed out". The balance (what wins and what loses) is pinned by a real-engine test matrix, not eyeballed.

## Architecture: two Worlds, glued in TypeScript

The opponent is a second `EngineWorld`, built from the competition's arena with the opponent's own start pose (`App.tsx`, its own effect keyed on `competition`, separate from the player's `[world]`-keyed engine so picking a competition never rebuilds the player's engine). Every simulated step, after the player's World steps, `onEngineStep` calls `sumo.ts`'s `stepSumo`:

1. `stepOpponentAi` picks wheel speeds; the opponent's World steps by the same `dt`.
2. `resolvePush` separates the two circles 50/50 along the centre line; `World::set_pose` writes both corrected poses back.
3. The opponent's footprint goes into the player's World as its **dynamic obstacle**, so `distance()`, `lidar()` and `camera()` see it.

`evaluateTick` then scores with both poses. Two engine additions were needed (`engine/src/world.hpp`, mirrored in `runtime/python/okrobo/_sim.py`, parity-gated by `engine/tests/parity/scenario.json`): `set_pose` and `set_dynamic_obstacle`/`clear_dynamic_obstacle`. The dynamic obstacle is sensing-only; `step()`'s own wall/static-obstacle push-out ignores it, so the same contact is never resolved twice.

Considered and rejected: one engine World holding both robots. That would turn `World` (single robot, contract v0 since Phase 0) into a multi-body simulator, a contract change touching C++, WASM, Python and every parity test, for a feature that only needs two independent bodies plus a contact rule.

## Rules: a ring-out ends the match

The ring edge is the **wall-clamp boundary** (`robot_radius` from an edge), not the arena rectangle, because each World re-clamps its own pose every step; a "past the rectangle" test could never latch. With an `opponent` present: opponent out → `opponent_out` (win, `push_opponent_out` points); player out, pushed or self-driven → `player_out` (loss); both on one tick → the player; a ring-out on the same tick as the time limit beats `time_up`. `App.tsx` halts on any self-finish reason (`SELF_FINISH_REASONS`). Once finished, the opponent freezes (`competeFinishedRef`) even if Run is pressed again without Reset, and Reset / "Run again" resets the opponent's World too.

## Balance: found by measurement, not by guessing

The first version of the AI (charge at 0.15 m/s, back off when within 0.3 m) never actually pushed: 0.3 m is exactly touching distance, so it reversed on contact. Fixing that exposed the real problem, which only a real-engine match harness could show:

- **Head-on start is a knife edge.** With the opponent dead ahead, a 1 mm offset decided whether a blind straight charge won or lost. Shipped start moved off-axis: (2.0, 2.0), facing the player.
- **Every camera-based student strategy stalled into an orbit.** Measured cause, two parts: (a) the opponent re-aims every 10 ms tick, while a student's blocking `turn_*()`/`forward()` calls re-aim every few hundred ms, and frictionless circles turn any glancing push into sliding; (b) at contact range the camera under-reads bearing (true 15° reads 3.8°, 25° reads 12° at 0.32 m), because the frame edges clip the target and pull its centroid inward. Varying the deadband, step size, and the opponent's max turn rate changed nothing.
- **Fix:** once engaged (centres within `2r + 2 cm`) the opponent stops steering and drives straight. Physically honest (robots locked in a shove can't pivot freely) and it breaks the orbit. Charge speed 0.1 m/s (half the player's).

Result, pinned by `apps/studio/src/compete/sumoMatch.test.ts` across 8 opponent starts against the real WASM engine: idle loses (~25 s), blind straight charge loses (~9 s), continuous ideal aim wins (~20-30 s), the lesson's camera program wins (~25-33 s). The camera under-read in (b) became the lesson itself (`packs/core/lessons/07-robot-sumo.md`): "turn twice as far when the red fills more than half the picture". The test also pins the lesson's narrative (step 1 loses, step 2 stalls to a time-out) so the text can't silently go stale.

## The opponent is the student's "red"

It was orange (`[230,120,30]`), which matches none of `find_color`'s named colours within tolerance, so a camera lesson was impossible, and `Viewport3D` hardcoded a second, different orange. Now `SUMO_OPPONENT_COLOR` in `sumo.ts` is `lib/vision.ts`'s `COLORS.red`, used for both the ray colour and the mesh. The player car is blue and the ring has no obstacles, so red is unambiguous.

## Other fixes made while finishing this

- `onEngineStep` depended on the `opponentEngine` state, and `onEngineStep` is a dependency of `Viewport3D`'s scene effect, so the whole Three.js scene was torn down and rebuilt when the opponent finished loading. It now reads a ref.
- `packs/core/pack.json` had drifted (listed 3 of 6 competitions and was missing lesson 06) because the app globs the directories, so nothing noticed. Added a reverse test ("lists every lesson and competition file it ships") and bumped core to 1.2.0.

## The e2e can't assume what program is running

The Sep 12 e2e step assumed Run on Sumo Showdown executes the empty-workspace cruise. It doesn't: earlier e2e sections leave the default wall-avoider on the Blocks workspace, and the wall-avoider also steers away from the opponent (the dynamic obstacle reads like any obstacle), so it survives the whole 60 s, and no ring-out is guaranteed. Blockly can't be edited over CDP. So the scoreboard gained a **"Gap to opponent"** row (`CompetitionRunState.opponentGap`, edge to edge, from the start poses onward). That's useful to students, and it only changes if App.tsx builds the opponent, runs `stepSumo`, and passes its pose to `evaluateTick`. The e2e reads 0.82 m before Run, requires it to drop below 0.5 m after, and then requires the match to end on its own (ring-out or time limit) with no Stop.

## Unrelated gate fix

`src/python/integration.test.ts`'s "arduino-cli missing" test depended on the machine not having arduino-cli; it now does (`~/.local/bin`), which made `test-all.sh` red. The test's sidecar now runs with every `PATH` entry containing `arduino-cli` stripped, so the branch it covers is deterministic everywhere.

## Known limitations

- The opponent's sensed footprint is the engine's existing axis-aligned square (side `2r`); contact uses circles. `distance()` can read up to ~6 cm long on a diagonal approach.
- `resolvePush` is position-only (no momentum, no friction); the engaged no-steer rule stands in for contact friction.
- One behavior (`wander_toward_player`), car only, no Robot Builder robots as opponents. See `contracts/competition/v2/contract.md`'s non-goals.

## Verification

`engine` ctest (3 new World tests), `runtime/python` pytest (3 new), WASM parity (car 2086 states incl. dynamic-obstacle phases, max diff 8.88e-16), `apps/studio` vitest (1013 passing, incl. `sumoMatch.test.ts`'s real-engine matches), typecheck, build, and the real-browser e2e (203 checks): Sumo Showdown loads, shows its objective and a 0.82 m starting gap, the gap closes once Run is pressed, and the match ends on its own.
