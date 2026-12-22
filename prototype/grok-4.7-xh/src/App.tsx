import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BRUSH_RADIUS,
  DT,
  FLAG_SNK,
  FLAG_SRC,
  MAX_ACC,
  MAX_FRAME_DT,
  MAX_STEPS,
  MOB_MAX,
  P_RESERVOIR,
  R_GAS,
  T_RESERVOIR,
  type GasSim,
  type PaintAction,
  type SceneId,
  type SimParams,
  type ViewMode,
} from "./sim/gas";
import { GasSim as Sim } from "./sim/gas";
import { drawOverlay, drawSparkline, legendLabel, renderField } from "./sim/render";
import { runSolverCheck, type CheckResult } from "./sim/selftest";

const SCENES: { id: SceneId; label: string; blurb: string }[] = [
  {
    id: "noise",
    label: "Noise",
    blurb: "Seeded friction and heater maps. Left slit injects at P = 1500. Right slit is a zero-pressure sink.",
  },
  {
    id: "flat",
    label: "Flat",
    blurb: "Uniform gas, flat maps. Depletion should fall as a smooth trace — not a blink every tick.",
  },
  {
    id: "maze",
    label: "Maze",
    blurb: "High-friction walls, an open channel, constant cooling, and a slow direct lane on the bottom. The open path keeps higher pressure and temperature.",
  },
];

const MODES: { id: ViewMode; label: string }[] = [
  { id: "pressure", label: "Pressure" },
  { id: "speed", label: "Speed" },
  { id: "direction", label: "Direction 0–360°" },
  { id: "friction", label: "Friction field" },
  { id: "temperature", label: "Temperature" },
  { id: "heat", label: "Temperature source" },
];

type Hud = {
  mass: number;
  maxP: number;
  minP: number;
  meanT: number;
  meanSpeed: number;
  probeMax: number;
  probeMin: number;
  simTime: number;
  steps: number;
  stepMs: number;
  clamps: number;
  legends: string[];
  cell: ReturnType<GasSim["cellAt"]> | null;
  cellX: number;
  cellY: number;
};

const EMPTY_HUD: Hud = {
  mass: 0,
  maxP: 0,
  minP: 0,
  meanT: 0,
  meanSpeed: 0,
  probeMax: 0,
  probeMin: 0,
  simTime: 0,
  steps: 0,
  stepMs: 0,
  clamps: 0,
  legends: ["—", "—", "—"],
  cell: null,
  cellX: 0,
  cellY: 0,
};

type Stroke = {
  active: boolean;
  index: number;
  mode: ViewMode;
  action: PaintAction;
  x: number;
  y: number;
  right: boolean;
};

type Brush = {
  over: boolean;
  index: number;
  x: number;
  y: number;
  right: boolean;
};

function fmt(n: number, d = 1): string {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(d);
}

function flagName(flag: number): string {
  if (flag === FLAG_SRC) return "source";
  if (flag === FLAG_SNK) return "sink";
  return "open";
}

