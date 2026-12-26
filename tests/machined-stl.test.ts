import { readFileSync } from "node:fs";
import { Mesh, Raycaster, Triangle, Vector3 } from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { afterEach, expect, it, vi } from "vitest";
import { createMachinedPart } from "../contracts/machined-part";
import { configureMachining } from "../contracts/machining";
import { CUTTING_TOOLS, DEFAULT_CUT, machiningSpec, measureMachinedPart, STOCK_BLANKS, type MachinedRecord } from "../contracts/machining-spec";
import { packageKey } from "../contracts/twin-device";
import { runCncContour } from "../src/lib/cnc-contour-runtime";
import { machinedStl } from "../src/lib/machined-stl";
import { cuttingMachine } from "./cnc-cut-fixture";

const machine = cuttingMachine();
afterEach(() => vi.unstubAllGlobals());

function product(record: MachinedRecord) {
  const { toolKey, stockKey, rpm } = record;
  const fitted = configureMachining(machine.workspace, machine.layout, "cnc", { toolKey, stockKey, rpm });
  const { workspace, partKey } = createMachinedPart(fitted.workspace, "槽板", record);
  return workspace.packages.find(p => packageKey(p) === partKey)!;
}

function readBack(record: MachinedRecord) {
  const part = product(record);
  const before = part.machined!.heightsMm.slice();
  const bytes = machinedStl(part);
  expect(part.machined!.heightsMm).toEqual(before);
  const count = new DataView(bytes.buffer).getUint32(80, true);
  expect(new TextDecoder().decode(bytes.subarray(0, 80))).toContain("mm");
  expect(bytes.length).toBe(84 + count * 50);
  const geometry = new STLLoader().parse(bytes.buffer);
  const mesh = new Mesh(geometry);
  try {
    geometry.computeBoundingBox();
    const { stock, removedVolumeMm3, geometry: grid } = measureMachinedPart(record);
    expect(geometry.boundingBox!.min.toArray()).toEqual([0, 0, 0]);
    expect(geometry.boundingBox!.max.toArray()).toEqual([stock.widthMm, stock.heightMm, stock.thicknessMm]);
    const p = geometry.getAttribute("position"), normals = geometry.getAttribute("normal");
    const surface = new Float32Array(record.heightsMm.length);
    const t = new Triangle(), v = new Vector3(), normal = new Vector3(), edges = new Map<string, number>();
    expect(p.count).toBe(count * 3);
    let volume = 0, invalidNormals = 0;
    for (let i = 0; i < p.count; i += 3) {
      t.setFromAttributeAndIndices(p, i, i + 1, i + 2);
      // 二进制 STL 的法向存储为单精度，三角形重建使用双精度。
      t.getNormal(v);
      v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z));
      if (!t.getArea() || !v.equals(normal.fromBufferAttribute(normals, i))) invalidNormals++;
      volume += t.a.dot(v.crossVectors(t.b, t.c)) / 6;
      if (normal.z > 0) {
        const left = Math.ceil(Math.min(t.a.x, t.b.x, t.c.x) / grid.cellSizeMm - .5);
        const bottom = Math.ceil(Math.min(t.a.y, t.b.y, t.c.y) / grid.cellSizeMm - .5);
        const right = Math.max(t.a.x, t.b.x, t.c.x) / grid.cellSizeMm - .5;
        const top = Math.max(t.a.y, t.b.y, t.c.y) / grid.cellSizeMm - .5;
        for (let y = bottom; y <= top; y++) for (let x = left; x <= right; x++) {
          v.set((x + .5) * grid.cellSizeMm, (y + .5) * grid.cellSizeMm, t.a.z);
          if (t.containsPoint(v)) surface[y * grid.columns + x] = t.a.z;
        }
      }
      const points = [t.a, t.b, t.c].map(point => point.toArray().join(","));
      for (let j = 0; j < 3; j++) {
        const key = points[j] + "/" + points[(j + 1) % 3];
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    expect(invalidNormals).toBe(0);
    expect([...edges].every(([key, n]) => n === 1 && edges.get(key.split("/").reverse().join("/")) === 1)).toBe(true);
    expect(volume).toBeCloseTo(stock.volumeMm3 - removedVolumeMm3, 3);
    expect(surface).toEqual(Float32Array.from(record.heightsMm, z => stock.thicknessMm + Math.fround(z)));
    return new Raycaster(new Vector3(36.25, 30.25, 50), new Vector3(0, 0, -1)).intersectObject(mesh)[0].point.z;
  } finally {
    geometry.dispose();
    if (!Array.isArray(mesh.material)) mesh.material.dispose();
  }
}

it("带载三层圆槽的 STL 闭合，槽底保留实际进给造成的偏差", async () => {
  const bytes = readFileSync(new URL("../public/modelica/runtime/cut-feed-axis.wasm", import.meta.url));
  vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(bytes)));
  const program = readFileSync(new URL("../public/assemblies/cnc-factory/circular-pocket.nc", import.meta.url), "utf8");
  const { workspace, layout } = configureMachining(machine.workspace, machine.layout, "cnc", DEFAULT_CUT);
  const result = await runCncContour(workspace, layout, "cnc", program);
  const z = readBack(result.cutting!.record!);
  expect(z).toBeGreaterThan(7);
  expect(z).toBeCloseTo(7.000607, 5);
}, 20000);

it("Ø4 加工聚甲醛板的环形刀路闭合导出且网格和成品质量不受影响", async () => {
  const bytes = readFileSync(new URL("../public/modelica/runtime/cut-feed-axis.wasm", import.meta.url));
  vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(bytes)));
  const program = readFileSync(new URL("../public/assemblies/cnc-factory/circular-pocket.nc", import.meta.url), "utf8");
  const stockKey = STOCK_BLANKS.find(s => s.widthMm === 80 && s.material.name === "聚甲醛")!.key;
  const toolKey = CUTTING_TOOLS.find(t => t.diameterMm === 4)!.key;
  const { workspace, layout } = configureMachining(machine.workspace, machine.layout, "cnc", { toolKey, stockKey, rpm: 4000 });
  const result = await runCncContour(workspace, layout, "cnc", program);
  expect(readBack(result.cutting!.record!)).toBeCloseTo(5.000898, 5);
}, 20000);

it.each([2, .0004])("相邻对角交点独立拓扑处理，不消除浅切削（切深 %s mm）", depth => {
  const { columns, rows } = machiningSpec(DEFAULT_CUT).geometry;
  const heightsMm = Array<number>(columns * rows).fill(0);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
    if ((x + y) % 2 === 0) heightsMm[columns * y + x] = -depth;
  }
  expect(readBack({ ...DEFAULT_CUT, machineKey: machine.cncKey, layoutId: machine.layout.id,
    resourceId: "cnc", program: "G1 Z-2 F120", heightsMm })).toBe(10);
});

it("非默认板材的两级槽保留真实高程，阶梯拐角无退化面", () => {
  const settings = { ...DEFAULT_CUT, stockKey: STOCK_BLANKS.find(s => s.widthMm === 80)!.key };
  const { columns, rows } = machiningSpec(settings).geometry;
  const heightsMm = Array.from({ length: columns * rows }, (_, i) => {
    const x = i % columns, y = Math.floor(i / columns);
    return x >= 60 && x < 90 && y >= 50 && y < 70 ? (x < 70 ? -1 : -2.75) : 0;
  });
  expect(readBack({ ...settings, machineKey: machine.cncKey, layoutId: machine.layout.id,
    resourceId: "cnc", program: "G1 X45 Z-2.75 F200", heightsMm })).toBe(5.25);
});
