
phase 1: implement for CPU. but keep it GPU-friendly to possible port in the future. 

gas simulation.
minimal html js
No allocations in the step loop. 


default grids 64*64 cells, selectable 256*256
values are float. use typed arrays.
do not limit pressure.

Proper temperature mixing.
Preserve mass; follow PV = nRT.
for GPU allow small drift.

simulation settings to toggle enable momentum in solver

## view

3 canvas: each can select view mode: pressure | speed | direction 0–360° → hue | friction field | temperature  | temperature source heater/cooling field
by default 1st canvas pressure, 2nd temperature, 3rd speed
deferred low priority: implement particles that flow with gas to visualize flow.


### auto color range
smooth change to avoid blink. grow range faster, shrink slow.
for cpu solver: set min max while calculation.
for gpu - possible to get only few samples on cpu side to not calculate min max for all cells and avoid slow gpu code.


## draw on canvas and gui elements under it:

### pressure view:

1cell brush size
if shift pressed: clear
else: add
L mouse - add gas source (constant high pressure injection).
R mouse - add gas sink (constant zero pressure)

slider global gas depletion (each cell), default 0.1 (10%) per second

### temperature view:

this change current gas state
L increase, r decrease. 10cells brush size. 

### temperature source (heating / cooling) and friction view:

- map of heat/cooling rate. K/s source. 
- map of movement friction. friction change how fast gas movement. negative friction mean acceleration field

L increase, r decrease. 10cells brush size.

zero cells are off influence.

checkbox to enable map, buttons to generate 2d noise or set flat. slider 'rate' work as global multiplier for the map.

## scenes

- default (noise maps)
- flat
- maze with high friction walls. reasonable gas depletion and constant cooling rate. ensure gas flow by low friction path and keep better temperature and pressure then direct pass through high-friction zones.  

## avoid typical bugs:

- gas pressure blink every tick, looks like not growth. even without any sink.
- direction bias



## Good practices (feel free to use these or better)

- **Typed arrays for all grid data.** `Float32Array` and `Uint8Array` keep memory compact and avoid object overhead in the hot loop.
- **No allocations in the step loop.** The code reuses `dn` and `du` and only calls `fill(0)` each tick.
- **Snapshot-based flux.** Computing all pair fluxes from one state and applying them afterward removes sweep-order bias, which addresses the direction bias bug.
- **Conservative transfer.** Energy moves with mass (`e = f·T_s`), so mass and energy are conserved exactly.
- **Stability caps.** Limiting outflow to a fraction of the source cell (`0.05·n` per pair) prevents negative mass and oscillation.
- **Fixed timestep with an accumulator.** Simulation runs at 1/60 s regardless of frame rate, with a cap on steps per frame and on accumulated time after a tab is hidden. This keeps results repeatable.
- **Exponential decay.** Using `Math.exp(-rate·dt)` instead of `1 - rate·dt` keeps depletion stable for any `dt`.
- **Seeded noise.** The `mulberry32` generator gives reproducible noise for a given seed, which helps when debugging.
- **Auto color range with smoothing.** Pressure peaks update instantly and decay slowly, and temperature ranges are computed only over occupied cells. This avoids flicker.
- **Pointer capture and event handling.** `setPointerCapture`, `contextmenu` suppression, and drag-to-paint are implemented correctly.
- **Precomputed color lookup tables.** `buildLUT` converts a 256-step palette into a fast lookup.
- **Clear separation of simulation and rendering.** `step()` only changes data and `render()` only draws it.
