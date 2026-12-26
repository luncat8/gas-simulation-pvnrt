Body force scales both gravity and buoyancy
Buoyancy scales only the temperature-dependent part;

in early versions liquid caused checkers pattern on temperature view. in previous commits it was only on start and fast smoothed during time but in commit 460fa032 it checkers increased and osculate switch on/of between opposite cells state. then we used
anti-alias damping is a numerical filter, not a physical liquid property.

### Why Liquid has sliders but Gas does not

Gas **does have gravity and buoyancy**, but its solver currently hard-codes the buoyancy constant (`BUOYANCY = 20` in `gas.js`). It does not read the liquid’s `gForce` or `buoyancy` parameters, so the sliders are hidden for Gas.

Liquid exposes both multipliers. Showing Gas sliders without wiring them into both gas solver paths (`velocity()` and `seep()`) would make them do nothing.

### Which setting is better?

I’d try **Buoyancy ×4** first if the goal is faster convection without increasing the uniform downward force.

The force is approximately:

```text
Body force × (1 − Buoyancy × temperature anomaly)
```

So:

- **Body force ×3** strengthens both gravity and buoyancy.
- **Buoyancy ×4** strengthens only the temperature-dependent convection.
- **2× / 2×** gives the same thermal driving as Buoyancy ×4, but also doubles uniform gravity/depth pressure.

In a 64×64 Vertical-scene test, the late-run average of maximum flow speed was approximately:

| Setting | Flow speed |
|---|---:|
| Default 1× / 1× | 3.11 cells/s |
| Body force ×3 | 6.93 cells/s |
| Buoyancy ×4 | 8.28 cells/s |
| Both ×2 | 8.27 cells/s |

Thus **Buoyancy ×4** is the most targeted choice for convection; **2× / 2×** is similar for flow but also strengthens gravity. Higher settings also increase numerical noise somewhat, so they are not a substitute for fixing the transport scheme.

### Why anti-alias damping?

It is **numerical stabilization, not physical liquid behavior**, and it is not display anti-aliasing—it changes the simulated temperature field.

The current first-order upwind transport and approximate pressure projection can generate grid-scale checkerboard modes. Symmetric neighbor diffusion damps those modes while approximately preserving total heat.

Some simple solvers commonly use artificial diffusion or filtering, but it is **not universally required**. A better advection scheme and a more converged pressure projection could reduce or eliminate the need for it. The current `0.125` filter is a pragmatic workaround and can also smooth legitimate thermal fronts, so I would not consider it ideal long-term physics.