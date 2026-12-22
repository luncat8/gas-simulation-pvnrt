import { ReactNode, useEffect, useReducer, useState } from "react";
import { Engine } from "./sim/engine";
import { cn } from "./utils/cn";

/** Re-render on an engine event. The solver itself never goes through React. */
export function useEngine(engine: Engine, event: "hud" | "change") {
  const [, refresh] = useReducer((x: number) => x + 1, 0);
  useEffect(() => engine.on(event, refresh), [engine, event]);
}

export function fmt(v: number) {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v), s = a >= 1e6 ? v.toExponential(2) : v.toFixed(a >= 99.95 ? 0 : a >= 9.995 ? 1 : 2);
  return Number(s) === 0 ? "0" : s.replace("-", "−");
}

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {children}
    </div>
  );
}

export function Button({ active, disabled, title, onClick, children }: {
  active?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        "h-7 cursor-pointer whitespace-nowrap rounded px-2.5 pointer-coarse:h-10 pointer-coarse:px-4",
        "disabled:cursor-default disabled:opacity-40",
        active ? "bg-ink text-page" : "bg-raised text-ink enabled:hover:bg-raised-hover",
      )}
    >
      {children}
    </button>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 pointer-coarse:h-10">
      <input type="checkbox" className="size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Slider({ label, value, max, step, text, onChange }: {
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
export function Num({ label, unit, min, value, onChange }: {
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
        className="h-7 w-18 rounded bg-raised px-2 tabular-nums pointer-coarse:h-10"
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
