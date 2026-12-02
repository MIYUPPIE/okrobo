import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { RobotKind } from "./blocks/okroboBlocks";
import type { CompetitionDef } from "./compete/competitionDef";
import { SUMO_OPPONENT_COLOR } from "./compete/sumo";
import {
  type ArmState,
  DEFAULT_ARM,
  DEFAULT_ARM_OBJECT,
  type DroneState,
  type State,
} from "./contracts/robotApi";
import type { EngineArm } from "./engine/EngineArm";
import type { EngineDrone } from "./engine/EngineDrone";
import type { EngineWorld } from "./engine/EngineWorld";
import { planSteps } from "./lib/fixedStep";
import type { WorldDef } from "./lib/validateWorld";
import type { ProgramRunner } from "./program/ProgramRunner";

// 3D view stepping the WASM engine at a fixed timestep; renders the active
// robot (car in its arena, the 4-DOF arm, or the drone). World frame: x/y on
// the ground (z is altitude for the drone), theta CCW. Scene frame: y up, so
// world (x, y) -> scene (x, elevation, -y) and yaw -> rotation.y; the drone's
// elevation is its altitude (z) rather than a fixed ground height.

const DT = 0.01;
const MAX_STEPS_PER_FRAME = 100;
const CRUISE_SPEED = 0.2;
const STOP_DISTANCE = 0.2;
const LIDAR_RAYS = 9;
const LIDAR_FOV = Math.PI; // 180 degrees

export type HudInfo =
  | { kind: "car"; state: State }
  | { kind: "arm"; state: ArmState }
  | { kind: "drone"; state: DroneState };

/** Competition Arena C4: one entry per reach_zone objective, in the same
 * order they appear in `competition.objectives` (filtered to that type) --
 * read every animate-loop frame via `zoneStatesRef` to recolor each ground
 * ring without re-running the (expensive) scene-construction effect. */
export type ZoneMarkerState = "locked" | "active" | "achieved";

const ZONE_MARKER_COLOR: Record<ZoneMarkerState, number> = {
  locked: 0x555555,
  active: 0xffcc33,
  achieved: 0x4caf50,
};

export interface Viewport3DProps {
  robot: RobotKind;
  engine: EngineWorld;
  arm: EngineArm;
  drone: EngineDrone;
  world: WorldDef;
  /** steps the engine and completes program movements */
  runner: ProgramRunner;
  /** true while the built-in cruise behavior owns the wheels */
  autopilotRef: React.RefObject<boolean>;
  onState: (hud: HudInfo) => void;
  onAutoStop: () => void;
  /** Competition Arena C1: forwarded straight to ProgramRunner.tick()'s own
   * new optional onStep hook, one call per simulated step. undefined
   * outside Compete mode, so nothing else changes. See
   * docs/decisions/competition-arena-definition-scoring.md. */
  onEngineStep?: (state: State, dt: number) => void;
  /** Competition Arena C4: when set (Compete mode only), a ground ring
   * marker is rendered for every reach_zone objective in `competition`.
   * `zoneStatesRef` is read every animate-loop frame (mirrors
   * `autopilotRef`'s own plain-mutable-ref convention in this component) to
   * recolor each ring locked/active/achieved -- the same state
   * score.ts's own ObjectiveOutcome.locked/achieved already compute, not a
   * second parallel computation. */
  competition?: CompetitionDef;
  zoneStatesRef?: RefObject<ZoneMarkerState[]>;
  /** Robot Battle/Sumo: the opponent's own, independently-simulated
   * EngineWorld (see App.tsx's dedicated lifecycle effect). Set only when
   * `competition.opponent` is present. Rendered as a second car-shaped mesh,
   * updated every frame from its own `state().pose` -- the same pattern the
   * player's own carGroup already uses, just a second instance. */
  opponent?: EngineWorld;
}

