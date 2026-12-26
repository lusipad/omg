import { describe, expect, it } from "vitest";
import { getDeviceParts, partsBomToCsv, rollupDeviceParts } from "../contracts/device-composition";
import { compositionPath } from "../contracts/device-composition-edit";
import { buildComponent, componentSlots, draftComponentParts, readRating, resolveComponentParts, workshopKind } from "../contracts/machine-parts";
import { matchMaterials, parseMaterialTable } from "../contracts/material-import";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";

const quantities = { frame: 14, fixture: 16, control: 41 };
const kinds = ["frame", "fixture", "control"] as const;
type Kind = typeof kinds[number];
const empty = emptyWorkspace();
const selections = (kind: Kind, index = 0) => Object.fromEntries(
  componentSlots(empty, kind).map(slot => [slot.id, (slot.options[index] ?? slot.options[0]).key]),
);

describe("自造机床结构、夹具与整机电控", () => {
  it("装配中只计算已选的零件，两套主轴支承和两块电路板分别按实际用量展开", () => {
    const ball = componentSlots(empty, "spindle").find(s => s.id === "balls")!.options[0];
    const bearing = draftComponentParts(empty, "spindle", { balls: ball.key });
    expect(rollupDeviceParts(bearing.workspace.packages, bearing.parts).leafQuantity).toBe("16");
    const { logicCaps, powerCaps, ports } = selections("control");
    const draft = draftComponentParts(empty, "control", { logicCaps, powerCaps, ports: "" });
    const report = rollupDeviceParts(draft.workspace.packages, draft.parts);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ packageKey: logicCaps, quantity: "8" });
    const unplug = draftComponentParts(empty, "control", { logicCaps: "", powerCaps, ports });
    expect(rollupDeviceParts(unplug.workspace.packages, unplug.parts).leafQuantity).toBe("7");
    expect(empty.packages).toHaveLength(0);
  });

  it.each(kinds)("%s 空装、少装和错装不能写入工程", kind => {
    expect(() => buildComponent(empty, kind, {})).toThrow(/选择/);
    const choices = selections(kind);
    for (const slot of componentSlots(empty, kind)) {
      expect(() => buildComponent(empty, kind, { ...choices, [slot.id]: "" })).toThrow(/选择/);
      expect(() => buildComponent(empty, kind, { ...choices, [slot.id]: "wrong" })).toThrow(/选择/);
    }
    expect(empty.packages).toHaveLength(0);
  });

  it.each(kinds)("%s 重开工程后保留两版选件、安装位置和实际用量，原修订可复用", kind => {
    const choices = selections(kind), alternative = selections(kind, 1);
    const first = buildComponent(empty, kind, choices);
    const next = buildComponent(first.workspace, kind, alternative);
    const ws = parseWorkspace(JSON.parse(JSON.stringify(next.workspace)));
    expect(next.componentKey).not.toBe(first.componentKey);
    expect(buildComponent(ws, kind, choices).componentKey).toBe(first.componentKey);
    for (const [key, selected] of [[first.componentKey, choices], [next.componentKey, alternative]] as const) {
      const root = compositionPath(ws.packages, key, [])[0];
      expect(workshopKind(root)).toBe(kind);
      const resolved = resolveComponentParts(ws, key, kind);
      const expected = new Map<string, number>();
      for (const { id, quantity } of componentSlots(ws, kind)) {
        expect(packageKey(resolved[id])).toBe(selected[id]);
        expected.set(selected[id], (expected.get(selected[id]) ?? 0) + quantity);
      }
      const report = rollupDeviceParts(ws.packages, [{ packageKey: key, quantity: 1 }]);
      const draft = draftComponentParts(empty, kind, selected);
      const before = rollupDeviceParts(draft.workspace.packages, draft.parts);
      expect(new Map(before.rows.map(p => [p.packageKey, p.quantity]))).toEqual(new Map(report.rows.map(p => [p.packageKey, p.quantity])));
      expect(report.complete).toBe(true);
      expect(Number(report.leafQuantity)).toBe(quantities[kind]);
      const rows = matchMaterials(parseMaterialTable(partsBomToCsv(report.rows)), ws);
      expect(new Map(rows.map(row => [row.binding?.key, row.quantity]))).toEqual(expected);
    }
  });

  it("床身、立柱和四只支脚分别锁定行程、刚度和安装量", () => {
    const { workspace, componentKey } = buildComponent(empty, "frame", selections("frame"));
    const { bed, column, feet } = resolveComponentParts(workspace, componentKey, "frame");
    expect([readRating(bed, "travelXmm", "mm"), readRating(bed, "travelYmm", "mm"), readRating(column, "travelZmm", "mm")])
      .toEqual([250, 180, 100]);
    expect([bed, column, feet].map(p => readRating(p, "stiffnessNPerMm", "N/mm"))).toEqual([25000, 14000, 8000]);
    expect(getDeviceParts(compositionPath(workspace.packages, componentKey, [])[0]).map(p => p.quantity)).toEqual([1, 1, 4, 2, 6]);
  });

  it("气缸与阀按两套独立组成展开，改线圈只换阀，气缸配合在装配及读档时均需正确", () => {
    const standard = selections("fixture"), other = selections("fixture", 1);
    expect(() => buildComponent(empty, "fixture", { ...standard, piston: other.piston })).toThrow(/缸径|直径/);
    const first = buildComponent(empty, "fixture", standard);
    const next = buildComponent(first.workspace, "fixture", { ...standard, coil: other.coil });
    const { workspace } = buildComponent(next.workspace, "fixture", other);
    const parts = resolveComponentParts(workspace, first.componentKey, "fixture");
    const changed = resolveComponentParts(workspace, next.componentKey, "fixture");
    expect(changed.cylinder).toBe(parts.cylinder);
    expect(changed.valve).not.toBe(parts.valve);
    expect(compositionPath(workspace.packages, next.componentKey, ["valve", "coil"]).at(-1)).toBe(changed.coil);
    expect(readRating(changed.coil, "voltageV", "V")).toBe(12);
    for (const slot of componentSlots(workspace, "fixture")) expect(readRating(parts[slot.id], "massKg", "kg")).toBeGreaterThan(0);
    getDeviceParts(parts.cylinder).find(p => p.id === "piston")!.packageKey = other.piston;
    expect(() => resolveComponentParts(workspace, first.componentKey, "fixture")).toThrow(/缸径|直径/);
  });

  it("逻辑板和配电板分别决定脉冲参数和柜内电压，不再包含三相桥", () => {
    const { workspace, componentKey } = buildComponent(empty, "control", selections("control"));
    const { logic, power, motion, output, supply } = resolveComponentParts(workspace, componentKey, "control");
    expect(compositionPath(workspace.packages, componentKey, ["logic", "motion"]).slice(1)).toEqual([logic, motion]);
    expect(compositionPath(workspace.packages, componentKey, ["logic", "output"]).at(-1)).toBe(output);
    expect(compositionPath(workspace.packages, componentKey, ["power", "supply"]).slice(1)).toEqual([power, supply]);
    expect([readRating(motion, "pulseHz", "Hz"), readRating(output, "pulsesPerRev", "pulse/rev"), readRating(supply, "voltageV", "V")])
      .toEqual([80000, 10000, 24]);
    expect(workspace.packages.some(p => ["MOSFET", "CTRL-BOARD", "POWER-BOARD", "EDU-CONTROL"].includes(p.model))).toBe(false);
  });

  it("整机电控与三台驱动器按实际安装量合计，共用的基础件只保留一个型号行", () => {
    const control = buildComponent(empty, "control", selections("control"));
    const choices = Object.fromEntries(componentSlots(empty, "driver").map(slot => [slot.id, slot.options[0].key]));
    const driver = buildComponent(control.workspace, "driver", choices);
    const report = rollupDeviceParts(driver.workspace.packages, [
      { packageKey: control.componentKey, quantity: 1 }, { packageKey: driver.componentKey, quantity: 3 },
    ]);
    const rows = parseMaterialTable(partsBomToCsv(report.rows));
    for (const [model, quantity] of [["PLUG", 11], ["CAPACITOR", 20], ["MOSFET", 6]]) {
      expect(rows.filter(row => row.model === model).map(row => row.quantity)).toEqual([quantity]);
    }
  });

  it("拒绝缺件、错位、子总成身份或用量异常，以及在原最小件下额外挂件", () => {
    const { workspace, componentKey } = buildComponent(empty, "fixture", selections("fixture"));
    const parts = resolveComponentParts(workspace, componentKey, "fixture");
    const resolve = () => resolveComponentParts(workspace, componentKey, "fixture");
    expect(() => resolveComponentParts({ ...workspace, packages: workspace.packages.filter(p => p !== parts.rod) }, componentKey, "fixture")).toThrow(/缺少/);
    const cylinder = getDeviceParts(compositionPath(workspace.packages, componentKey, [])[0]).find(p => p.id === "cylinder")!;
    cylinder.quantity = 2;
    expect(resolve).toThrow(/数量|用量/);
    cylinder.quantity = 1;
    parts.cylinder.manufacturer = "其他制造商";
    cylinder.packageKey = packageKey(parts.cylinder);
    expect(resolve).toThrow(/修订|身份/);
    parts.cylinder.manufacturer = "构元自造";
    cylinder.packageKey = packageKey(parts.cylinder);
    const seals = getDeviceParts(parts.cylinder).find(p => p.id === "seals")!;
    seals.packageKey = packageKey(parts.rod);
    expect(resolve).toThrow(/不匹配/);
    seals.packageKey = packageKey(parts.seals);
    parts.seals.composition = { kind: "assembly", parts: [{ ...seals, packageKey: packageKey(parts.rod) }] };
    expect(resolve).toThrow(/最小件|不匹配/);
    parts.seals.composition = { kind: "leaf" };
    parts.seals.mechanics = { kind: "assembly", assembly: {
      schemaVersion: 1, kind: "mechanical-assembly", id: "extra", name: "附加组件",
      nodes: [{ id: "rod", packageKey: packageKey(parts.rod), parent: null }], output: { node: "rod", mount: "out" }, commands: {},
    } };
    expect(resolve).toThrow(/最小件|不匹配/);
  });
});
