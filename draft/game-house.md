
based on main simulation make minimal game of building house in root /build.html

tools palette, click to place/ remove, select last placed object to view settings:
- wall. block air 
- door. block air when closed. creatures open it to walk through. change friction map. GUI [x] opened
- temperature changer. change heater map. GUI: slider desired T, power. display actual power usage.
- blower. move gas in direction. GUI: slider desired speed, direction, power. display actual power usage.
- draw tool: similar as main simulation to draw cells parameters


outside the house - Outdoor air - basically we build house from nothing so it is same cells.

Open question: for the blower, a per-cell direction map looks like wasted CPU, since only a few objects change direction. But I am not sure what a GPU-friendly architecture would be. Power management for heaters and blowers may make the GPU a poor fit, so this may stay on the CPU side. It is not a big issue, but this prototype should help answer these questions and lead to a good architecture.

### creatures

triangles, move along wall, right hand rule, open/close doors

### simulation upgrade

maybe need improve simulation architecture to support heater and acceleration map that work not instantly but apply gradually over time.

think about slider to adjust settings of heat conduct/transfer between gas cells.


The outdoor temperature slider - maybe misunderstanding. we already have heater/cooling map and rate, so slider maybe should be just this rate. but question how to set zones where map should not apply - so do we need separate 'rate' map with speed of exchange heat between heater map and gas. how it works now in simulation?

another open question, wall block air - what is faster to calculate and more stable: completely block/reflect gas or make just very big friction?
