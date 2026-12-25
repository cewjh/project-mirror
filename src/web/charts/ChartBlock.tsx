import type { Chart } from "../../shared/chart.ts";
import { DataTable, Table } from "./DataTable.tsx";
import { LineChart } from "./LineChart.tsx";
import { barLayout, formatValue } from "./scale.ts";

type Of<T extends Chart["type"]> = Extract<Chart, { type: T }>;

function BarChart({ unit, bars }: Of<"bar">) {
  const layout = barLayout(bars.map((bar) => bar.value));
  return (
    <>
      <ul className="bars num">
        {bars.map((bar, i) => {
          const value = formatValue(bar.value, unit);
          const box = layout.bars[i] ?? { left: 0, width: 0 };
          return (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows the tooltip
            // biome-ignore lint/suspicious/noArrayIndexKey: labels may repeat
            <li key={i} tabIndex={0}>
              <span>{bar.label}</span>
              <span className="track" aria-hidden="true">
                <i style={{ left: `${box.left}%`, width: `${box.width}%` }} />
                <s style={{ left: `${layout.zero}%` }} />
              </span>
              <b>{value}</b>
              <span className="tip" aria-hidden="true">
                {bar.label}: <b>{value}</b>
              </span>
            </li>
          );
        })}
      </ul>
      <DataTable
        columns={["Başlık", "Değer"]}
        rows={bars.map((bar) => [bar.label, formatValue(bar.value, unit)])}
      />
    </>
  );
}

function Threshold({ unit, label, value, limit, met }: Of<"threshold">) {
  return (
    <dl className="threshold num">
      <div>
        <dt>{label}</dt>
        <dd>{formatValue(value, unit)}</dd>
      </div>
      <div>
        <dt>Sınır</dt>
        <dd>{formatValue(limit, unit)}</dd>
      </div>
      <div>
        <dt>Durum</dt>
        <dd className={met ? undefined : "breach"}>
          {met ? "Sınır sağlanıyor" : "Sınır sağlanmıyor"}
        </dd>
      </div>
    </dl>
  );
}

function Conflict({ figures, reason }: Of<"conflict">) {
  return (
    <>
      <ul className="figures num">
        {figures.map((figure, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: sources may repeat
          <li key={i} className={figure.counts ? "counts" : undefined}>
            <span>{figure.source}</span>
            <b>{figure.value}</b>
            <em>{figure.counts ? "Esas alınan" : "Esas alınmıyor"}</em>
          </li>
        ))}
      </ul>
      <p className="text reason">{reason}</p>
    </>
  );
}

function Chain({ steps }: Of<"chain">) {
  return (
    <ol className="chain text">
      {steps.map((step, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static list
        <li key={i} className={step.status}>
          <span>{step.text}</span>
          <em>{step.status === "known" ? "biliniyor" : "şüpheli"}</em>
        </li>
      ))}
    </ol>
  );
}

function body(chart: Chart) {
  switch (chart.type) {
    case "line":
      return <LineChart {...chart} />;
    case "bar":
      return <BarChart {...chart} />;
    case "table":
      return <Table columns={chart.columns} rows={chart.rows} />;
    case "threshold":
      return <Threshold {...chart} />;
    case "conflict":
      return <Conflict {...chart} />;
    case "chain":
      return <Chain {...chart} />;
  }
}

export function ChartBlock({ chart }: { chart: Chart }) {
  const unit = "unit" in chart ? chart.unit : undefined;
  return (
    <section className="block">
      <h2>{chart.title}</h2>
      {unit && <p className="small">Birim: {unit}</p>}
      {body(chart)}
    </section>
  );
}
