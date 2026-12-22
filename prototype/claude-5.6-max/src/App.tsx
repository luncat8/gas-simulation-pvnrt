import { ReactNode, useEffect, useReducer, useRef, useState } from "react";
import { Engine } from "./sim/engine";
import { SINK, SOURCE } from "./sim/gas";
import { SceneId, SCENES } from "./sim/scenes";
import { legend, Mode, MODES } from "./sim/view";
import { cn } from "./utils/cn";

/** Re-render on an engine event. The solver itself never goes through React. */
function useEngine(engine: Engine, event: "hud" | "change") {
  const [, refresh] = useReducer((x: number) => x + 1, 0);
  useEffect(() => engine.on(event, refresh), [engine, event]);
}

export default function App() {
  const [engine] = useState(() => new Engine());
  useEngine(engine, "change");
  useEffect(() => engine.start(), [engine]);
  const { scene, paused, tracers } = engine, N = engine.gas.N;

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
          {[64, 256].map((n) => (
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
        <Check label="Flow tracers" checked={tracers} onChange={(on) => engine.setTracers(on)} />
      </header>

      <div className="views mx-auto grid w-full gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        <View engine={engine} initial="pressure" />
        <View engine={engine} initial="temperature" />
        <View engine={engine} initial="speed" />
      </div>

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
      <div className="flex h-8 items-center justify-between gap-4">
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
      <div className="flex min-h-32 flex-col gap-2.5 pt-1">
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
          text={`${Math.round(par.depletion * 100)}% / s`}
          onChange={(depletion) => engine.set({ depletion })}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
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
  const { lo, hi } = engine.ranges[mode], turn = mode === "direction";
  return (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-2 text-xs tabular-nums text-muted">
      <span className="w-10 text-right">{turn ? "0°" : fmt(lo)}</span>
      <span
        className="flex h-3 min-w-12 max-w-36 flex-1 items-center justify-between text-[10px] leading-none text-black"
        style={{ backgroundImage: legend(mode) }}
        aria-hidden
      >
        {turn && ["→", "↑", "←", "↓", "→"].map((a, i) => <span key={i}>{a}</span>)}
      </span>
      <span className="min-w-16 whitespace-nowrap">{turn ? "360°" : `${fmt(hi)} ${MODES[mode].unit}`}</span>
    </div>
  );
}

function Status({ engine }: { engine: Engine }) {
  useEngine(engine, "hud");
  const g = engine.gas, c = engine.probe();
  const error = (g.mass - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);
  const kind = c?.type === SOURCE ? ", source" : c?.type === SINK ? ", sink" : "";
  return (
    <footer className="flex flex-col gap-1 text-xs tabular-nums text-muted">
      <p>
        {c
          ? `Cell ${c.x}, ${c.y}${kind}: ${fmt(c.P)} kPa = ${c.n.toFixed(4)} mol × 8.314 × ${fmt(c.T)} K / 1 L, ` +
            `${fmt(c.speed)} cells/s at ${c.angle.toFixed(0)}°, friction ${fmt(c.friction)}, heating ${fmt(c.heat)} K/s`
          : "Point at a view to read a cell."}
      </p>
      <p>
        {`${g.time.toFixed(1)} s, ${g.mass.toFixed(1)} mol in the box ` +
          `(${g.massIn.toFixed(1)} added, ${g.massOut.toFixed(1)} removed, balance error ${error.toExponential(0)}), ` +
          `${engine.tickMs.toFixed(1)} ms per tick in ${g.sub} substeps, ${engine.fps.toFixed(0)} fps, ` +
          `${engine.paused ? "paused" : `${engine.rate.toFixed(2)}× real time`}`}
      </p>
    </footer>
  );
}

// ---- small controls ----

function fmt(v: number) {
  const a = Math.abs(v), s = a >= 1e6 ? v.toExponential(2) : v.toFixed(a >= 99.95 ? 0 : a >= 9.995 ? 1 : 2);
  return Number(s) === 0 ? "0" : s.replace("-", "−");
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {children}
    </div>
  );
}

function Button({ active, disabled, onClick, children }: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "h-7 cursor-pointer whitespace-nowrap rounded px-2.5 pointer-coarse:h-10 pointer-coarse:px-4",
        "disabled:cursor-default disabled:opacity-40",
        active ? "bg-ink text-page" : "bg-raised enabled:hover:bg-raised-hover",
      )}
    >
      {children}
    </button>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 pointer-coarse:h-10">
      <input type="checkbox" className="size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Slider({ label, value, max, step, text, onChange }: {
  label: string;
  value: number;
  max: number;
  step: number;
  text: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex h-7 items-center gap-3 pointer-coarse:h-10">
      <span>{label}</span>
      <input
        type="range"
        className="min-w-0 flex-1 cursor-pointer"
        min={0}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <span className="w-16 text-right tabular-nums">{text}</span>
    </label>
  );
}

/** Free numeric entry without an upper limit. Invalid text is ignored and reset on blur. */
function Num({ label, unit, min, value, onChange }: {
  label: string;
  unit: string;
  min: number;
  value: number;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="flex items-center gap-2">
      {label}
      <input
        type="number"
        inputMode="decimal"
        min={min}
        step="any"
        className="h-7 w-20 rounded bg-raised px-2 tabular-nums pointer-coarse:h-10"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const v = e.target.valueAsNumber;
          if (Number.isFinite(v) && v >= min) onChange(v);
        }}
        onBlur={() => setText(String(value))}
      />
      <span className="text-muted">{unit}</span>
    </label>
  );
}
