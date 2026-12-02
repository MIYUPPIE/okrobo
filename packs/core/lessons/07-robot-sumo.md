---
title: Robot Sumo
robot: car
pack: core
---

Every competition so far had you racing a clock. **Sumo Showdown** gives you
an opponent: a red robot that drives straight at you and tries to shove you
out of the ring. Push it to the edge first and you win 200 points. Touch the
edge yourself, whether you were pushed or you drove there, and you lose.

Click **Compete** and choose **Sumo Showdown**. You start on the left, facing
right. The red robot starts ahead of you and off to your left, so driving
straight won't hit it. Try that anyway:

```okrobo-python
from okrobo import Robot

robot = Robot()
while True:
    robot.forward(0.05)
```

The red robot cuts across, bumps you, and you keep driving until you leave
the ring. A sumo robot has to *look* for its opponent.

Your camera can find red. `find_color` tells you how far left (negative) or
right (positive) the red thing is, in degrees. Turn toward it, then push:

```okrobo-python
from okrobo import Robot
from okrobo.vision import find_color

robot = Robot()
while True:
    target = find_color(robot.camera(), "red")
    if target is None:
        robot.turn_left(30)
    elif target.bearing < -10:
        robot.turn_left(-target.bearing)
    elif target.bearing > 10:
        robot.turn_right(target.bearing)
    else:
        robot.forward(0.1)
```

Better: you find it, you turn, you make contact. But watch what happens once
you're touching. The two robots start to circle each other and the clock runs
out. Why?

When the red robot is right in front of you it fills most of the picture,
and the edges of the picture cut part of it off. The middle of what's left
is closer to the centre than the robot really is, so `bearing` says "a little
to the left" when it's actually "quite a lot to the left". You turn too
little, push at an angle, and slide around its side.

`target.coverage` tells you how much of the picture is red (0 to 1). When
it's more than half, turn twice as far:

```okrobo-python
from okrobo import Robot
from okrobo.vision import find_color

robot = Robot()
while True:
    target = find_color(robot.camera(), "red")
    if target is None:
        robot.turn_left(30)
    else:
        turn = target.bearing
        if target.coverage > 0.5:
            turn = turn * 2
        if turn < -3:
            robot.turn_left(-turn)
        elif turn > 3:
            robot.turn_right(turn)
        else:
            robot.forward(0.05)
```

Now you stay square to it, and your motors are stronger than the red
robot's: it slides back across the ring and over the edge.

**Try it yourself:** your `robot.distance()` sensor sees the red robot too.
Can you use it to charge harder (bigger `forward` steps) when the opponent is
far away, and switch to small careful pushes once you're touching?
