import type { Command, State } from "../contracts/robotApi";
import type { WorldDef } from "../lib/validateWorld";
import type { EngineModule } from "./loader";

/** A world instance inside the WASM engine, speaking contract v0. */
export class EngineWorld {
  private readonly module: EngineModule;
  private readonly handle: number;

  constructor(module: EngineModule, world: WorldDef) {
    this.module = module;
    this.handle = module._world_create(
      world.arena_width,
      world.arena_height,
      world.robot_radius,
      world.wheel_base,
      world.start.x,
      world.start.y,
      world.start.theta,
    );
    for (const obstacle of world.obstacles) {
      module._world_add_obstacle(
        this.handle,
        obstacle.x,
        obstacle.y,
        obstacle.width,
        obstacle.height,
        obstacle.color[0],
        obstacle.color[1],
        obstacle.color[2],
      );
    }
  }

  apply(command: Command): void {
    switch (command.type) {
      case "drive":
        this.module._world_drive(this.handle, command.left, command.right);
        break;
      case "stop":
        this.module._world_stop(this.handle);
        break;
      case "reset":
        this.module._world_reset(this.handle);
        break;
    }
  }

  step(dt: number): void {
    this.module._world_step(this.handle, dt);
  }

  /** Distance to the wall along heading+offset radians (v1 lidar primitive). */
  ray(offset: number): number {
    return this.module._world_ray(this.handle, offset);
  }

  /**
   * Overwrite this World's pose directly, bypassing drive/step. Competition-
   * layer use only (e.g. Sumo's mutual push-out, resolved here in TS) — not
   * part of the student-facing robot API.
   */
  setPose(x: number, y: number, theta: number): void {
    this.module._world_set_pose(this.handle, x, y, theta);
  }

  /**
   * Set/clear the one dynamic obstacle this World's own sensors (ray/
   * distance/lidar) should see, without it being a real static obstacle —
   * e.g. a Sumo opponent's live position, refreshed every tick by whoever
   * owns both Worlds.
   */
  setDynamicObstacle(x: number, y: number, width: number, height: number, color: [number, number, number]): void {
    this.module._world_set_dynamic_obstacle(this.handle, x, y, width, height, color[0], color[1], color[2]);
  }

  clearDynamicObstacle(): void {
    this.module._world_clear_dynamic_obstacle(this.handle);
  }

  /**
   * Render a camera frame (contract v2). Returns RGB bytes, row-major from the
   * top. The buffer is copied out of the WASM heap because the engine reuses
   * it for the next frame.
   */
  camera(width = 64, height = 48): { width: number; height: number; pixels: Uint8Array } | null {
    const written = this.module._world_render_camera(this.handle, width, height);
    if (written === 0) return null;
    const address = this.module._world_camera_buffer();
    return {
      width,
      height,
      pixels: this.module.HEAPU8.slice(address, address + written),
    };
  }

  state(): State {
    return {
      tick: this.module._world_tick(this.handle),
      pose: {
        x: this.module._world_x(this.handle),
        y: this.module._world_y(this.handle),
        theta: this.module._world_theta(this.handle),
      },
      sensors: { distance: this.module._world_distance(this.handle) },
      collided: this.module._world_collided(this.handle) === 1,
    };
  }

  destroy(): void {
    this.module._world_destroy(this.handle);
  }
}
