import { describe, expect, it } from "vitest";
import { planMiloProgram, type MiloVec3 } from "../contracts/milo-motion";
import { createFeedbackCutter, createFeedbackStockPlayback, createMiloStockPlayback, stockGeometry } from "../contracts/milo-stock";

describe("反馈刀路使用实际毛坯与平底刀", () => {
  it("默认几何与既有 Milo 回放一致，尺寸必须在范围内且宽高能铺满网格", () => {
    const geometry = stockGeometry();
    expect(geometry).toEqual({ widthMm: 75, heightMm: 60, thicknessMm: 10, toolDiameterMm: 6, cellSizeMm: 0.5, columns: 150, rows: 120 });
    expect(createMiloStockPlayback(planMiloProgram("G21 G90")).seek(0).geometry).toEqual(geometry);
    expect(createFeedbackStockPlayback([]).seek(0).geometry).toEqual(geometry);
    expect(stockGeometry(150, 0.5, 50, 20)).toMatchObject({ columns: 300, rows: 1 });
    expect(() => createFeedbackCutter({ ...geometry, columns: 1 })).toThrow(/网格/);
    expect(() => createFeedbackStockPlayback([], { ...geometry, cellSizeMm: 1 })).toThrow(/网格/);
    for (const n of [NaN, Infinity, -1, 0, 10.2, 150.5]) {
      expect(() => stockGeometry(n, 30)).toThrow();
      expect(() => stockGeometry(30, n)).toThrow();
    }
    for (const n of [NaN, Infinity, 0.5, 50.1]) expect(() => stockGeometry(30, 30, n)).toThrow();
    for (const n of [NaN, Infinity, 0.5, 20.1]) expect(() => stockGeometry(30, 30, 2, n)).toThrow();
  });

  it("跨边界的切槽只计毛坯内材料，刀径和底面独立决定实际去料量", () => {
    for (const [thickness, diameter] of [[1, 1], [50, 4], [3, 20]]) {
      const geometry = stockGeometry(8.5, 6, thickness, diameter);
      const cutter = createFeedbackCutter(geometry);
      expect(cutter.heights).toHaveLength(17 * 12);
      expect(cutter.sweep([-30, -20, -1], [30, -20, -2])).toBe(0);
      const expected = 8.5 * Math.min(6, diameter) * Math.min(5, thickness);
      expect(cutter.sweep([-20, 3, -5], [30, 3, -5])).toBe(expected);
      expect(cutter.sweep([30, 3, -5], [-20, 3, -5])).toBe(0);
      expect(cutter.sweep([0, 3, -1], [6, 3, -1])).toBe(0);
    }
  });

  it("局部加深只扣除 Float32 格高实际差，重复浅切和空走均为零", () => {
    const { heights, sweep } = createFeedbackCutter(stockGeometry(5, 5, 2, 1));
    expect(sweep([0, 0, 1], [4, 4, 0])).toBe(0);
    const plunge = (z: number) => sweep([0, 0, 1], [0, 0, z]);
    expect(plunge(-0.1)).toBe(Math.fround(0.1) / 4);
    expect(heights[0]).toBe(Math.fround(-0.1));
    expect(plunge(-0.100000001)).toBe(0);
    expect(plunge(-0.3)).toBe((Math.fround(0.3) - Math.fround(0.1)) / 4);
    expect(plunge(-3)).toBe((2 - Math.fround(0.3)) / 4);
    expect(plunge(-4)).toBe(0);
  });

  it("斜线和重叠轨迹逐点对齐增量切削，跨检查点倒拖和段内回放均能恢复", () => {
    const geometry = stockGeometry(13, 8.5, 4, 2);
    const samples = Array.from({ length: 39 }, (_, i) => ({
      timeS: i, actualMm: [(i * 7) % 19 - 3, (i * 5) % 11 - 1, 1.1 - (i % 16) * 0.37] as MiloVec3,
    }));
    const cutter = createFeedbackCutter(geometry);
    const play = createFeedbackStockPlayback(samples, geometry);
    let total = 0;
    for (let i = 1; i < samples.length; i++) {
      total += cutter.sweep(samples[i - 1].actualMm, samples[i].actualMm);
      const frame = play.seek(i);
      expect(frame.geometry).toEqual(geometry);
      expect(frame.heights).toEqual(cutter.heights);
      expect(frame.removedVolumeMm3).toBe(total);
      expect(total).toBeCloseTo(frame.heights.reduce((sum, z) => sum - z * 0.25, 0), 9);
      expect(frame.maxDepthMm).toBe(-Math.min(...frame.heights) || 0);
    }
    for (const time of [18.6, 4, 0.7, 35, 28.9, 0, 38]) {
      const expected = createFeedbackStockPlayback(samples, geometry).seek(time);
      const frame = play.seek(time);
      expect(frame.heights).toEqual(expected.heights);
      expect(frame.removedVolumeMm3).toEqual(expected.removedVolumeMm3);
      expect(frame.maxDepthMm).toEqual(expected.maxDepthMm);
    }
  });
});
