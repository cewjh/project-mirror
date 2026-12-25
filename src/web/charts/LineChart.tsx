import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { Chart } from "../../shared/chart.ts";
import { DataTable } from "./DataTable.tsx";
import { formatTick, formatValue, labelEvery, niceTicks, spread } from "./scale.ts";

type Line = Extract<Chart, { type: "line" }>;
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
const color = (i: number) => COLORS[i] ?? COLORS[0];

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth) setWidth(node.clientWidth);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function LineChart({ title, unit, x, series }: Line) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const ticks = niceTicks(series.flatMap((s) => s.values));
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 1;

  const longest = Math.max(...series.map((s) => s.name.length));
  // Names stand at the line ends when there is room; otherwise a legend above.
  const direct = series.length > 1 && width >= 560 && longest <= 18;
  const height = width < 560 ? 240 : 280;
  const left = Math.max(...ticks.map((t) => formatTick(t).length)) * 8 + 10;
  const right = direct ? longest * 9 + 24 : 12;
  const [top, bottom] = [12, 30];
  const inner = Math.max(width - left - right - 12, 1);
  const px = (i: number) => left + 6 + (i * inner) / (x.length - 1);
  const py = (v: number) => top + ((high - v) / (high - low)) * (height - top - bottom);

  const every = labelEvery(x.length, inner, Math.max(...x.map((l) => l.length)) * 8 + 12);
  const lastIndex = x.length - 1;
  // Count back from the newest label, which always shows.
  const shown = (i: number) => (lastIndex - i) % every === 0;
  const ends = spread(
    series.map((s) => py(s.values[lastIndex] ?? 0)),
    18,
  );

  const pointer = (event: PointerEvent<SVGSVGElement>) => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const nearest = Math.round(((offset - left - 6) / inner) * lastIndex);
    setAt(Math.min(lastIndex, Math.max(0, nearest)));
  };
  const key = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    setAt((i) => Math.min(lastIndex, Math.max(0, (i ?? lastIndex) + step)));
  };
  const tipLeft = at === null ? 0 : px(at);
  const flip = tipLeft > width / 2;

  return (
    <>
      {series.length > 1 && !direct && (
        <ul className="legend">
          {series.map((s, i) => (
            <li key={s.name}>
              <i style={{ background: color(i) }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div className="chart" ref={ref}>
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${title}. Değerler için sol ve sağ ok tuşlarını kullanın.`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move the tooltip
          tabIndex={0}
          onPointerMove={pointer}
          onPointerLeave={() => setAt(null)}
          onFocus={() => setAt(lastIndex)}
          onBlur={() => setAt(null)}
          onKeyDown={key}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={left} x2={width - right} y1={py(t)} y2={py(t)} />
              <text x={0} y={py(t) + 5}>
                {formatTick(t)}
              </text>
            </g>
          ))}
          {x.map(
            (label, i) =>
              shown(i) && (
                <text
                  // biome-ignore lint/suspicious/noArrayIndexKey: labels may repeat
                  key={i}
                  x={px(i)}
                  y={height - 6}
                  textAnchor={i === 0 ? "start" : i === lastIndex ? "end" : "middle"}
                >
                  {label}
                </text>
              ),
          )}
          {at !== null && (
            <line className="cross" x1={px(at)} x2={px(at)} y1={top} y2={height - bottom} />
          )}
          {series.map((s, i) => (
            <g key={s.name}>
              <polyline
                points={s.values.map((v, j) => `${px(j)},${py(v)}`).join(" ")}
                fill="none"
                stroke={color(i)}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle
                cx={px(at ?? lastIndex)}
                cy={py(s.values[at ?? lastIndex] ?? 0)}
                r={5}
                fill={color(i)}
              />
              {direct && (
                <text className="nm" x={px(lastIndex) + 12} y={(ends[i] ?? 0) + 5}>
                  {s.name}
                </text>
              )}
            </g>
          ))}
        </svg>
        {at !== null && (
          <div
            className="tip num"
            style={flip ? { right: width - tipLeft + 12 } : { left: tipLeft + 12 }}
          >
            {x[at]}
            {series.map((s, i) => (
              <div key={s.name}>
                <i style={{ background: color(i) }} />
                <b>{formatValue(s.values[at] ?? 0, unit)}</b> {s.name}
              </div>
            ))}
          </div>
        )}
      </div>
      <DataTable
        columns={["Dönem", ...series.map((s) => s.name)]}
        rows={x.map((label, i) => [
          label,
          ...series.map((s) => formatValue(s.values[i] ?? 0, unit)),
        ])}
      />
    </>
  );
}
