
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


## outdoor temperature, sky blocking

to implement this natural way:
new tool: roof - place roof in above layer. roof is mask to apply outdoor conditions. 
by default draw to outdoor cells heatmap:
daytime: +20K /day (daytime is half a day = +10).
night: -20K /day.
this mean average -5...+5 during day
in settings slider day length 10 sec default.


roof create mask to simulate sun heating during day and space cooling during night. so heating map is basically soil that heated/cooled by environment and after this heat gas.

sliders : sun power and space cooling rate

**How outdoor cells are heated**

Sun and night sky → heating/cooling map (K/s) → ground temperature (K) → air

- **Sun and space:** the sun rises, peaks at noon and sets. The ground loses heat to space all the time, and faster when it is warm.
- **The ground remembers:** it is warmest around 16:00 and the air around 18:00 (but we do not use 24h, but seconds to simplify testing, typically 10s = day).
- **Roof:** blocks both sun and sky. so heating map not changed.
- **Outdoor slider:** set the ground of all outdoor cells at once to some heating/cooling value. 0 is do nothing.

day/night checkbox. It is on in a new House scene.

roof tool : left drag to cover a rectangle and right drag to remove it



## questions

for the blower, a per-cell direction map looks like wasted CPU, since only a few objects change direction. But I am not sure what a GPU-friendly architecture would be. Power management for heaters and blowers may make the GPU a poor fit, so this may stay on the CPU side. It is not a big issue, but this prototype should help answer these questions and lead to a good architecture.

separate 'rate' map with speed of exchange heat between heater map and gas. and constant temperature plate map


another open question, wall block air - what is faster to calculate and more stable: completely block/reflect gas or make just very big friction?

