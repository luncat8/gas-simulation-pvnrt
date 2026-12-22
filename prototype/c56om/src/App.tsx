import { useEffect, useRef, useState } from "react";
import { Button, Check, fmt, Group, Num, Slider, useEngine } from "./controls";
import { Insights } from "./panels";
import { Engine, SPEEDS } from "./sim/engine";
import { SINK, SOURCE } from "./sim/gas";
import { SceneId, SCENES } from "./sim/scenes";
import { legend, Mode, MODES } from "./sim/view";
import { cn } from "./utils/cn";

export default function App() {
  const [engine] = useState(() => new Engine());
  useEngine(engine, "change");
  useEffect(() => engine.start(), [engine]);
  const { scene, paused, speed, tracers } = engine, N = engine.gas.N;

  return (
    <main className="mx-auto flex min-h-dvh flex-col gap-4 px-4 py-3 sm:px-6">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h1 className="text-[15px] font-semibold">Gas simulation</h1>
        <Group label="Scene">
          {(Object.keys(SCENES) as SceneId[]).map((id) => (
            <Button key={id} active={scene === id} onClick={() => engine.load(id, N)}>
              {SCENES[id].label}
            </Button>
          ))}
        </Group>
        <Group label="Grid">
          {[64, 128, 256].map((n) => (
            <Button key={n} active={N === n} onClick={() => engine.load(scene, n)}>
              {n} × {n}
            </Button>
          ))}
        </Group>
        <Group label="Playback">
          <Button onClick={() => engine.setPaused(!paused)}>{paused ? "Play" : "Pause"}</Button>
          <Button disabled={!paused} onClick={() => engine.tick()}>Step</Button>
          <Button onClick={() => engine.load(scene, N)}>Restart</Button>
        </Group>
        <Group label="Speed">
          {SPEEDS.map((v) => (
            <Button key={v} active={speed === v} onClick={() => engine.setSpeed(v)}>
              ×{v}
            </Button>
          ))}
        </Group>
        <span title="Off: gas has no inertia. It seeps down the pressure gradient, slower and without waves">
          <Check
            label="Momentum"
            checked={engine.gas.par.momentum}
            onChange={(momentum) => engine.set({ momentum })}
          />
        </span>
        <Check label="Flow tracers" checked={tracers} onChange={(on) => engine.setTracers(on)} />
        {tracers && <span className="-ml-3 text-xs text-muted">bright: from a source</span>}
      </header>

      <div className="views mx-auto grid w-full gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        <View engine={engine} initial="pressure" />
        <View engine={engine} initial="temperature" />
        <View engine={engine} initial="speed" />
      </div>

      <Insights engine={engine} />

      <Status engine={engine} />
    </main>
  );
}

// ---- one canvas with its mode picker, legend and tools ----

/** What the left and right button do. Views without an entry are read-only. */
const TOOLS: Partial<Record<Mode, { hint: string; actions: [string, string] }>> = {
  pressure: {
    hint: "Left: gas source. Right: sink. Press again to remove.",
    actions: ["Source", "Sink"],
  },
  temperature: { hint: "Left: heat the gas. Right: cool it.", actions: ["Heat", "Cool"] },
  friction: {
    hint: "Left: more friction. Right: less, below zero accelerates.",
    actions: ["Add", "Remove"],
  },
  heat: { hint: "Left: more heating. Right: more cooling.", actions: ["Heat", "Cool"] },
};

function View({ engine, initial }: { engine: Engine; initial: Mode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState(initial);
  const [swap, setSwap] = useState(false);
  useEffect(() => engine.attach(canvas.current!, initial), [engine, initial]);
  useEffect(() => engine.configure(canvas.current!, mode, swap), [engine, mode, swap]);
  const tool = TOOLS[mode];

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={MODES[mode].label}>
      <div className="flex h-9 items-center justify-between gap-4">
        <select
          aria-label="Field shown"
          className="picker -ml-1 min-w-0 cursor-pointer truncate rounded px-1 text-[15px] font-medium"
          value={mode}
          onChange={(e) => setMode(e.target.value as Mode)}
        >
          {(Object.keys(MODES) as Mode[]).map((m) => (
            <option key={m} value={m}>
              {MODES[m].label}
            </option>
          ))}
        </select>
        <Legend engine={engine} mode={mode} />
      </div>
      <canvas ref={canvas} className="block aspect-square w-full cursor-crosshair touch-none select-none bg-black" />
      <div className="flex flex-col gap-2.5 pt-1 sm:min-h-28">
        <p className="text-muted">
          {tool ? tool.hint : mode === "speed" ? "How fast the gas moves." : "Hue shows where the gas is heading."}
        </p>
        {tool && (
          <div className="hidden pointer-coarse:block">
            <Group label="Touch draws">
              {tool.actions.map((name, i) => (
                <Button key={name} active={swap === (i === 1)} onClick={() => setSwap(i === 1)}>
                  {name}
                </Button>
              ))}
            </Group>
          </div>
        )}
        <Tools engine={engine} mode={mode} />
      </div>
    </section>
  );
}

