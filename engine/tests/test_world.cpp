// Gate tests for the engine core. Plain asserts, no framework, run by ctest.

#include "world.hpp"

#include <cassert>
#include <cmath>
#include <cstdio>

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kTol = 1e-9;

bool near(double a, double b, double tol = kTol) { return std::abs(a - b) < tol; }

void run(okrobo::World& world, double seconds, double dt = 0.01) {
    const int steps = static_cast<int>(std::round(seconds / dt));
    for (int i = 0; i < steps; ++i) world.step(dt);
}

void test_initial_state() {
    okrobo::World world;
    const auto s = world.state();
    assert(s.tick == 0);
    assert(near(s.pose.x, 1.0) && near(s.pose.y, 1.0) && near(s.pose.theta, 0.0));
    // Center of a 2x2 arena facing +x: 1.0 to the wall minus 0.1 radius.
    assert(near(s.distance, 0.9));
    assert(!s.collided);
}

void test_straight_drive() {
    okrobo::World world;
    world.drive(0.2, 0.2);
    run(world, 1.0);  // 0.2 m/s for 1 s
    const auto s = world.state();
    assert(s.tick == 100);
    assert(near(s.pose.x, 1.2));
    assert(near(s.pose.y, 1.0));
    assert(near(s.pose.theta, 0.0));
    assert(near(s.distance, 0.7));
}

void test_turn_in_place() {
    okrobo::World world;
    world.drive(-0.06, 0.06);  // w = 0.12/0.12 = 1 rad/s
    run(world, kPi / 2.0, kPi / 200.0);
    const auto s = world.state();
    assert(near(s.pose.x, 1.0));
    assert(near(s.pose.y, 1.0));
    assert(near(s.pose.theta, kPi / 2.0, 1e-6));
    // Facing +y now, same distance to the wall.
    assert(near(s.distance, 0.9, 1e-6));
}

void test_wall_stop() {
    okrobo::World world;
    world.drive(0.5, 0.5);
    run(world, 10.0);  // would travel 5 m in a 2 m arena
    const auto s = world.state();
    assert(near(s.pose.x, 1.9));  // arena_width - robot_radius
    assert(s.collided);
    assert(near(s.distance, 0.0));
}

void test_reset() {
    okrobo::World world;
    world.drive(0.5, 0.5);
    run(world, 10.0);
    world.reset();
    const auto s = world.state();
    assert(s.tick == 0);
    assert(near(s.pose.x, 1.0) && near(s.pose.y, 1.0));
    assert(!s.collided);
}

void test_obstacle_stop() {
    okrobo::WorldConfig config;
    config.start = {1.0, 1.0, 0.0};
    okrobo::World world(config);
    // Box centred at (1.6, 1.0), half-width 0.1 -> near edge at x=1.5.
    world.add_obstacle({1.6, 1.0, 0.2, 0.2, 200, 60, 60});
    world.drive(0.5, 0.5);
    run(world, 10.0);  // would travel 5 m if nothing were in the way
    const auto s = world.state();
    // Pushed out to exactly robot_radius (0.1) from the box's nearest edge.
    assert(near(s.pose.x, 1.4));
    assert(near(s.pose.y, 1.0));
    assert(s.collided);
}

void test_obstacle_missed_when_driving_past() {
    okrobo::WorldConfig config;
    config.start = {1.0, 1.0, 0.0};
    okrobo::World world(config);
    // Box well clear of a straight drive along y=1.0.
    world.add_obstacle({1.6, 1.6, 0.2, 0.2, 200, 60, 60});
    world.drive(0.2, 0.2);
    run(world, 1.0);
    const auto s = world.state();
    assert(near(s.pose.x, 1.2));
    assert(near(s.pose.y, 1.0));
    assert(!s.collided);
}

