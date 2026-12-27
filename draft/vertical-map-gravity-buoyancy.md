
checkbox to enable gravity and buoyancy. 

### free water surface

- simple water level
- more advanced to possible water form hill above in case of fast uplift current flow to the surface. no need fast wave. prefer good performance approach


 shared level: if chambers not connected under water but connected above water - this is not shared and should change level according to source add it until water level be above divider and overflow to chamber with sink. i imagine shared level share it across only underwater connection to simplify implementation in mode with shared level.

in test scene make separator from bottom to half height so soon after start water will overflow from chamber with source to chamber with sink. Source and sink in separate chambers

i think we need write it to be able solve all tasks so solver use proper dynamic water level.

### points of interest, modes, scenes

- communicated vessels, U-tank
- free-water surface, overflow
- fast upwelling current cause water hill of water surface

i want fast solver separate or modular, as it works good now. modes that has big performance impact should be separate

## questions

- can it be solved fast in case of maze map with possible water be on the different wall surfaces. 
- can communicating vessels work to equalize surface according pressure. is this fast enough.


->
archive/0.6.0-vertical-map-gravity-buoyancy-plan.md 