export function Viewport3D({
  robot,
  engine,
  arm,
  drone,
  world,
  runner,
  autopilotRef,
  onState,
  onAutoStop,
  onEngineStep,
  competition,
  zoneStatesRef,
  opponent,
}: Viewport3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // `opponent` becomes available asynchronously, strictly after this
  // component has already mounted and its own scene-construction effect
  // below has already run once (App.tsx resolves the opponent's own
  // EngineWorld in a separate effect, decoupled from the player's always-
  // ready one) -- so it can't be a dependency of that heavy effect without
  // tearing down and rebuilding the entire scene the moment it shows up.
  // Read via a ref inside the animate loop instead, the same "parent-owned
  // mutable value, read fresh every frame" shape autopilotRef already uses.
  const opponentEngineRef = useRef<EngineWorld | undefined>(opponent);
  useEffect(() => {
    opponentEngineRef.current = opponent;
  }, [opponent]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const { arena_width: w, arena_height: h, robot_radius: radius } = world;
    const center = new THREE.Vector3(w / 2, 0, -h / 2);
    const controlsTarget = new THREE.Vector3();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x16181d);

    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100);
    if (robot === "arm") {
      // Frame the arm (reach ~0.5 m), not the whole arena: eye-level and close.
      const reach = DEFAULT_ARM.link1 + DEFAULT_ARM.link2 + DEFAULT_ARM.link3;
      camera.position.set(w / 2 + reach * 1.4, DEFAULT_ARM.baseHeight + reach * 1.1, -h / 2 + reach * 1.7);
      controlsTarget.set(w / 2, DEFAULT_ARM.baseHeight + reach * 0.4, -h / 2);
    } else {
      camera.position.set(w / 2, Math.max(w, h) * 1.1, -h / 2 + Math.max(w, h) * 1.2);
      controlsTarget.copy(center);
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(controlsTarget);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;

    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(w, 3, h);
    scene.add(sun);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ color: 0x1a2230 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.copy(center);
    scene.add(floor);

    const grid = new THREE.GridHelper(Math.max(w, h), Math.max(w, h) * 2, 0x263043, 0x263043);
    grid.position.set(center.x, 0.001, center.z);
    scene.add(grid);

    // ---- arena walls and obstacles: shared by the car and the drone, which
    // flies inside the same arena footprint ----
    if (robot === "car" || robot === "drone") {
      const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x3a3f4c });
      const t = 0.04;
      const wallHeight = 0.12;
      const walls: Array<[number, number, number, number, number]> = [
        [w + 2 * t, t, w / 2, wallHeight / 2, t / 2],
        [w + 2 * t, t, w / 2, wallHeight / 2, -h - t / 2],
        [t, h, -t / 2, wallHeight / 2, -h / 2],
        [t, h, w + t / 2, wallHeight / 2, -h / 2],
      ];
      for (const [sx, sz, px, py, pz] of walls) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(sx, wallHeight, sz), wallMaterial);
        wall.position.set(px, py, pz);
        scene.add(wall);
      }

      // Coloured boxes: what the car's camera sees and vision lessons look
      // for. The drone flies above them (its own sensor ignores them; see
      // DroneWorld.ray), but they're still worth seeing from up there.
      for (const obstacle of world.obstacles) {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(obstacle.width, 0.2, obstacle.height),
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(
              obstacle.color[0] / 255,
              obstacle.color[1] / 255,
              obstacle.color[2] / 255,
            ),
          }),
        );
        box.position.set(obstacle.x, 0.1, -obstacle.y);
        scene.add(box);
      }
    }

    // Competition Arena C4: a ground ring for every reach_zone objective --
    // before this, a zone had no visual representation anywhere, so a
    // student could only guess where to drive from the competition's own
    // description text. Ring radius matches the objective's own radius
    // exactly (the literal boundary the student's program is scored
    // against), same world->scene mapping the obstacle boxes above use.
    // Only ever built in Compete mode (both robot==="car" and a real
    // competition are required).
    const zoneMarkers: THREE.Mesh[] = [];
    if (robot === "car" && competition) {
      for (const objective of competition.objectives) {
        if (objective.type !== "reach_zone") continue;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(objective.radius * 0.85, objective.radius, 32),
          new THREE.MeshBasicMaterial({ color: ZONE_MARKER_COLOR.active, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(objective.x, 0.006, -objective.y);
        scene.add(ring);
        zoneMarkers.push(ring);
      }
    }

    // ---- car scene pieces ----
    let carGroup: THREE.Group | null = null;
    let lidarGeometries: THREE.BufferGeometry[] = [];
    if (robot === "car") {
      carGroup = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, 0.06, 32),
        new THREE.MeshStandardMaterial({ color: 0x4ea1ff }),
      );
      body.position.y = 0.03;
      carGroup.add(body);
      const nose = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.02, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x0d2b4d }),
      );
      nose.position.set(radius - 0.025, 0.07, 0);
      carGroup.add(nose);
      scene.add(carGroup);

      for (let i = 0; i < LIDAR_RAYS; i++) {
        const geometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(),
          new THREE.Vector3(),
        ]);
        const center_ray = i === Math.floor(LIDAR_RAYS / 2);
        const line = new THREE.Line(
          geometry,
          new THREE.LineBasicMaterial({
            color: 0x37c871,
            transparent: !center_ray,
            opacity: center_ray ? 1 : 0.3,
          }),
        );
        scene.add(line);
        lidarGeometries.push(geometry);
      }
    }

    // ---- Robot Battle/Sumo: the opponent's own car-shaped mesh, a second
    // instance of the exact same shape as the player's carGroup above, just
    // coloured SUMO_OPPONENT_COLOR, the same colour its dynamic obstacle
    // shows the player's camera. Built unconditionally for the car (not
    // gated on `opponent` being present yet -- see opponentEngineRef above
    // for why) and kept hidden until the per-frame update below finds a
    // live opponent engine to show and position it from. ----
    let opponentGroup: THREE.Group | null = null;
    if (robot === "car") {
      opponentGroup = new THREE.Group();
      opponentGroup.visible = false;
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, 0.06, 32),
        // As a hex int, so three.js treats it as sRGB exactly like every
        // other hex colour in this scene.
        new THREE.MeshStandardMaterial({ color: (SUMO_OPPONENT_COLOR[0] << 16) | (SUMO_OPPONENT_COLOR[1] << 8) | SUMO_OPPONENT_COLOR[2] }),
      );
      body.position.y = 0.03;
      opponentGroup.add(body);
      const nose = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.02, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x4a0d0d }),
      );
      nose.position.set(radius - 0.025, 0.07, 0);
      opponentGroup.add(nose);
      scene.add(opponentGroup);
    }

    // ---- arm scene pieces ----
    let yawGroup: THREE.Group | null = null;
    let shoulderGroup: THREE.Group | null = null;
    let elbowGroup: THREE.Group | null = null;
    let wristGroup: THREE.Group | null = null;
    let armObjectMesh: THREE.Mesh | null = null;
    let armObjectMaterial: THREE.MeshStandardMaterial | null = null;
    if (robot === "arm") {
      const { baseHeight, link1, link2, link3 } = DEFAULT_ARM;
      const root = new THREE.Group();
      root.position.set(w / 2, 0, -h / 2);
      scene.add(root);

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.09, baseHeight, 24),
        new THREE.MeshStandardMaterial({ color: 0x3a3f4c }),
      );
      pedestal.position.y = baseHeight / 2;
      root.add(pedestal);

      const linkMaterial = new THREE.MeshStandardMaterial({ color: 0x4ea1ff });
      const jointMaterial = new THREE.MeshStandardMaterial({ color: 0x0d2b4d });
      const makeLink = (length: number, thickness: number) => {
        const link = new THREE.Mesh(
          new THREE.BoxGeometry(length, thickness, thickness),
          linkMaterial,
        );
        link.position.x = length / 2;
        return link;
      };
      const makeJoint = (r: number) => new THREE.Mesh(new THREE.SphereGeometry(r, 16, 16), jointMaterial);

      yawGroup = new THREE.Group();
      yawGroup.position.y = baseHeight;
      root.add(yawGroup);

      shoulderGroup = new THREE.Group();
      shoulderGroup.add(makeJoint(0.045));
      shoulderGroup.add(makeLink(link1, 0.05));
      yawGroup.add(shoulderGroup);

      elbowGroup = new THREE.Group();
      elbowGroup.position.x = link1;
      elbowGroup.add(makeJoint(0.038));
      elbowGroup.add(makeLink(link2, 0.042));
      shoulderGroup.add(elbowGroup);

      wristGroup = new THREE.Group();
      wristGroup.position.x = link2;
      wristGroup.add(makeJoint(0.032));
      wristGroup.add(makeLink(link3, 0.034));
      elbowGroup.add(wristGroup);

      const tip = new THREE.Mesh(
        new THREE.SphereGeometry(0.025, 16, 16),
        new THREE.MeshStandardMaterial({ color: 0x37c871 }),
      );
      tip.position.x = link3;
      wristGroup.add(tip);

      // The graspable object (Arm.grip()/release(), contract v3). A child of
      // `root`, not the yaw/shoulder/elbow chain: state.object is already an
      // absolute position in the same arm-base-relative frame state.tip is,
      // not a joint-local offset, so it moves independently of the arm's own
      // rotations -- matching the drone's flat position.set() pattern below,
      // just relative to `root` instead of `scene`.
      const objectSize = DEFAULT_ARM_OBJECT.halfExtent * 2;
      armObjectMaterial = new THREE.MeshStandardMaterial({ color: 0xffa733 });
      armObjectMesh = new THREE.Mesh(
        new THREE.BoxGeometry(objectSize, objectSize, objectSize),
        armObjectMaterial,
      );
      armObjectMesh.position.set(
        DEFAULT_ARM_OBJECT.start.x,
        DEFAULT_ARM_OBJECT.start.z,
        -DEFAULT_ARM_OBJECT.start.y,
      );
      root.add(armObjectMesh);
    }

    // ---- drone scene pieces: a simple X-frame quadrotor ----
    let droneGroup: THREE.Group | null = null;
    let altitudeLine: THREE.BufferGeometry | null = null;
    if (robot === "drone") {
      droneGroup = new THREE.Group();
      const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x4ea1ff });
      const armMaterial = new THREE.MeshStandardMaterial({ color: 0x3a3f4c });
      const rotorMaterial = new THREE.MeshStandardMaterial({ color: 0x0d2b4d });

      const body = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.08), bodyMaterial);
      droneGroup.add(body);

      const rotorOffset = 0.11;
      for (const angle of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
        const armBox = new THREE.Mesh(new THREE.BoxGeometry(rotorOffset, 0.008, 0.008), armMaterial);
        armBox.position.set((rotorOffset / 2) * Math.cos(angle), 0, (rotorOffset / 2) * Math.sin(angle));
        armBox.rotation.y = -angle;
        droneGroup.add(armBox);

        const rotor = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.035, 0.006, 16),
          rotorMaterial,
        );
        rotor.position.set(rotorOffset * Math.cos(angle), 0.01, rotorOffset * Math.sin(angle));
        droneGroup.add(rotor);
      }

      // Heading marker: a small nose cone along local +x (theta=0).
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.015, 0.03, 8),
        new THREE.MeshStandardMaterial({ color: 0x37c871 }),
      );
      nose.rotation.z = -Math.PI / 2;
      nose.position.set(0.05, 0.02, 0);
      droneGroup.add(nose);

      scene.add(droneGroup);

      // A plumb line straight down to the ground, so altitude reads clearly
      // in a perspective view where height alone can be ambiguous.
      const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(
        geometry,
        new THREE.LineBasicMaterial({ color: 0x4ea1ff, transparent: true, opacity: 0.4 }),
      );
      scene.add(line);
      altitudeLine = geometry;
    }

    const resize = () => {
      const { clientWidth, clientHeight } = container;
      renderer.setSize(clientWidth, clientHeight);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let accumulator = 0;
    let lastTime = performance.now();
    let frame = 0;
    let raf = 0;

    const animate = (now: number) => {
      raf = requestAnimationFrame(animate);
      const elapsed = Math.min((now - lastTime) / 1000, 1);
      lastTime = now;

      // Both worlds always step; wheels/joints only move when commanded.
      const plan = planSteps(accumulator, elapsed, DT, MAX_STEPS_PER_FRAME);
      accumulator = plan.accumulator;
      runner.tick(plan.steps, onEngineStep);

      if (robot === "car" && carGroup) {
        // Phase 1 built-in behavior: cruise forward, halt at the wall.
        if (autopilotRef.current && engine.state().sensors.distance <= STOP_DISTANCE) {
          engine.apply({ type: "stop" });
          onAutoStop();
        }

        const state = engine.state();
        carGroup.position.set(state.pose.x, 0, -state.pose.y);
        carGroup.rotation.y = state.pose.theta;
        for (let i = 0; i < LIDAR_RAYS; i++) {
          const offset = LIDAR_FOV / 2 - (i * LIDAR_FOV) / (LIDAR_RAYS - 1);
          const direction = state.pose.theta + offset;
          const cos = Math.cos(direction);
          const sin = Math.sin(direction);
          const fromX = state.pose.x + radius * cos;
          const fromY = state.pose.y + radius * sin;
          const length = engine.ray(offset);
          lidarGeometries[i].setFromPoints([
            new THREE.Vector3(fromX, 0.05, -fromY),
            new THREE.Vector3(fromX + length * cos, 0.05, -(fromY + length * sin)),
          ]);
        }
        if (frame++ % 10 === 0) onState({ kind: "car", state });
      }

      // Robot Battle/Sumo: the opponent is stepped and scored entirely by
      // App.tsx's own onEngineStep (called via runner.tick above, since it's
      // wired through the same per-step callback the player's own scoring
      // uses) -- this block only ever reads its already-updated state() to
      // move the mesh, the same read-only relationship the player's own
      // carGroup update above has to `engine`. Visibility follows whether an
      // opponent engine currently exists at all (see opponentEngineRef).
      if (robot === "car" && opponentGroup) {
        const currentOpponent = opponentEngineRef.current;
        opponentGroup.visible = !!currentOpponent;
        if (currentOpponent) {
          const opponentState = currentOpponent.state();
          opponentGroup.position.set(opponentState.pose.x, 0, -opponentState.pose.y);
          opponentGroup.rotation.y = opponentState.pose.theta;
        }
      }

      if (robot === "arm" && yawGroup && shoulderGroup && elbowGroup && wristGroup) {
        const state = arm.state();
        const [base, shoulder, elbow, wrist] = state.joints.angles;
        yawGroup.rotation.y = base;
        shoulderGroup.rotation.z = shoulder;
        elbowGroup.rotation.z = elbow;
        wristGroup.rotation.z = wrist;
        if (armObjectMesh) {
          armObjectMesh.position.set(state.object.x, state.object.z, -state.object.y);
          if (armObjectMaterial) armObjectMaterial.color.setHex(state.holding ? 0x37c871 : 0xffa733);
        }
        if (frame++ % 10 === 0) onState({ kind: "arm", state });
      }

      if (robot === "drone" && droneGroup && altitudeLine) {
        const state = drone.state();
        droneGroup.position.set(state.pose.x, state.pose.z, -state.pose.y);
        droneGroup.rotation.y = state.pose.theta;
        altitudeLine.setFromPoints([
          new THREE.Vector3(state.pose.x, state.pose.z, -state.pose.y),
          new THREE.Vector3(state.pose.x, 0, -state.pose.y),
        ]);
        if (frame++ % 10 === 0) onState({ kind: "drone", state });
      }

      if (zoneMarkers.length > 0) {
        const states = zoneStatesRef?.current;
        zoneMarkers.forEach((ring, i) => {
          const state = states?.[i] ?? "active";
          (ring.material as THREE.MeshBasicMaterial).color.setHex(ZONE_MARKER_COLOR[state]);
        });
      }

      controls.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, [robot, engine, arm, drone, world, runner, autopilotRef, onState, onAutoStop, onEngineStep, competition, zoneStatesRef]);

  return <div ref={containerRef} className="viewport-3d" />;
}

export { CRUISE_SPEED };