export default function App() {
  const [gridSize, setGridSize] = useState<64 | 128 | 256>(64);
  const [scene, setScene] = useState<SceneId>("noise");
  const [epoch, setEpoch] = useState(0);
  const [modes, setModes] = useState<ViewMode[]>(["pressure", "temperature", "speed"]);
  const [paused, setPaused] = useState(false);
  const [depletion, setDepletion] = useState(0.1);
  const [frictionOn, setFrictionOn] = useState(true);
  const [frictionRate, setFrictionRate] = useState(1);
  const [heatOn, setHeatOn] = useState(true);
  const [heatRate, setHeatRate] = useState(1);
  const [tracers, setTracers] = useState(false);
  const [altTool, setAltTool] = useState(false);
  const [seed, setSeed] = useState(1);
  const [hud, setHud] = useState<Hud>(EMPTY_HUD);
  const [check, setCheck] = useState<CheckResult | null>(null);

  const simRef = useRef<Sim | null>(null);
  const modesRef = useRef(modes);
  const pausedRef = useRef(paused);
  const tracersRef = useRef(tracers);
  const altRef = useRef(altTool);
  const seedRef = useRef(1);
  const stepMsRef = useRef(0);
  const stepOnceRef = useRef(false);
  const paramsRef = useRef<SimParams>({
    depletion: 0.1,
    frictionEnabled: true,
    frictionRate: 1,
    heatEnabled: true,
    heatRate: 1,
    tracers: false,
  });
  const strokeRef = useRef<Stroke>({
    active: false,
    index: 0,
    mode: "pressure",
    action: "none",
    x: 0,
    y: 0,
    right: false,
  });
  const brushRef = useRef<Brush>({ over: false, index: 0, x: 0, y: 0, right: false });
  const lastPaintRef = useRef(0);
  const paintDirtyRef = useRef(false);
  const simCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null]);
  const overlayRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null]);
  const sparkMaxRef = useRef<HTMLCanvasElement>(null);
  const sparkMidRef = useRef<HTMLCanvasElement>(null);

  modesRef.current = modes;
  pausedRef.current = paused;
  tracersRef.current = tracers;
  altRef.current = altTool;
  paramsRef.current = {
    depletion,
    frictionEnabled: frictionOn,
    frictionRate,
    heatEnabled: heatOn,
    heatRate,
    tracers,
  };

  useLayoutEffect(() => {
    const canvases = simCanvasRefs.current;
    if (canvases.some((c) => !c)) return;
    const sim = new Sim(gridSize, gridSize);
    const preset = sim.loadScene(scene, seedRef.current);
    paramsRef.current = { ...paramsRef.current, ...preset, tracers: tracersRef.current };
    sim.params = { ...paramsRef.current };
    simRef.current = sim;
    setDepletion(preset.depletion);
    setFrictionOn(preset.frictionEnabled);
    setFrictionRate(preset.frictionRate);
    setHeatOn(preset.heatEnabled);
    setHeatRate(preset.heatRate);
    setSeed(seedRef.current);

    const images: ImageData[] = [];
    const contexts: CanvasRenderingContext2D[] = [];
    for (let i = 0; i < 3; i++) {
      const canvas = canvases[i]!;
      canvas.width = gridSize;
      canvas.height = gridSize;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      contexts.push(ctx);
      images.push(ctx.createImageData(gridSize, gridSize));
    }

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (now: number) => {
      const live = simRef.current;
      if (!live) return;
      let frameDt = (now - last) / 1000;
      last = now;
      if (frameDt > MAX_FRAME_DT) frameDt = MAX_FRAME_DT;
      if (frameDt < 0) frameDt = 0;

      live.params.depletion = paramsRef.current.depletion;
      live.params.frictionEnabled = paramsRef.current.frictionEnabled;
      live.params.frictionRate = paramsRef.current.frictionRate;
      live.params.heatEnabled = paramsRef.current.heatEnabled;
      live.params.heatRate = paramsRef.current.heatRate;
      live.params.tracers = tracersRef.current;

      const stroke = strokeRef.current;
      let painted = false;
      if (stroke.active && (stroke.action === "up" || stroke.action === "down")) {
        const dt = Math.min(0.05, (now - lastPaintRef.current) / 1000);
        if (dt > 0) {
          lastPaintRef.current = now;
          live.paintPointer(stroke.x, stroke.y, stroke.x, stroke.y, stroke.mode, stroke.action, dt);
          painted = true;
        }
      }

      if (live.listsDirty) live.rebuildLists();
      live.updateMobility();

      const t0 = performance.now();
      if (!pausedRef.current) {
        acc += frameDt;
        if (acc > MAX_ACC) acc = MAX_ACC;
        let n = 0;
        while (acc >= DT && n < MAX_STEPS) {
          live.step(DT);
          acc -= DT;
          n++;
        }
      } else {
        acc = 0;
        if (painted || paintDirtyRef.current) {
          live.reduceRanges();
          live.sampleProbes();
          paintDirtyRef.current = false;
        }
      }
      if (stepOnceRef.current) {
        live.step(DT);
        stepOnceRef.current = false;
      }
      stepMsRef.current = performance.now() - t0;

      live.smoothRanges(frameDt || DT);
      const viewModes = modesRef.current;
      for (let i = 0; i < 3; i++) {
        renderField(images[i], live, viewModes[i]);
        contexts[i].putImageData(images[i], 0, 0);
        const overlay = overlayRefs.current[i];
        if (!overlay) continue;
        const brush = brushRef.current;
        const show =
          brush.over && brush.index === i
            ? { x: brush.x, y: brush.y, active: true, right: brush.right || stroke.right }
            : null;
        drawOverlay(overlay, live, viewModes[i], show, tracersRef.current);
      }
      if (sparkMaxRef.current) {
        drawSparkline(sparkMaxRef.current, live.histMaxP, live.histCount, live.histCursor, "#dff25a");
      }
      if (sparkMidRef.current) {
        drawSparkline(sparkMidRef.current, live.histMidP, live.histCount, live.histCursor, "#79c7ff");
      }
      live.pushHistory();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      if (simRef.current === sim) simRef.current = null;
    };
  }, [gridSize, scene, epoch]);

  useEffect(() => {
    const tick = () => {
      const sim = simRef.current;
      if (!sim) return;
      const brush = brushRef.current;
      let cell: Hud["cell"] = null;
      let cx = 0;
      let cy = 0;
      if (brush.over) {
        cx = brush.x | 0;
        cy = brush.y | 0;
        if (cx >= 0 && cy >= 0 && cx < sim.width && cy < sim.height) cell = sim.cellAt(cx, cy);
      }
      setHud({
        mass: sim.totalMass,
        maxP: sim.maxP,
        minP: sim.minP,
        meanT: sim.meanT,
        meanSpeed: sim.meanSpeed,
        probeMax: sim.probePMax,
        probeMin: sim.probePMin,
        simTime: sim.simTime,
        steps: sim.steps,
        stepMs: stepMsRef.current,
        clamps: sim.clamps,
        legends: modesRef.current.map((mode) => legendLabel(sim, mode)),
        cell,
        cellX: cx,
        cellY: cy,
      });
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") return;
      e.preventDefault();
      setPaused((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => setCheck(runSolverCheck()), 400);
    return () => window.clearTimeout(id);
  }, []);

  function pickScene(id: SceneId) {
    seedRef.current = (seedRef.current + 17) >>> 0 || 1;
    setScene(id);
    setEpoch((e) => e + 1);
  }

  function pointerCell(e: React.PointerEvent<HTMLCanvasElement>, sim: Sim) {
    const rect = e.currentTarget.getBoundingClientRect();
    const u = (e.clientX - rect.left) / Math.max(1, rect.width);
    const v = (e.clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: Math.min(sim.width - 0.001, Math.max(0, u * sim.width)),
      y: Math.min(sim.height - 0.001, Math.max(0, v * sim.height)),
    };
  }

  function decideAction(sim: Sim, x: number, y: number, mode: ViewMode, right: boolean): PaintAction {
    if (mode === "pressure") {
      const flag = sim.flags[(y | 0) * sim.width + (x | 0)];
      if (!right) return flag === FLAG_SRC ? "clear" : "source";
      return flag === FLAG_SNK ? "clear" : "sink";
    }
    if (mode === "temperature" || mode === "friction" || mode === "heat") return right ? "down" : "up";
    return "none";
  }

  function onPointerDown(index: number, e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button === 1) return;
    const sim = simRef.current;
    if (!sim) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const right = e.button === 2 || e.shiftKey || altRef.current;
    const mode = modesRef.current[index];
    const { x, y } = pointerCell(e, sim);
    const action = decideAction(sim, x, y, mode, right);
    strokeRef.current = { active: true, index, mode, action, x, y, right };
    brushRef.current = { over: true, index, x, y, right };
    const dose = action === "up" || action === "down" ? 0.22 : 0;
    sim.paintPointer(x, y, x, y, mode, action, dose);
    lastPaintRef.current = performance.now();
    paintDirtyRef.current = true;
  }

  function onPointerMove(index: number, e: React.PointerEvent<HTMLCanvasElement>) {
    const sim = simRef.current;
    if (!sim) return;
    const { x, y } = pointerCell(e, sim);
    const right = (e.buttons & 2) === 2 || e.shiftKey || altRef.current;
    brushRef.current = { over: true, index, x, y, right };
    const stroke = strokeRef.current;
    if (!stroke.active || stroke.index !== index) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastPaintRef.current) / 1000);
    lastPaintRef.current = now;
    sim.paintPointer(stroke.x, stroke.y, x, y, stroke.mode, stroke.action, dt);
    stroke.x = x;
    stroke.y = y;
    paintDirtyRef.current = true;
  }

  function endStroke() {
    strokeRef.current.active = false;
  }

  function onPointerLeave(index: number) {
    if (brushRef.current.index === index) brushRef.current.over = false;
    if (!strokeRef.current.active) endStroke();
  }

  function reseedMap(which: "friction" | "heat") {
    const sim = simRef.current;
    if (!sim) return;
    seedRef.current = (seedRef.current + 1) >>> 0 || 1;
    setSeed(seedRef.current);
    if (which === "friction") sim.fillFrictionNoise(seedRef.current);
    else sim.fillHeatNoise(seedRef.current + 17);
  }

  function flattenMap(which: "friction" | "heat") {
    const sim = simRef.current;
    if (!sim) return;
    if (which === "friction") sim.fillFrictionFlat(0);
    else sim.fillHeatFlat(0);
  }

  const sceneMeta = SCENES.find((s) => s.id === scene) ?? SCENES[0];

  return (
    <div className="relative min-h-screen text-[#e7ecdf]">
      <div
        className="pointer-events-none fixed inset-0 opacity-80"
        style={{
          backgroundImage:
            "radial-gradient(900px 480px at 8% -10%, rgba(223,242,90,0.08), transparent 55%), radial-gradient(700px 420px at 110% 0%, rgba(121,199,255,0.07), transparent 46%), linear-gradient(rgba(232,236,214,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(232,236,214,0.035) 1px, transparent 1px)",
          backgroundSize: "auto, auto, 56px 56px, 56px 56px",
          maskImage: "radial-gradient(ellipse at 50% 20%, black, transparent 78%)",
        }}
      />
      <div className="relative mx-auto max-w-[1440px] px-4 py-4 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[rgba(232,236,214,0.12)] pb-4">
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 48 48" className="h-11 w-11 shrink-0" aria-hidden>
              <rect width="48" height="48" fill="#171c14" />
              <circle cx="24" cy="24" r="13" fill="none" stroke="#dff25a" strokeWidth="1.4" />
              <path d="M10 30c6-2 8-12 14-12s8 14 14 10" fill="none" stroke="#ff8a4a" strokeWidth="1.4" />
              <circle cx="24" cy="19" r="1.7" fill="#dff25a" />
            </svg>
            <div>
              <h1 className="font-display text-[2.05rem] leading-none tracking-tight text-[#f4f7ec]">Plenum</h1>
              <p className="mt-1 text-[10px] uppercase tracking-[0.22em] text-[#8d978a]">
                Ideal-gas lattice · P = nRT · R = 1
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex border border-[rgba(232,236,214,0.16)]">
              {SCENES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => pickScene(s.id)}
                  className={`px-3 py-2 text-[11px] uppercase tracking-[0.14em] ${
                    scene === s.id ? "bg-[#dff25a] text-[#14180f]" : "text-[#c9d0c2] hover:bg-white/5"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="flex border border-[rgba(232,236,214,0.16)]">
              {([64, 128, 256] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setGridSize(n)}
                  className={`px-2.5 py-2 font-num text-[12px] ${
                    gridSize === n ? "bg-[#e7ecdf] text-[#14180f]" : "text-[#c9d0c2] hover:bg-white/5"
                  }`}
                >
                  {n}²
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className={`border px-3 py-2 text-[11px] uppercase tracking-[0.14em] ${
                paused
                  ? "border-[#ffb15a] bg-[#ffb15a] text-[#1a120c]"
                  : "border-[rgba(232,236,214,0.16)] text-[#e7ecdf] hover:border-[#dff25a]"
              }`}
            >
              {paused ? "Held" : "Running"}
            </button>
            <button
              type="button"
              onClick={() => {
                stepOnceRef.current = true;
              }}
              className="border border-[rgba(232,236,214,0.16)] px-3 py-2 text-[11px] uppercase tracking-[0.14em] text-[#e7ecdf] hover:border-[#dff25a]"
            >
              Step
            </button>
          </div>
        </header>

        <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-[#a7b0a3]">{sceneMeta.blurb}</p>

        <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="grid gap-3 md:grid-cols-3">
            {modes.map((mode, index) => (
              <section key={index} className="min-w-0 border border-[rgba(232,236,214,0.1)] bg-[#141814]/90 p-2.5">
                <div className="mb-2 flex items-center gap-2">
                  <span className="font-num text-[10px] text-[#dff25a]">0{index + 1}</span>
                  <select
                    className="mode"
                    aria-label={`View ${index + 1} mode`}
                    value={mode}
                    onChange={(e) => {
                      const next = [...modes];
                      next[index] = e.target.value as ViewMode;
                      setModes(next);
                    }}
                  >
                    {MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="stage">
                  <canvas
                    ref={(el) => {
                      simCanvasRefs.current[index] = el;
                    }}
                    className="pixelated"
                    aria-hidden
                  />
                  <canvas
                    ref={(el) => {
                      overlayRefs.current[index] = el;
                    }}
                    className="overlay"
                    aria-label={`${MODES.find((m) => m.id === mode)?.label ?? mode} lattice. Paint with the pointer.`}
                    onPointerDown={(e) => onPointerDown(index, e)}
                    onPointerMove={(e) => onPointerMove(index, e)}
                    onPointerUp={endStroke}
                    onPointerCancel={endStroke}
                    onLostPointerCapture={endStroke}
                    onPointerLeave={() => onPointerLeave(index)}
                    onContextMenu={(e) => e.preventDefault()}
                  />
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className={`legend min-w-0 flex-1 legend-${mode}`} />
                  <span className="font-num shrink-0 text-[10px] text-[#c9d0c2]">{hud.legends[index]}</span>
                </div>
                <div className="mt-3 min-h-[148px]">
                  <ViewTools
                    mode={mode}
                    depletion={depletion}
                    setDepletion={setDepletion}
                    frictionOn={frictionOn}
                    setFrictionOn={setFrictionOn}
                    frictionRate={frictionRate}
                    setFrictionRate={setFrictionRate}
                    heatOn={heatOn}
                    setHeatOn={setHeatOn}
                    heatRate={heatRate}
                    setHeatRate={setHeatRate}
                    onNoise={() => reseedMap(mode === "heat" ? "heat" : "friction")}
                    onFlat={() => flattenMap(mode === "heat" ? "heat" : "friction")}
                  />
                </div>
              </section>
            ))}
          </div>

          <aside className="space-y-3 border border-[rgba(232,236,214,0.1)] bg-[#121612]/95 p-3 xl:sticky xl:top-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[10px] uppercase tracking-[0.18em] text-[#8d978a]">Bench</h2>
              <span className="font-num text-[11px] text-[#dff25a]">
                t {fmt(hud.simTime, 2)}s · {hud.steps}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Stat k="mass" v={fmt(hud.mass, 2)} />
              <Stat k="max P" v={fmt(hud.maxP, 1)} />
              <Stat k="min P" v={fmt(hud.minP, 1)} />
              <Stat k="mean T" v={fmt(hud.meanT, 1)} />
              <Stat k="rms speed" v={fmt(hud.meanSpeed, 2)} />
              <Stat k="step" v={`${fmt(hud.stepMs, 1)} ms`} />
              <Stat k="probe max" v={fmt(hud.probeMax, 0)} />
              <Stat k="clamps" v={String(hud.clamps)} hot={hud.clamps > 0} />
            </dl>
            <p className="text-[11px] leading-snug text-[#667064]">
              Full-grid min/max drives color. Probe max is {48} taps — the GPU-style reduction, shown so a port can skip a full readback. Small drift is acceptable there; the CPU step is conservative.
            </p>

            <div>
              <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.14em] text-[#8d978a]">
                <span>Max pressure</span>
                <span className="font-num normal-case tracking-normal text-[#dff25a]">{fmt(hud.maxP, 0)}</span>
              </div>
              <canvas ref={sparkMaxRef} width={560} height={88} className="h-14 w-full bg-[#0c0e0b]" />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.14em] text-[#8d978a]">
                <span>Center cell P</span>
                <span className="font-num normal-case tracking-normal text-[#79c7ff]">should not tick</span>
              </div>
              <canvas ref={sparkMidRef} width={560} height={88} className="h-14 w-full bg-[#0c0e0b]" />
            </div>

            <Slider
              label="Gas depletion"
              value={depletion}
              min={0}
              max={1}
              step={0.01}
              display={`${Math.round(depletion * 100)}% / s`}
              onChange={setDepletion}
              hint="Exponential, every cell. Default 0.1."
            />

            <label className="flex items-center gap-2 text-[12px] text-[#c9d0c2]">
              <input type="checkbox" checked={tracers} onChange={(e) => setTracers(e.target.checked)} className="accent-[#dff25a]" />
              Flow tracers
            </label>
            <label className="flex items-center gap-2 text-[12px] text-[#c9d0c2]">
              <input type="checkbox" checked={altTool} onChange={(e) => setAltTool(e.target.checked)} className="accent-[#ff4d78]" />
              Alt tool (right-click / shift)
            </label>

            <div className="border border-[rgba(232,236,214,0.1)] bg-[#0e110e] p-2.5">
              <div className="mb-2 flex items-baseline justify-between">
                <h3 className="text-[10px] uppercase tracking-[0.16em] text-[#8d978a]">Hovered cell</h3>
                <span className="font-num text-[11px] text-[#e7ecdf]">
                  {hud.cell ? `${hud.cellX}, ${hud.cellY}` : "—"}
                </span>
              </div>
              {hud.cell ? (
                <div className="space-y-1 font-num text-[12px] leading-relaxed text-[#d5dccf]">
                  <div>
                    P {fmt(hud.cell.P, 2)} = {fmt(hud.cell.n, 3)} × {fmt(hud.cell.T, 1)} × {R_GAS}
                  </div>
                  <div className="text-[#8d978a]">
                    |P − nRT| {fmt(Math.abs(hud.cell.P - hud.cell.n * R_GAS * hud.cell.T), 4)}
                  </div>
                  <div>
                    |v| {fmt(hud.cell.speed, 2)} · θ {fmt(hud.cell.ang, 0)}°
                  </div>
                  <div>
                    F {fmt(hud.cell.friction, 2)} · μ {fmt(hud.cell.mob, 2)} · H {fmt(hud.cell.heat, 1)}
                  </div>
                  <div className={hud.cell.flag === FLAG_SRC ? "text-[#dff25a]" : hud.cell.flag === FLAG_SNK ? "text-[#ff4d78]" : "text-[#8d978a]"}>
                    {flagName(hud.cell.flag)}
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-[#667064]">Move over a lattice to read n, T, and P.</p>
              )}
            </div>

            <div className="space-y-2 border-t border-[rgba(232,236,214,0.1)] pt-3">
              <h3 className="text-[10px] uppercase tracking-[0.16em] text-[#8d978a]">Maps · seed {seed}</h3>
              <MapControls
                title="Friction"
                enabled={frictionOn}
                setEnabled={setFrictionOn}
                rate={frictionRate}
                setRate={setFrictionRate}
                rateMax={3}
                rateStep={0.01}
                onNoise={() => reseedMap("friction")}
                onFlat={() => flattenMap("friction")}
              />
              <MapControls
                title="Heater"
                enabled={heatOn}
                setEnabled={setHeatOn}
                rate={heatRate}
                setRate={setHeatRate}
                rateMax={80}
                rateStep={0.5}
                onNoise={() => reseedMap("heat")}
                onFlat={() => flattenMap("heat")}
              />
            </div>
          </aside>
        </div>

        <footer className="mt-4 flex flex-wrap items-start justify-between gap-3 border-t border-[rgba(232,236,214,0.1)] pt-3 text-[11px] leading-relaxed text-[#667064]">
          <p className="max-w-3xl">
            Snapshot edge fluxes, energy carried as e = f·T<sub>upstream</sub>, outflow capped at 0.05 n per pair, depletion as exp(−rate·dt), fixed 1/60 s.
            Sources hold P = {P_RESERVOIR} at T = {T_RESERVOIR} unless you paint them. Pressure is not clamped. Space holds the clock.
            Mobility saturates at {MOB_MAX.toFixed(2)}× so the explicit step cannot oscillate.
          </p>
          <div className="max-w-sm">
            {check ? (
              <p className={check.ok ? "check-ok" : "check-bad"}>{check.lines[0]}</p>
            ) : (
              <p>Checking conservation and monotonic growth…</p>
            )}
            {check && !check.ok && (
              <pre className="mt-1 whitespace-pre-wrap font-num text-[10px] text-[#ffb15a]">{check.lines.slice(1).join("\n")}</pre>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

function Stat({ k, v, hot = false }: { k: string; v: string; hot?: boolean }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-[0.14em] text-[#667064]">{k}</dt>
      <dd className={`font-num text-[13px] ${hot ? "text-[#ff6a3a]" : "text-[#e7ecdf]"}`}>{v}</dd>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <label className="block">
      <div className="mb-0.5 flex items-baseline justify-between gap-2">
        <span className="text-[10px] uppercase tracking-[0.16em] text-[#8d978a]">{label}</span>
        <span className="font-num text-[12px] text-[#e7ecdf]">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint ? <p className="mt-1 text-[11px] leading-snug text-[#667064]">{hint}</p> : null}
    </label>
  );
}

function MapControls({
  title,
  enabled,
  setEnabled,
  rate,
  setRate,
  rateMax,
  rateStep,
  onNoise,
  onFlat,
}: {
  title: string;
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  rate: number;
  setRate: (v: number) => void;
  rateMax: number;
  rateStep: number;
  onNoise: () => void;
  onFlat: () => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-[12px] text-[#d5dccf]">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-[#dff25a]" />
          {title} map
        </label>
        <span className="flex gap-1">
          <button type="button" onClick={onNoise} className="border border-[rgba(232,236,214,0.16)] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em] text-[#c9d0c2] hover:border-[#dff25a]">
            2D noise
          </button>
          <button type="button" onClick={onFlat} className="border border-[rgba(232,236,214,0.16)] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em] text-[#c9d0c2] hover:border-[#dff25a]">
            Flat
          </button>
        </span>
      </div>
      <Slider label="Rate × map" value={rate} min={0} max={rateMax} step={rateStep} display={fmt(rate, rateStep < 0.1 ? 2 : 1)} onChange={setRate} />
    </div>
  );
}

function ViewTools({
  mode,
  depletion,
  setDepletion,
  frictionOn,
  setFrictionOn,
  frictionRate,
  setFrictionRate,
  heatOn,
  setHeatOn,
  heatRate,
  setHeatRate,
  onNoise,
  onFlat,
}: {
  mode: ViewMode;
  depletion: number;
  setDepletion: (v: number) => void;
  frictionOn: boolean;
  setFrictionOn: (v: boolean) => void;
  frictionRate: number;
  setFrictionRate: (v: number) => void;
  heatOn: boolean;
  setHeatOn: (v: boolean) => void;
  heatRate: number;
  setHeatRate: (v: number) => void;
  onNoise: () => void;
  onFlat: () => void;
}) {
  if (mode === "pressure") {
    return (
      <div className="space-y-2">
        <Slider
          label="Gas depletion"
          value={depletion}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(depletion * 100)}% / s`}
          onChange={setDepletion}
          hint="Each cell, exponential. Default 10% / s."
        />
        <p className="text-[12px] leading-snug text-[#a7b0a3]">
          Left click toggles a source (constant P = {P_RESERVOIR}). Right click toggles a sink (P = 0). One cell. Drag paints the same action.
        </p>
        <p className="text-[11px] text-[#667064]">Chartreuse plus = source. Rose dot = sink. Pressure is nT and is not limited.</p>
      </div>
    );
  }
  if (mode === "temperature") {
    return (
      <div className="space-y-2">
        <p className="text-[12px] leading-snug text-[#a7b0a3]">
          Paints the gas that is here now — not the heater map. Left raises T, right lowers it. {BRUSH_RADIUS * 2}-cell brush. Empty cells keep the temperature until mass arrives.
        </p>
        <p className="text-[11px] text-[#667064]">Mixing is conservative: mass f carries energy f·T from the upstream cell. Floor is 1 so absolute temperature stays physical.</p>
      </div>
    );
  }
  if (mode === "friction") {
    return (
      <div className="space-y-2">
        <MapControls
          title="Friction"
          enabled={frictionOn}
          setEnabled={setFrictionOn}
          rate={frictionRate}
          setRate={setFrictionRate}
          rateMax={3}
          rateStep={0.01}
          onNoise={onNoise}
          onFlat={onFlat}
        />
        <p className="text-[12px] leading-snug text-[#a7b0a3]">
          Left increases drag, right paints acceleration. {BRUSH_RADIUS * 2}-cell brush. Negative friction speeds the gas. The edge uses the slower cell, so a wall still blocks.
        </p>
      </div>
    );
  }
  if (mode === "heat") {
    return (
      <div className="space-y-2">
        <MapControls
          title="Heater"
          enabled={heatOn}
          setEnabled={setHeatOn}
          rate={heatRate}
          setRate={setHeatRate}
          rateMax={80}
          rateStep={0.5}
          onNoise={onNoise}
          onFlat={onFlat}
        />
        <p className="text-[12px] leading-snug text-[#a7b0a3]">
          Heating and cooling rate of the gas, in lattice degrees per second, times this map. Left heats, right cools. {BRUSH_RADIUS * 2}-cell brush. Maze cooling is a flat −1 map.
        </p>
      </div>
    );
  }
  if (mode === "direction") {
    return (
      <div className="space-y-2">
        <p className="text-[12px] leading-snug text-[#a7b0a3]">
          Read-only. Hue is the flow angle: 0° red is east, 90° is north, 180° west, 270° south. Still cells go dark so noise does not paint a rainbow.
        </p>
        <p className="font-num text-[10px] text-[#8d978a]">0° E · 90° N · 180° W · 270° S</p>
      </div>
    );
  }
  return (
    <p className="text-[12px] leading-snug text-[#a7b0a3]">
      Read-only speed, cells per second, from the same edge fluxes that move the mass. Switch to pressure, temperature, friction, or heater to paint.
    </p>
  );
}
