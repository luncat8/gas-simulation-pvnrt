
based on main simulation make minimal game of building house in root /build.html

tools palette, click to place/ remove, select last placed object to view settings:
- wall. block air 
- door. block air when closed. creatures open it to walk through. change friction map. GUI [x] opened
- temperature changer. change heater map. GUI: slider desired T, power. display actual power usage.
- blower. move gas in direction. GUI: slider desired speed, direction, power. display actual power usage.
- draw tool: similar as main simulation to draw cells parameters


outside the house - Outdoor air - basically we build house from nothing so it is same cells.



### creatures

triangles, move along wall, right hand rule, open/close doors

### simulation upgrade

maybe need improve simulation architecture to support heater and acceleration map that work not instantly but apply gradually over time.

think about slider to adjust settings of heat conduct/transfer between gas cells.


## outdoor, sky blocking

The outdoor temperature slider - improve plan.
we already have heater/cooling map and rate, so slider should be just change this map for outdoor cells.
to implement this natural way:
new tool: roof - place roof in above layer. roof is mask to apply outdoor conditions. 
by default draw to outdoor cells heatmap:
daytime (half a day): +20K /day.
night: -20K /day.
this mean -10...+10 during day
in settings slider day length 10 sec default.


## questions

for the blower, a per-cell direction map looks like wasted CPU, since only a few objects change direction. But I am not sure what a GPU-friendly architecture would be. Power management for heaters and blowers may make the GPU a poor fit, so this may stay on the CPU side. It is not a big issue, but this prototype should help answer these questions and lead to a good architecture.

separate 'rate' map with speed of exchange heat between heater map and gas. and constant temperature plate map


another open question, wall block air - what is faster to calculate and more stable: completely block/reflect gas or make just very big friction?

