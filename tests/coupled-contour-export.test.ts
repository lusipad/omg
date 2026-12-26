import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { unzipSync, zipSync } from "three/examples/jsm/libs/fflate.module.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureMachining } from "../contracts/machining";
import { DEFAULT_CUT } from "../contracts/machining-spec";
import { exportCncContour } from "../src/lib/cnc-contour-export";
import { runCncContour } from "../src/lib/cnc-contour-runtime";
import { readProjectArchive } from "../src/lib/model-files";
import { cuttingMachine } from "./cnc-cut-fixture";

const machine = cuttingMachine();
const { workspace, layout } = configureMachining(machine.workspace, machine.layout, "cnc", DEFAULT_CUT);
const program = "G21 G17 G90 G94\nG0 X18 Y20 Z2\nG1 Z-0.4 F60\nG1 X21 Y22 F180\nG0 Z5";
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const utf8 = (text: string) => new TextEncoder().encode(text);
const decode = (data: Uint8Array) => new TextDecoder().decode(data);
const project = (files: Record<string, Uint8Array>) =>
  readProjectArchive(new File([zipSync(files, { level: 0 })], "切削载荷.zip"));

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url, "https://local.test").pathname;
    return new Response(Uint8Array.from(readFileSync(new URL("../public" + path, import.meta.url))));
  });
});
afterEach(() => vi.unstubAllGlobals());

it("同一组反馈载荷逐结点传给原生轴，Y 扣除累计切屑质量，保留原参考表和电机观测", async () => {
  const result = await runCncContour(workspace, layout, "cnc", program);
  const blob = await exportCncContour(workspace, layout, "cnc", program, undefined, result);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const map = JSON.parse(decode(files["contour-map.json"]));
  const model = decode(files["ContourRun.mo"]);
  expect(map.loads).toMatchObject({ file: "loads.txt", hold: "constant", frame: "workpiece", massAxis: "Y",
    direction: "positive_along_axis", model: "GouyuanCutFeed.TrackingAxis",
    columns: ["timeS", "forceX", "forceY", "forceZ", "removedMassKg"], units: ["s", "N", "N", "N", "kg"],
    knots: result.plan.timesS.length, sha256: sha(files["loads.txt"]) });
  expect(map.sourceSha256["GouyuanCutFeed.mo"]).toBe(sha(files["GouyuanCutFeed.mo"]));
  expect(map.loads.modelSha256).toBe(sha(files["ContourRun.mo"]));
  expect(decode(files["reference.txt"])).toContain(`double command(${map.loads.knots},7)`);
  const [format, header, ...rows] = decode(files["loads.txt"]).trimEnd().split("\n");
  expect([format, header]).toEqual(["#1", `double loads(${map.loads.knots},5)`]);
  const values = rows.map(row => row.split(" ").map(Number));
  expect(values.map(row => row[0])).toEqual(Array.from(result.plan.timesS));
  expect(values.flatMap(row => row.slice(1))).toEqual(Array.from(result.cutting!.history, n => n || 0));
  expect(values.at(-1)![4]).toBeGreaterThan(0);
  for (const [i, axis] of ["X", "Y", "Z"].entries()) {
    expect(model).toContain(`GouyuanCutFeed.TrackingAxis axis${axis}`);
    expect(model).toContain(`axis${axis}.forceN = loads.y[${i + 1}];`);
    expect(model).toContain(`axis${axis}.removedMassKg = ${i === 1 ? "loads.y[4]" : "0"};`);
    expect(map.outputs).toEqual(expect.arrayContaining([`current${axis}`, `torque${axis}`]));
  }
  expect(model).toContain("Smoothness.ConstantSegments");
  expect(decode(files["run.mos"])).toContain('loadFile("GouyuanCutFeed.mo")');
  expect((await project(files)).contourFocus).toBe("cnc");
  await expect(exportCncContour(workspace, layout, "cnc", program + "\nG0 X3", undefined, result)).rejects.toThrow(/工序|程序/);
  const stale = structuredClone(result);
  stale.feedParameters![0].currentGainOhm *= 2;
  await expect(exportCncContour(workspace, layout, "cnc", program, undefined, stale)).rejects.toThrow(/工序|程序/);
});

it("拒绝缺失或变造的力表、方向定义、主机源文件及错误的减重安装位", async () => {
  const blob = await exportCncContour(workspace, layout, "cnc", program);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const map = JSON.parse(decode(files["contour-map.json"]));
  const changed = (loads: unknown) => ({ ...files, "contour-map.json": utf8(JSON.stringify({ ...map, loads })) });
  const damaged = { ...files };
  delete damaged["loads.txt"];
  const reversed = decode(files["ContourRun.mo"]).replace("axisX.forceN = loads", "axisX.forceN = -loads");
  for (const altered of [damaged, { ...files, "loads.txt": utf8("0 1 2 3 0") },
    { ...files, "ContourRun.mo": utf8(reversed) }, { ...files, "GouyuanCutFeed.mo": utf8("not-the-model") },
    { ...files, "reference.txt": utf8("0 0 0 0 0 0 0") }, changed(undefined),
    changed({ ...map.loads, massAxis: "Z" }), changed({ ...map.loads, file: "reference.txt" }),
    changed({ ...map.loads, direction: "negative_along_axis" }), changed({ ...map.loads, knots: 2 })]) {
    await expect(project(altered)).rejects.toThrow(/载荷|切削|来源|参考/);
  }
  // 即使重写文件摘要也必须核对物理量与时钟。
  for (const invalid of ["1 0 0 0 0", "0 1 0 0 0", "0 0 0 0 NaN"]) {
    const data = utf8(decode(files["loads.txt"]).replace("\n0 0 0 0 0\n", `\n${invalid}\n`));
    const altered = { ...changed({ ...map.loads, sha256: sha(data) }), "loads.txt": data };
    await expect(project(altered)).rejects.toThrow(/载荷/);
  }
});
