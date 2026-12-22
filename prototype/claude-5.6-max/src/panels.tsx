import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, fmt, Group, useEngine } from "./controls";
import { drawFrames, drawHistory, drawProfiles, Line } from "./sim/chart";
import { Engine, HISTORY } from "./sim/engine";
import { R } from "./sim/gas";
import { PerfMeter } from "./sim/perf";
import { Metric } from "./sim/routes";
import { cn } from "./utils/cn";

// The row under the views: how the gas changes over time, how the routes compare, and speed.

const MEAN = "#e6e7ea";
const PIN = "#8ab4ff";
const ROUTES = ["#6ee7a0", "#f6a45a"];
const QUANTITY = { p: { label: "Pressure", unit: "kPa" }, t: { label: "Temperature", unit: "K" } };

export function Insights({ engine }: { engine: Engine }) {
  useEngine(engine, "change");
  const [metric, setMetric] = useState<Metric>("p");
  const routes = engine.routes.length > 0;
  return (
    <div className="views mx-auto grid w-full gap-x-6 gap-y-6 lg:grid-cols-3">
      <HistoryCard engine={engine} metric={metric} setMetric={setMetric} wide={!routes} />
      {routes && <RoutesCard engine={engine} metric={metric} />}
      <PerfCard engine={engine} />
    </div>
  );
}

/** A canvas that repaints at the HUD rate, on changes and when resized. */
function useChart(engine: Engine, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(draw);
  const repaint = useRef(() => {});
  latest.current = draw;
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext("2d", { willReadFrequently: true })!; // CPU raster: cheaper for small charts
    const paint = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio;
      if (!w || !h) return;
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      latest.current(ctx, w, h);
    };
    repaint.current = paint;
    const off = [engine.on("hud", paint), engine.on("change", paint)];
    const resize = new ResizeObserver(paint);
    resize.observe(canvas);
    return () => {
      off.forEach((f) => f());
      resize.disconnect();
    };
  }, [engine]);
  useLayoutEffect(() => repaint.current()); // new props show at once
  return ref;
}