function Tools({ engine, mode }: { engine: Engine; mode: Mode }) {
  useEngine(engine, "change");
  const par = engine.gas.par;
  if (mode === "pressure")
    return (
      <>
        <Slider
          label="Depletion"
          value={par.depletion}
          max={1}
          step={0.01}
          text={`${+(par.depletion * 100).toFixed(2)}% / s`}
          onChange={(depletion) => engine.set({ depletion })}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Num label="Source" unit="kPa" min={0} value={par.srcP} onChange={(srcP) => engine.set({ srcP })} />
          <Num label="at" unit="K" min={50} value={par.srcT} onChange={(srcT) => engine.set({ srcT })} />
          <Button onClick={() => engine.clearCells()}>Remove all</Button>
        </div>
      </>
    );
  if (mode !== "friction" && mode !== "heat") return null;
  const map = mode === "friction" ? "fric" : "heat";
  const rate = mode === "friction" ? par.fricRate : par.heatRate;
  return (
    <>
      <Slider
        label="Rate"
        value={rate}
        max={3}
        step={0.05}
        text={`× ${rate.toFixed(2)}`}
        onChange={(r) => engine.set(mode === "friction" ? { fricRate: r } : { heatRate: r })}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Check
          label="Enabled"
          checked={mode === "friction" ? par.fricOn : par.heatOn}
          onChange={(on) => engine.set(mode === "friction" ? { fricOn: on } : { heatOn: on })}
        />
        <Group label="Replace map">
          <Button onClick={() => engine.setMap(map, "noise")}>Noise</Button>
          <Button onClick={() => engine.setMap(map, "flat")}>Flat</Button>
        </Group>
      </div>
    </>
  );
}

function Legend({ engine, mode }: { engine: Engine; mode: Mode }) {
  useEngine(engine, "hud");
  const { lo, hi } = engine.ranges[mode], { min, max } = engine.extents[mode];
  const turn = mode === "direction", slack = (hi - lo) * 0.01;
  const under = min < lo - slack, over = max > hi + slack;
  return (
    <div className="grid min-w-0 flex-1 grid-cols-[2.5rem_minmax(3rem,9rem)_auto] items-center justify-end gap-x-2 text-xs tabular-nums text-muted">
      <span className="text-right">{turn ? "0°" : fmt(lo)}</span>
      <span
        className="flex h-3 items-center justify-between text-[10px] leading-none text-black"
        style={{ backgroundImage: legend(mode) }}
        aria-hidden
      >
        {turn && ["→", "↑", "←", "↓", "→"].map((a, i) => <span key={i}>{a}</span>)}
      </span>
      <span className="min-w-16 whitespace-nowrap">{turn ? "360°" : `${fmt(hi)} ${MODES[mode].unit}`}</span>
      {!turn && min <= max && (
        <span
          className="col-start-2 flex justify-between gap-1 whitespace-nowrap text-[11px] leading-4"
          title="Lowest and highest value actually on screen. Bright with an arrow: beyond the colour scale."
        >
          {/* The slowest gas is always near zero, so speed shows the peak only. */}
          {mode === "speed" ? <span /> : <span className={cn(under && "text-ink")}>{under && "‹"}{fmt(min)}</span>}
          <span className="opacity-60">actual</span>
          <span className={cn(over && "text-ink")}>{fmt(max)}{over && "›"}</span>
        </span>
      )}
    </div>
  );
}

function Status({ engine }: { engine: Engine }) {
  useEngine(engine, "hud");
  const g = engine.gas, c = engine.probe();
  const error = (g.mass - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);
  const kind = (c?.wall ? ", wall" : "") + (c?.type === SOURCE ? ", source" : c?.type === SINK ? ", sink" : "");
  return (
    <footer className="flex flex-col gap-1 text-xs tabular-nums text-muted">
      <p>
        {c
          ? `Cell ${c.x}, ${c.y}${kind}: ${fmt(c.P)} kPa = ${c.n.toFixed(4)} mol × 8.314 × ${fmt(c.T)} K / 1 L, ` +
            `${fmt(c.speed)} cells/s at ${c.angle.toFixed(0)}°, friction ${fmt(c.friction)}, heating ${fmt(c.heat)} K/s`
          : "Point at a view to read a cell."}
      </p>
      <p>
        {`${g.time.toFixed(1)} s simulated, ${g.mass.toFixed(1)} mol in the box ` +
          `(${g.massIn.toFixed(1)} added, ${g.massOut.toFixed(1)} removed, balance error ${error.toExponential(0)})`}
      </p>
    </footer>
  );
}
