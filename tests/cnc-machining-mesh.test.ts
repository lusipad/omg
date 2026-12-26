import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Box3, Mesh, Raycaster, Vector3 } from "three";
import { expect, it } from "vitest";
import { createFeedbackStockPlayback, stockGeometry } from "../contracts/milo-stock";
import { createMiloStockMesh } from "../src/components/milo-stock-geometry";
import { drawPlan, plotHeight, plotWidth } from "../src/components/milo-stock-drawing";
import { flatCutter } from "../src/components/cnc-contour-three";
import CncMachineDiagram from "../src/components/CncMachineDiagram";
import { traceBounds } from "../src/lib/cnc-contour-display";

it.each([[75, 60, 10, 6], [80, 55, 8, 4], [75, 60, 6, 8], [90, 64, 12, 6]])(
  "%d × %d × %d 毛坯，Ø%d 刀具的网格、工件坐标与取景范围一致",
  (widthMm, heightMm, thicknessMm, toolDiameterMm) => {
    const geometry = stockGeometry(widthMm, heightMm, thicknessMm, toolDiameterMm);
    const cx = widthMm - 5.25, cy = heightMm - 5.25, radius = toolDiameterMm / 2;
    const playback = createFeedbackStockPlayback([
      { timeS: 0, actualMm: [cx, cy, 1] },
      { timeS: 1, actualMm: [cx, cy, -thicknessMm] },
    ], geometry);
    const view = createMiloStockMesh(geometry);
    const ray = (x: number, y: number) =>
      new Raycaster(new Vector3(x, y, -20), new Vector3(0, 0, 1)).intersectObject(view.mesh)[0]?.point.z;
    try {
      view.update(playback.seek(0));
      const mesh = view.mesh.geometry;
      expect(mesh.boundingBox!.max.toArray()).toEqual([widthMm, heightMm, 0]);
      expect(ray(widthMm - .25, heightMm - .25)).toBe(-thicknessMm);
      expect(ray(widthMm + .25, heightMm - .25)).toBeUndefined();
      view.update(playback.seek(1));
      expect(view.mesh.geometry).toBe(mesh);
      expect(ray(cx + radius, cy)).toBeUndefined();
      expect(ray(cx + radius + geometry.cellSizeMm, cy)).toBe(-thicknessMm);
      view.update(playback.seek(0));
      expect(ray(cx, cy)).toBe(-thicknessMm);
    } finally { view.dispose(); }
    const bounds = traceBounds([], "workpiece", geometry);
    const margin = toolDiameterMm * .75;
    expect(bounds.min).toEqual([-margin, -margin, -thicknessMm - 1]);
    expect(bounds.max.slice(0, 2)).toEqual([widthMm + margin, heightMm + margin]);
    const diagram = renderToStaticMarkup(createElement(CncMachineDiagram, {
      installed: { fixture: true, spindle: true }, positionMm: [widthMm, heightMm, 5], geometry,
    }));
    expect(diagram).toContain(`translate(${.8660254 * widthMm / 2},${widthMm / 4 - 46 - thicknessMm - 5})`);
    expect(diagram).toContain(`translate(${-.8660254 * heightMm / 2},${heightMm / 4})`);
  },
);

it("XY 纹理按当前毛坯比例居中，工件原点映射到图像左下角", () => {
  const geometry = stockGeometry(80, 55, 8, 4);
  const frame = createFeedbackStockPlayback([{ timeS: 0, actualMm: [0, 0, 5] }], geometry).seek(0);
  frame.heights[0] = -geometry.thicknessMm;
  const pixels = { data: new Uint8ClampedArray(frame.heights.length * 4) } as ImageData;
  const texture = { getContext: () => null } as unknown as HTMLCanvasElement;
  let rect: number[] = [];
  const ctx = { drawImage: (_: HTMLCanvasElement, ...values: number[]) => { rect = values; } } as CanvasRenderingContext2D;
  drawPlan(ctx, frame, texture, pixels);
  const [left, top, w, h] = rect;
  expect(w / h).toBeCloseTo(80 / 55);
  expect(2 * left + w).toBeCloseTo(plotWidth);
  expect(2 * top + h).toBeCloseTo(plotHeight - 8);
  const origin = (frame.rows - 1) * frame.columns * 4;
  expect(pixels.data[origin]).toBeLessThan(pixels.data[0]);
});

it.each([4, 6, 8])("Ø%d 平底刀的刀尖与刃长按真实包络，夹持柄保持 Ø8", diameter => {
  const cutter = flatCutter(diameter);
  const [tip, shank] = cutter.children as Mesh[];
  try {
    expect(new Box3().setFromObject(cutter).max.z).toBeCloseTo(16);
    expect(new Box3().setFromObject(shank).getSize(new Vector3()).x).toBeCloseTo(8);
    const edge = new Box3().setFromObject(tip);
    expect(edge.min.z).toBeCloseTo(0);
    expect(edge.max.z).toBeCloseTo(6.5);
    const vertices = tip.geometry.getAttribute("position");
    let radius = 0;
    for (let i = 0; i < vertices.count; i++) radius = Math.max(radius, Math.hypot(vertices.getX(i), vertices.getY(i)));
    expect(radius * 2).toBeCloseTo(diameter, 5);
  } finally {
    for (const mesh of [tip, shank]) {
      mesh.geometry.dispose();
      if (!Array.isArray(mesh.material)) mesh.material.dispose();
    }
  }
});
