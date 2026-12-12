import { describe, expect, it } from "vitest";
import replay from "../examples/plcopen-corner.json";

describe("PLCopen 双轴拐角回放数据", () => {
  const [start, corner, end] = replay.path;
  const distance = (row: number[]) => Math.hypot(row[1] - corner[0], row[2] - corner[1]);
  const speed = (row: number[]) => Math.hypot(row[3], row[4]);

  it.each([["Buffered", replay.buffered], ["Blending", replay.blending]] as const)(
    "%s 的每一行对应一个连续周期，覆盖相同的起止位置", (_, rows) => {
      expect(rows[0]).toEqual([0, ...start, 0, 0]);
      expect(rows.at(-1)!.slice(1, 3)).toEqual(end);
      rows.forEach((row, index) => {
        expect(row).toHaveLength(5);
        expect(row.every(Number.isFinite)).toBe(true);
        expect(row[0]).toBe(index);
      });
    },
  );

  it("Buffered 在拐角停住，Blending 在公差内连续过弯", () => {
    const stopped = replay.buffered.some(row => distance(row) < 1e-12 && speed(row) < 1e-9);
    const closest = replay.blending.reduce((a, b) => distance(a) < distance(b) ? a : b);
    expect(stopped).toBe(true);
    expect(distance(closest)).toBeLessThanOrEqual(replay.tolerance + 1e-9);
    expect(speed(closest)).toBeGreaterThan(1e-5);
    expect(replay.blending.length).toBeLessThan(replay.buffered.length);
  });
});
