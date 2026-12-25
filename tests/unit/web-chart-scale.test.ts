import { describe, expect, it } from "vitest";
import {
  barLayout,
  formatTick,
  formatValue,
  labelEvery,
  niceTicks,
  spread,
} from "../../src/web/charts/scale.ts";

describe("number format", () => {
  it("writes values the Turkish way", () => {
    expect(formatValue(1665, "TL")).toBe("1.665 TL");
    expect(formatValue(-5.2, "%")).toBe("-%5,2");
    expect(formatValue(0.123456)).toBe("0,12");
    expect(formatTick(2_500_000)).toBe("2,5 mn");
    expect(formatTick(-12_000)).toBe("-12 bin");
  });
});

describe("niceTicks", () => {
  const covers = (values: number[]) => {
    const ticks = niceTicks(values);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks[0]).toBeLessThanOrEqual(Math.min(...values));
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(...values));
    expect(ticks.every(Number.isFinite)).toBe(true);
  };

  it("covers flat, zero, negative, and large series", () => {
    covers([0, 0, 0]);
    covers([5, 5]);
    covers([-5, -5]);
    covers([-12, 7]);
    covers([2_000_926, 2_405_625]);
    covers([0.001, 0.002]);
  });
});

describe("layout", () => {
  it("starts bars at zero in both directions", () => {
    expect(barLayout([50, 100])).toEqual({
      zero: 0,
      bars: [
        { left: 0, width: 50 },
        { left: 0, width: 100 },
      ],
    });
    expect(barLayout([-25, 75])).toEqual({
      zero: 25,
      bars: [
        { left: 0, width: 25 },
        { left: 25, width: 75 },
      ],
    });
    expect(barLayout([0, 0]).bars).toEqual([
      { left: 0, width: 0 },
      { left: 0, width: 0 },
    ]);
  });

  it("thins x labels and moves line-end names apart", () => {
    expect(labelEvery(3, 600, 60)).toBe(1);
    expect(labelEvery(31, 300, 60)).toBe(7);
    expect(spread([100, 101, 40], 18)).toEqual([100, 118, 40]);
  });
});

it("keeps small values readable and large ones whole", () => {
  expect(formatValue(0.004)).toBe("0,004");
  expect(formatValue(9.754, "%")).toBe("%9,75");
  expect(formatValue(2405625, "TL")).toBe("2.405.625 TL");
});
