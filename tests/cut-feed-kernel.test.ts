import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import contour from "../public/modelica/runtime/contour-axis.json";
import manifest from "../public/modelica/runtime/cut-feed-axis.json";
import registry from "../public/modelica/cut-feed-library.json";
import native from "../scripts/modelica/motor-native-results.json";

const asset = (file: string) => readFileSync(new URL("../public/modelica/" + file, import.meta.url));
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const outputs = ["positionMm", "velocityMmS", "angleDeg", "speedRpm", "currentA", "motorTorqueNm"] as const;
type Observations = Record<typeof outputs[number], () => number>;
type Axis = Observations & {
  reset(...args: number[]): void;
  stepReference(h: number, a: number, b: number): void;
  stepLoaded(h: number, fromMm: number, toMm: number, forceN: number, removedMassKg: number): void;
};
const base = native.cases.normal.parameters;
const parameters = (mass = base.tableMassKg) => manifest.parameters.map(k =>
  k === "tableMassKg" ? mass : base[k as keyof typeof base]);
const bytes = asset("runtime/cut-feed-axis.wasm");
const module = new WebAssembly.Module(bytes);
const step = manifest.integrator.stepUs / 1e6;

function loaded() {
  const axis = new WebAssembly.Instance(module).exports as unknown as Axis;
  axis.reset(...parameters());
  return axis;
}

it("带载轴从 Modelica 编译，输入、状态与参数保持可核对", () => {
  expect(manifest.model).toBe("GouyuanCutFeed.TrackingAxis");
  expect(manifest.inputs).toEqual({ referenceMm: "mm", forceN: "N", removedMassKg: "kg" });
  expect(manifest.inputs).toEqual(registry.assembly.inputs);
  expect(manifest.integrator).toMatchObject({ inputHold: "linear", loadHold: "constant" });
  expect(manifest.loadIntegratorSha256).toBe(sha(asset("../../scripts/modelica/wasm-cut-feed-integrator.c")));
  expect(manifest.states).toEqual(contour.states);
  expect(manifest.parameters).toEqual(contour.parameters);
  expect(manifest.outputs).toEqual(contour.outputs);
  expect(manifest.wasmSha256).toBe(sha(bytes));
  expect(manifest.sourceSha256).toBe(sha(asset(registry.source)));
  expect(manifest.librarySha256).toBe(sha(asset("cut-feed-library.json")));
  for (const [path, hash] of Object.entries(manifest.dependencySha256)) expect(sha(asset(path))).toBe(hash);
  expect(WebAssembly.Module.imports(module)).toEqual([]);
});

it("恢复无载跟踪时清除上一步外力和减重，保留电机电流与转子状态", () => {
  const a = loaded(), b = loaded();
  for (const axis of [a, b]) {
    for (let i = 0; i < 800; i++) axis.stepLoaded(step, 1, 1, -8, 0.2);
  }
  for (let i = 0; i < 800; i++) {
    a.stepReference(step, 1, 1);
    b.stepLoaded(step, 1, 1, 0, 0);
  }
  for (const key of outputs) expect(a[key]()).toBe(b[key]());
});

it.each([0, 0.3])("零外力、已减 %s kg 时复现等质量的原轮廓模型", removed => {
  const old = new WebAssembly.Instance(new WebAssembly.Module(asset("runtime/contour-axis.wasm"))).exports as unknown as
    Observations & { reset(...args: number[]): void; stepReference(h: number, a: number, b: number): void };
  const axis = loaded();
  old.reset(...parameters(base.tableMassKg - removed));
  for (let i = 0; i < 8000; i++) {
    const a = Math.sin(i * step * 30), b = Math.sin((i + 1) * step * 30);
    old.stepReference(step, a, b);
    axis.stepLoaded(step, a, b, 0, removed);
    if (i % 400 === 0) for (const key of outputs) expect(axis[key]()).toBeCloseTo(old[key](), 9);
  }
});

it("正反向外力与动态质量均进入转子加速度，状态连续且可复位", () => {
  const axis = loaded(), other = loaded();
  const r = base.leadMmPerRev / (2000 * Math.PI);
  const inertia = base.rotorInertiaKgM2;
  for (let i = 0; i < 4000; i++) {
    axis.stepLoaded(step, 0, 0, -6, 0);
    other.stepLoaded(step, 0, 0, 6, 0);
  }
  expect(axis.positionMm()).toBeLessThan(0);
  expect(axis.currentA()).toBeGreaterThan(0);
  for (const key of outputs) expect(axis[key]()).toBeCloseTo(-other[key](), 10);
  const h = 1e-8, w = axis.speedRpm() * Math.PI / 30;
  const drag = w * base.bearingViscousNmS * base.bearingCount;
  const acc = (axis.motorTorqueNm() - drag + 3 * r) / (inertia + (base.tableMassKg - 1) * r * r);
  const [x, v, current] = [axis.positionMm(), axis.velocityMmS(), axis.currentA()];
  axis.stepLoaded(h, 0, 0, 3, 1);
  expect((axis.velocityMmS() - v) / h).toBeCloseTo(acc * r * 1000, 3);
  expect(axis.positionMm()).toBeCloseTo(x + v * h, 10);
  expect(axis.currentA()).toBeCloseTo(current, 5);
  axis.reset(...parameters());
  expect(outputs.map(key => axis[key]())).toEqual([0, 0, 0, 0, 0, 0]);
});

it("剔除不可能的质量或外力输入，陷阱前不污染原状态", () => {
  const axis = loaded();
  for (const [force, mass] of [[NaN, 0], [Infinity, 0], [0, -1], [0, base.tableMassKg], [0, NaN]]) {
    expect(() => axis.stepLoaded(step, 0, 1, force, mass)).toThrow(WebAssembly.RuntimeError);
  }
  axis.stepLoaded(step, 0, 0, 0, 0);
  expect(axis.positionMm()).toBe(0);
});
