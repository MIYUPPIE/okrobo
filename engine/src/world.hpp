#pragma once

// OKROBO engine core: differential-drive robot in a rectangular arena.
// Implements contracts/robot-api/v0. Reference spec: runtime/python/okrobo/_sim.py.
// Units: meters, radians, seconds. theta=0 faces +x, CCW positive, normalized to (-pi, pi].

#include <cstdint>

namespace okrobo {

struct Pose {
    double x = 0.0;
    double y = 0.0;
    double theta = 0.0;
};

/// An axis-aligned coloured box the robot can see and bump into.
/// Colour is what makes computer-vision lessons possible: the camera renders
/// it, and student code looks for it.
struct Obstacle {
    double x = 0.0;       // centre
    double y = 0.0;
    double width = 0.2;   // full extent along x
    double height = 0.2;  // full extent along y
    unsigned char r = 200;
    unsigned char g = 60;
    unsigned char b = 60;
};

constexpr int kMaxObstacles = 16;

struct WorldConfig {
    double arena_width = 2.0;   // x extent, meters
    double arena_height = 2.0;  // y extent, meters
    double robot_radius = 0.1;
    double wheel_base = 0.12;
    Pose start{1.0, 1.0, 0.0};
    Obstacle obstacles[kMaxObstacles]{};
    int obstacle_count = 0;
};

/// What a camera ray hit: distance in metres and the colour seen.
struct RayHit {
    double distance = 0.0;
    unsigned char r = 0;
    unsigned char g = 0;
    unsigned char b = 0;
};

struct State {
    std::uint64_t tick = 0;
    Pose pose;
    double distance = 0.0;  // front edge to wall along heading
    bool collided = false;
};

class World {
public:
    explicit World(const WorldConfig& config = WorldConfig{});

    void drive(double left, double right);  // wheel linear speeds, m/s
    void stop();
    void reset();
    void step(double dt);

    /** Overwrite the robot's pose directly, bypassing drive/step. For a
        competition-layer caller (e.g. Sumo's mutual push-out, resolved in
        TypeScript) to write back a corrected position -- not part of the
        student-facing robot API, and not used by anything in engine/ itself.
        Leaves tick/collided untouched. */
    void set_pose(const Pose& pose);

    State state() const;

    /** Distance from the robot's front edge to the nearest wall or obstacle
        along heading+offset (radians). offset 0 is the distance sensor. */
    double ray(double offset) const;

    /** Distance and colour along heading+offset, for the camera. */
    RayHit ray_hit(double offset) const;

    void add_obstacle(const Obstacle& obstacle);
    int obstacle_count() const { return config_.obstacle_count; }

    /** A second body's footprint (e.g. an opponent robot in a Sumo
        competition) that this World's own sensors (ray/ray_hit/distance)
        should see, without it being a real static Obstacle -- it moves every
        tick, set fresh by the caller, and is deliberately NOT checked by
        step()'s own push-out loop above: that loop is wall/static-obstacle
        collision for THIS robot; contact between two independently-simulated
        dynamic bodies is resolved one layer up, by whoever owns both Worlds,
        so it isn't double-resolved here too. Cleared = no dynamic obstacle. */
    void set_dynamic_obstacle(const Obstacle& obstacle);
    void clear_dynamic_obstacle();

    /** Read-only access to the arena/robot geometry this World was built
        with (mirrors Python's public `World.config`), for callers that need
        it directly rather than duplicating it -- e.g. engine/api/robot.hpp's
        turn-radius calculation. */
    const WorldConfig& config() const { return config_; }

private:
    double sensor_distance() const;

    WorldConfig config_;
    Pose pose_;
    double left_ = 0.0;
    double right_ = 0.0;
    std::uint64_t tick_ = 0;
    bool collided_ = false;
    Obstacle dynamic_obstacle_{};
    bool has_dynamic_obstacle_ = false;
};

}  // namespace okrobo
