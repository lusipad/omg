import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { compareCutSurfaces } from "../contracts/cut-accuracy";
import { createFeedbackCutter, stockGeometry } from "../contracts/milo-stock";
import CutAccuracyView from "../src/components/CutAccuracy";

const geometry = stockGeometry(2, 2, 5, 1);
const blank = () => new Float32Array(geometry.columns * geometry.rows);

describe("成品相对指令扫掠面的高度偏差", () => {
  it("半深处使用指令最大切深作为统一基准，局部缺口不能被各自极值掩盖", () => {
    const a = blank(), b = blank();
    a[0] = a[1] = a[4] = -3;
    b[0] = -2;
    b[1] = -1.1;
    b[4] = -2.998;
    const result = compareCutSurfaces(geometry, a, b);
    expect(result.targetSpanMm).toEqual([1, 1]);
    expect(result.actualSpanMm).toEqual([.5, 1]);
    expect(result.deviatingCells).toBe(2);
  });
  it("区分余料与多切，按两面去料范围的并集计算 RMS，峰值定位到左上格心", () => {
    const target = blank(), actual = blank();
    target[0] = -1;
    target[1] = -2;
    actual[1] = -3;
    actual[12] = -1.5;
    target[15] = actual[15] = -1;
    const result = compareCutSurfaces(geometry, target, actual);
    expect(result.comparedCells).toBe(4);
    expect(result.rmsMm).toBeCloseTo(Math.sqrt((1 + 1 + 2.25) / 4), 12);
    expect(result.maxExcessMm).toBe(1);
    expect(result.maxGougeMm).toBe(1.5);
    expect(result.peakPointMm).toEqual([0.25, 1.75]);
    expect(result.excessVolumeMm3).toBe(0.25);
    expect(result.gougeVolumeMm3).toBe(0.625);
    expect(result.targetDepthMm).toBe(2);
    expect(result.actualDepthMm).toBe(3);
    expect(result.deltaMm[0]).toBe(1);
    expect(result.deltaMm[12]).toBe(-1.5);
    expect(result.deltaMm[15]).toBe(0);
    target.fill(0); actual.fill(0);
    expect(result.targetMm[0]).toBe(-1);
    expect(result.deltaMm[12]).toBe(-1.5);
  });

  it("空走没有统计区域，同形切削确有覆盖且误差为零", () => {
    const surface = blank();
    expect(compareCutSurfaces(geometry, surface, surface)).toMatchObject({
      comparedCells: 0, rmsMm: 0, excessVolumeMm3: 0, gougeVolumeMm3: 0,
    });
    surface[6] = -2;
    expect(compareCutSurfaces(geometry, surface, surface)).toMatchObject({
      comparedCells: 1, rmsMm: 0, maxExcessMm: 0, maxGougeMm: 0, peakPointMm: [1.25, 0.75],
    });
  });

  it("同体积但错位的槽面不能以净体积差代替形状误差", () => {
    const stock = stockGeometry(20, 12, 8, 4);
    const a = createFeedbackCutter(stock), b = createFeedbackCutter(stock);
    const nominal = a.sweep([4, 6, -2], [16, 6, -2]);
    const cut = b.sweep([4, 6.5, -2], [16, 6.5, -2]);
    const result = compareCutSurfaces(stock, a.heights, b.heights);
    expect(cut).toBe(nominal);
    expect(result.rmsMm).toBeGreaterThan(0);
    expect(result.excessVolumeMm3).toBeGreaterThan(0);
    expect(result.gougeVolumeMm3 - result.excessVolumeMm3).toBe(cut - nominal);
  });

  it("微小高度差用微米显示，保留正负和终态含义", () => {
    const target = blank(), actual = blank();
    target[5] = -1;
    actual[5] = -1 + 1 / 1024;
    const accuracy = compareCutSurfaces(geometry, target, actual);
    const html = renderToStaticMarkup(createElement(CutAccuracyView, { geometry, accuracy }));
    expect(accuracy.rmsMm).toBe(1 / 1024);
    expect(html).toContain("0.9766 µm");
    expect(html).toContain("余料");
    expect(html).toContain("多切");
    expect(html).toContain("指令扫掠面");
  });

  it("网格缺格、非有限值或超出坯料范围不能生成有效的精度读数", () => {
    expect(() => compareCutSurfaces(geometry, blank(), blank().subarray(1))).toThrow(/网格/);
    for (const z of [NaN, Infinity, 1, -6]) {
      const surface = blank();
      surface[0] = z;
      expect(() => compareCutSurfaces(geometry, surface, blank())).toThrow(/格高/);
      expect(() => compareCutSurfaces(geometry, blank(), surface)).toThrow(/格高/);
    }
  });
});
