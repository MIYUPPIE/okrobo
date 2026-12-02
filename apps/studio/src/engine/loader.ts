// Loads the WASM engine built by scripts/build-engine-wasm.sh from
// src/generated/okrobo_engine.js. The file is generated (gitignored), so it is
// referenced through import.meta.glob: Vite resolves it as a normal module in
// dev, build, and tests, and yields nothing (instead of failing the build)
// when the engine has not been compiled yet — the studio then shows its
// "engine not built" fallback.
//
// It must NOT live in public/: Vite's dev server refuses to serve public files
// as ES modules, which silently breaks `npm run dev` and `tauri dev`.

export interface EngineModule {
  _world_create(
    arenaWidth: number,
    arenaHeight: number,
    robotRadius: number,
    wheelBase: number,
    startX: number,
    startY: number,
    startTheta: number,
  ): number;
  _world_destroy(world: number): void;
  _world_drive(world: number, left: number, right: number): void;
  _world_stop(world: number): void;
  _world_reset(world: number): void;
  _world_step(world: number, dt: number): void;
  _world_tick(world: number): number;
  _world_x(world: number): number;
  _world_y(world: number): number;
  _world_theta(world: number): number;
  _world_distance(world: number): number;
  _world_collided(world: number): number;
  _world_ray(world: number, offset: number): number;
  _world_add_obstacle(
    world: number,
    x: number,
    y: number,
    width: number,
    height: number,
    r: number,
    g: number,
    b: number,
  ): void;
  _world_obstacle_count(world: number): number;
  _world_set_pose(world: number, x: number, y: number, theta: number): void;
  _world_set_dynamic_obstacle(
    world: number,
    x: number,
    y: number,
    width: number,
    height: number,
    r: number,
    g: number,
    b: number,
  ): void;
  _world_clear_dynamic_obstacle(world: number): void;
  _world_render_camera(world: number, width: number, height: number): number;
  _world_camera_buffer(): number;
  HEAPU8: Uint8Array;
  _arm_create(): number;
  _arm_destroy(arm: number): void;
  _arm_set_target(arm: number, joint: number, angle: number): void;
  _arm_stop(arm: number): void;
  _arm_reset(arm: number): void;
  _arm_step(arm: number, dt: number): void;
  _arm_tick(arm: number): number;
  _arm_angle(arm: number, joint: number): number;
  _arm_target(arm: number, joint: number): number;
  _arm_moving(arm: number): number;
  _arm_tip_x(arm: number): number;
  _arm_tip_y(arm: number): number;
  _arm_tip_z(arm: number): number;
  _arm_grip(arm: number): number;
  _arm_release(arm: number): void;
  _arm_holding(arm: number): number;
  _arm_object_x(arm: number): number;
  _arm_object_y(arm: number): number;
  _arm_object_z(arm: number): number;
  _drone_create(
    arenaWidth: number,
    arenaHeight: number,
    robotRadius: number,
    maxAltitude: number,
    startX: number,
    startY: number,
    startZ: number,
    startTheta: number,
  ): number;
  _drone_destroy(drone: number): void;
  _drone_drive(drone: number, forward: number, vertical: number, yawRate: number): void;
  _drone_stop(drone: number): void;
  _drone_reset(drone: number): void;
  _drone_step(drone: number, dt: number): void;
  _drone_tick(drone: number): number;
  _drone_x(drone: number): number;
  _drone_y(drone: number): number;
  _drone_z(drone: number): number;
  _drone_theta(drone: number): number;
  _drone_distance(drone: number): number;
  _drone_collided(drone: number): number;
  _drone_ray(drone: number, offset: number): number;

  // Robot Builder Phase 3/4/5 (contracts/robot-def/v0, contracts/world-def/v0):
  // an arbitrary built robot, optionally tested in a static world, simulated
  // with MuJoCo -- bodies, joints, actuators (Phase 3), seven of the eight
  // sensor types (Phase 4; no `camera`, see docs/decisions/robot-builder-sensors.md),
  // and static world objects (Phase 5, see docs/decisions/robot-builder-world.md).
  /** `robotJson`/`robotLen` describe a UTF-8-encoded robot-def document
   * already written into HEAPU8. `worldJson`/`worldLen` describe an
   * optional world-def document the same way -- `worldLen === 0` means no
   * world (just the robot and the floor). Returns 0 (falsy) on parse/
   * MJCF-compile failure. */
  _built_create(robotJson: number, robotLen: number, worldJson: number, worldLen: number): number;
  _built_destroy(robot: number): void;
  _built_step(robot: number, dt: number): void;
  _built_body_count(robot: number): number;
  _built_actuator_count(robot: number): number;
  /** Returns 1 if accepted, 0 if that actuator has no MJCF equivalent
   * (targets a ball/free joint) or the index is out of range. */
  _built_set_actuator_ctrl(robot: number, index: number, value: number): number;
  /** Fills the shared pose buffer; returns the body count written. */
  _built_sync_body_poses(robot: number): number;
  /** Address of the pose buffer (7 float64s per body: x,y,z, then MuJoCo's
   * native w,x,y,z quaternion order) -- read via HEAPF64. */
  _built_body_pose_buffer(): number;
  _built_sensor_count(robot: number): number;
  /** robot.sensors[index]'s output width (0 for `camera`). */
  _built_sensor_output_count(robot: number, index: number): number;
  /** Fills the shared sensor buffer; returns doubles written (0 if the
   * robot's total sensor width exceeded the engine's fixed buffer -- a
   * documented no-sync, not a crash). */
  _built_sync_sensor_data(robot: number): number;
  /** Address of the sensor buffer -- read via HEAPF64. */
  _built_sensor_data_buffer(): number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  HEAPF64: Float64Array;
}

type EngineFactory = { default: () => Promise<EngineModule> };

const ENGINE_PATH = "../generated/okrobo_engine.js";
const engineModules = import.meta.glob<EngineFactory>("../generated/okrobo_engine.js");

export const ENGINE_MISSING_MESSAGE =
  "engine not built: run ./scripts/build-engine-wasm.sh, then reload";

export async function loadEngine(): Promise<EngineModule> {
  const load = engineModules[ENGINE_PATH];
  if (!load) throw new Error(ENGINE_MISSING_MESSAGE);
  return (await load()).default();
}
