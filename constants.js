// owns: constants shared by the gas and liquid solvers
// edit for: shared physical, cell-type and solver constants

// Cell and face constants are identical in gas.js and water.js, so both solvers can load in one page.
const TICK = 1 / 60; // fixed step, s
const T0 = 300; // K
const T_MIN = 50; // K, cooling stops here
const SOURCE = 1;
const SINK = 2;
const SOLID = 3;
const AIR = 4;
const BRUSH = 5; // brush radius, cells
const WALL = 2000; // 1/s of friction, times the rate: a cell this rough is a solid wall
const MIN_FRICTION = -30; // 1/s
const MAX_SUB = 16; // beyond this the simulation slows down instead of going unstable
const DRAG = 0.5; // 1/s, background drag so sloshing dies out
const BOOST = 60; // cells/s, speed at which negative friction stops accelerating
// Jacobi diagonal regulariser: keeps even a closed body positive definite. Shared by the Jacobi and multigrid paths.
const PRESSURE_REG = 1e-4;
// A thinner water share is air to both free-surface solvers. Keeping one threshold prevents residual films
// from blocking gas in the combined solver after the water solver has already stopped counting them as wet.
const FILL_EPS = 1e-3;