function Card({ title, label, wide, aside, children }: {
  title: string;
  label: string;
  wide?: boolean;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-1.5", wide && "lg:col-span-2")} aria-label={label}>
      <div className="flex h-7 items-center justify-between gap-3 pointer-coarse:h-10">
        <h2 className="text-[13px] font-medium">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Swatch({ color, dashed, band }: { color?: string; dashed?: boolean; band?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block w-3 shrink-0", band ? "h-2.5 bg-white/15" : "h-0 border-t-2", dashed && "border-dashed")}
      style={{ borderColor: color }}
    />
  );
}

function HistoryCard({ engine, metric, setMetric, wide }: {
  engine: Engine;
  metric: Metric;
  setMetric: (m: Metric) => void;
  wide: boolean;
}) {
  useEngine(engine, "hud");
  const base = metric === "p" ? 0 : HISTORY.per, routes = engine.routes;
  const lines: Line[] = routes.length
    ? routes.map((_, k) => ({ channel: base + HISTORY.route + k, color: ROUTES[k] }))
    : [{ channel: base + HISTORY.mean, color: MEAN }];
  if (engine.pin) lines.push({ channel: base + HISTORY.pin, color: PIN, dash: [4, 3] });
  const band: [number, number] | null = routes.length ? null : [base + HISTORY.min, base + HISTORY.max];
  const chart = useChart(engine, (ctx, w, h) => drawHistory(ctx, w, h, engine.history, lines, band, fmt));

  const g = engine.gas, pin = engine.pinCell(), { unit } = QUANTITY[metric];
  const mean = metric === "p" ? g.pMean : g.tMean;
  const pinned = pin === null ? NaN : metric === "p" ? R * g.U[pin] : g.n[pin] > 0 ? g.T[pin] : NaN;
  return (
    <Card
      title="Over time"
      label="History"
      wide={wide}
      aside={
        <Group label="Quantity">
          {(Object.keys(QUANTITY) as Metric[]).map((m) => (
            <Button key={m} active={metric === m} onClick={() => setMetric(m)}>
              {QUANTITY[m].label}
            </Button>
          ))}
        </Group>
      }
    >
      <canvas ref={chart} className="block h-24 w-full" role="img" aria-label={`${QUANTITY[metric].label} since the start`} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted">
        {routes.map((r, k) => (
          <span key={k} className="flex items-center gap-1.5">
            <Swatch color={ROUTES[k]} />
            {r.route.name}
          </span>
        ))}
        {!routes.length && (
          <>
            <span className="flex items-center gap-1.5" title="Gas outside sources and sinks">
              <Swatch color={MEAN} />
              mean {fmt(mean)} {unit}
            </span>
            <span className="flex items-center gap-1.5">
              <Swatch band />
              min to max
            </span>
          </>
        )}
        {engine.pin && (
          <span className="flex items-center gap-1.5">
            <Swatch color={PIN} dashed />
            pinned cell {fmt(pinned)} {unit}
          </span>
        )}
        <span className="ml-auto">
          <Button
            active={engine.pinning}
            title="Choose a cell to trace, or press it again to remove it. Shift+click on a view does the same."
            onClick={() => engine.setPinning(!engine.pinning)}
          >
            {engine.pinning ? "Now press a view" : "Pin a cell"}
          </Button>
        </span>
      </div>
    </Card>
  );
}

function RoutesCard({ engine, metric }: { engine: Engine; metric: Metric }) {
  useEngine(engine, "hud");
  const routes = engine.routes;
  const chart = useChart(engine, (ctx, w, h) =>
    drawProfiles(ctx, w, h, engine.routes.map((r, k) => ({ values: r.profile(engine.gas, metric), color: ROUTES[k] })), fmt),
  );
  return (
    <Card title={`Along the routes: ${QUANTITY[metric].label.toLowerCase()}`} label="Routes">
      <canvas ref={chart} className="block h-24 w-full" role="img" aria-label="Values from source to sink" />
      <table className="w-full text-right text-xs tabular-nums text-muted">
        <thead>
          <tr>
            <th className="text-left font-normal">route</th>
            <th className="font-normal">cells</th>
            <th className="font-normal" title={`Mean ${QUANTITY[metric].label.toLowerCase()} along the route`}>
              mean {QUANTITY[metric].unit}
            </th>
            <th className="font-normal" title="Gas arriving at the sink, and its temperature">
              reaches the sink
            </th>
          </tr>
        </thead>
        <tbody>
          {routes.map((r, k) => (
            <tr key={k}>
              <td className="text-left text-ink">
                <span className="flex items-center gap-1.5">
                  <Swatch color={ROUTES[k]} />
                  {r.route.name}
                </span>
              </td>
              <td>{r.route.path.length}</td>
              <td className="text-ink">{fmt(metric === "p" ? r.p : r.t)}</td>
              <td className="text-ink">
                {r.rate > 0.005 ? `${fmt(r.rate)} mol/s at ${fmt(r.arrival)} K` : "nothing yet"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function PerfCard({ engine }: { engine: Engine }) {
  useEngine(engine, "hud");
  const chart = useChart(engine, (ctx, w, h) => drawFrames(ctx, w, h, engine.perf.recent(), PerfMeter.SIZE));
  const s = engine.perf.summary(), g = engine.gas;
  const slow = !!s && !engine.paused && s.rate < 0.9 * engine.speed;
  // How many times faster than real time the simulation alone could go, at the current step cost.
  const reach = s && s.perTick > 0 ? 1000 / 60 / s.perTick : NaN;
  return (
    <Card
      title="Performance"
      label="Performance"
      aside={<span className="text-xs tabular-nums text-muted">{s ? `${s.fps.toFixed(0)} fps` : ""}</span>}
    >
      <canvas ref={chart} className="block h-24 w-full" role="img" aria-label="Time spent per frame" />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs tabular-nums text-muted">
        <dt>Speed</dt>
        <dd className={slow ? "text-[#f6a45a]" : "text-ink"} title="Simulated seconds per real second">
          {engine.paused ? "paused" : s ? `${s.rate.toFixed(2)}× of ×${engine.speed}${slow ? ", held back" : ""}` : "—"}
          <span className="text-muted" title="How fast the solver could go with nothing else to do">
            {reach > 0 ? ` · solver reaches ×${fmt(reach)}` : ""}
          </span>
        </dd>
        <dt>Per frame</dt>
        <dd className="flex flex-wrap items-center gap-x-3 text-ink">
          <span className="flex items-center gap-x-1.5 whitespace-nowrap">
            <Swatch color="#8ab4ff" />
            {s ? `${fmt(s.solver)} ms simulation` : "—"}
          </span>
          <span className="flex items-center gap-x-1.5 whitespace-nowrap">
            <Swatch color="#c58af9" />
            {s ? `${fmt(s.draw)} ms drawing` : "—"}
          </span>
        </dd>
        <dt>Per step</dt>
        <dd className="flex flex-wrap gap-x-1 text-ink" title="One step is 1/60 s of simulated time, split into substeps">
          {s && s.perTick > 0 ? (
            <>
              <span className="whitespace-nowrap">{fmt(s.perTick)} ms, {g.sub} substeps ·</span>
              <span className="whitespace-nowrap">{fmt(s.updates)} M cell updates/s</span>
            </>
          ) : "—"}
        </dd>
      </dl>
    </Card>
  );
}