void test_obstacle_corner_approach() {
    // Approaching a box diagonally must resolve toward the nearest CORNER
    // (a true circle-vs-AABB push-out), not toward whichever edge a naive
    // axis-independent clamp would pick.
    okrobo::WorldConfig config;
    config.arena_width = 4.0;
    config.arena_height = 4.0;
    config.start = {1.0, 1.0, kPi / 4.0};  // facing the box's own SW corner
    okrobo::World world(config);
    world.add_obstacle({2.0, 2.0, 0.4, 0.4, 200, 60, 60});  // corner at (1.8, 1.8)
    world.drive(0.5, 0.5);
    run(world, 10.0);
    const auto s = world.state();
    assert(s.collided);
    const double dx = s.pose.x - 1.8;
    const double dy = s.pose.y - 1.8;
    // Exactly robot_radius (0.1) from the corner, along the diagonal.
    assert(near(std::sqrt(dx * dx + dy * dy), 0.1, 1e-6));
    assert(near(dx, dy, 1e-6));  // symmetric approach -> symmetric push-out
}

void test_set_pose_overwrites_immediately_without_disturbing_tick_or_collided() {
    okrobo::World world;
    world.drive(0.2, 0.2);
    run(world, 1.0);
    const auto before = world.state();
    assert(before.tick == 100);
    world.set_pose({1.7, 0.4, kPi / 2.0});
    const auto after = world.state();
    assert(near(after.pose.x, 1.7));
    assert(near(after.pose.y, 0.4));
    assert(near(after.pose.theta, kPi / 2.0));
    // set_pose is a pure overwrite: it doesn't touch tick/collided at all,
    // and a step() right after keeps advancing from the NEW pose, not the old.
    assert(after.tick == before.tick);
    assert(after.collided == before.collided);
    world.step(0.01);
    assert(world.state().tick == 101);
}

void test_dynamic_obstacle_is_seen_by_ray_and_distance_like_a_real_obstacle() {
    okrobo::World world;  // start (1,1,0), facing +x, in a 2x2 arena
    // With nothing in front, distance is 0.9 (wall minus radius).
    assert(near(world.state().distance, 0.9));

    // Put a "Sumo opponent" footprint directly ahead, closer than the wall.
    world.set_dynamic_obstacle({1.5, 1.0, 0.2, 0.2, 10, 20, 30});
    const auto s = world.state();
    assert(near(s.distance, 0.3));  // 1.5 - 0.2/2 - 1.0 (robot edge) - 0.1 (radius)
    const auto hit = world.ray_hit(0.0);
    assert(hit.r == 10 && hit.g == 20 && hit.b == 30);  // sees the dynamic obstacle's own colour

    // Clearing it falls back to the wall/static-obstacle distance again.
    world.clear_dynamic_obstacle();
    assert(near(world.state().distance, 0.9));
}

void test_dynamic_obstacle_is_not_resolved_by_steps_own_push_out() {
    // The dynamic obstacle is sensing-only: step()'s collision loop must
    // stay wall/static-obstacle-only, since mutual push-out between two
    // independently-simulated dynamic bodies is resolved one layer up (the
    // competition code owns both Worlds and calls set_pose on each).
    okrobo::World world;
    world.set_dynamic_obstacle({1.05, 1.0, 0.2, 0.2, 0, 0, 0});  // overlaps the robot's own circle
    world.drive(0.0, 0.0);
    run(world, 1.0);
    const auto s = world.state();
    assert(near(s.pose.x, 1.0));  // unmoved: step() never touched it for this
    assert(!s.collided);
}

void test_arc_returns_to_start() {
    // A full circle at constant wheel speeds ends where it began.
    okrobo::World world;
    world.drive(0.05, 0.15);  // v = 0.1, w = 0.1/0.12
    const double w = 0.1 / 0.12;
    const double period = 2.0 * kPi / w;
    run(world, period, period / 1000.0);
    const auto s = world.state();
    assert(near(s.pose.x, 1.0, 1e-6));
    assert(near(s.pose.y, 1.0, 1e-6));
    assert(near(s.pose.theta, 0.0, 1e-6));
}

}  // namespace

int main() {
    test_initial_state();
    test_straight_drive();
    test_turn_in_place();
    test_wall_stop();
    test_reset();
    test_obstacle_stop();
    test_obstacle_missed_when_driving_past();
    test_obstacle_corner_approach();
    test_set_pose_overwrites_immediately_without_disturbing_tick_or_collided();
    test_dynamic_obstacle_is_seen_by_ray_and_distance_like_a_real_obstacle();
    test_dynamic_obstacle_is_not_resolved_by_steps_own_push_out();
    test_arc_returns_to_start();
    std::puts("engine: all tests passed");
    return 0;
}
