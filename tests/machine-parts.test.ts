import { describe, expect, it } from "vitest";
import { getDeviceParts, rollupDeviceParts } from "../contracts/device-composition";
import { buildComponent, componentSlots, resolveComponentParts, resolveDriver, resolveGuide, resolveScrew, testDriverCurrent, type WorkshopKind } from "../contracts/machine-parts";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";
import { packageKey } from "../contracts/twin-device";

const empty = emptyWorkspace();
function selections(kind: WorkshopKind, index = 0) {
  return Object.fromEntries(componentSlots(empty, kind).map(slot => [slot.id, (slot.options[index] ?? slot.options[0])?.key]));
}

describe("从基础件组成机床部件", () => {
  it.each(["screw", "guide", "driver", "spindle"] as const)("空 %s、漏装与错装不写入项目", kind => {
    expect(() => buildComponent(empty, kind, {})).toThrow(/选择|安装|缺少/);
    const slots = componentSlots(empty, kind);
    for (const slot of slots) {
      expect(() => buildComponent(empty, kind, { ...selections(kind), [slot.id]: "wrong" })).toThrow();
    }
    expect(empty.packages).toHaveLength(0);
  });

  it("丝杠轴和螺母必须匹配导程，修订保留原值", () => {
    const a = selections("screw"), b = selections("screw", 1);
    expect(() => buildComponent(empty, "screw", { ...a, shaft: b.shaft })).toThrow(/导程/);
    const old = buildComponent(empty, "screw", a);
    const next = buildComponent(old.workspace, "screw", b);
    const ws = parseWorkspace(JSON.parse(JSON.stringify(next.workspace)));
    expect(resolveScrew(ws, old.componentKey).leadMmPerRev).toBe(5);
    expect(resolveScrew(ws, next.componentKey).leadMmPerRev).toBe(10);
    expect(buildComponent(ws, "screw", b).componentKey).toBe(next.componentKey);
    expect(() => resolveComponentParts(ws, old.componentKey, "guide")).toThrow();
  });

  it("双轨四滑块实际用量和移动质量跟随基础件，不能重复计轨身", () => {
    const a = buildComponent(empty, "guide", selections("guide"));
    const b = buildComponent(a.workspace, "guide", selections("guide", 1));
    const one = resolveGuide(b.workspace, a.componentKey), two = resolveGuide(b.workspace, b.componentKey);
    expect(one.travelMm).toBeGreaterThan(two.travelMm);
    expect(two.movingMassKg).toBeGreaterThan(one.movingMassKg);
    const report = rollupDeviceParts(b.workspace.packages, [{ packageKey: a.componentKey, quantity: 1 }]);
    expect(report.complete).toBe(true);
    expect(report.rows.map(row => Number(row.quantity)).sort((x, y) => x - y)).toEqual([2, 4, 8, 64]);
  });

  it("驱动器根据采样件限制电流，缺件、数量与内容冲突均阻断", () => {
    const a = buildComponent(empty, "driver", selections("driver"));
    const b = buildComponent(a.workspace, "driver", selections("driver", 1));
    const limits = resolveDriver(b.workspace, a.componentKey);
    expect(limits.driveCurrentLimitA).not.toBe(resolveDriver(b.workspace, b.componentKey).driveCurrentLimitA);
    const low = testDriverCurrent(limits, 1);
    expect(low.currentAt1ms).toBeCloseTo(0.8 * (1 - Math.exp(-5)), 6);
    expect(testDriverCurrent(limits, 30).commandA).toBe(5);
    expect(testDriverCurrent(limits, -30).currentAt1ms).toBe(-testDriverCurrent(limits, 30).currentAt1ms);
    expect(testDriverCurrent(limits, 0).currentAt1ms).toBe(0);
    const root = a.workspace.packages.find(pkg => packageKey(pkg) === a.componentKey)!;
    const parts = getDeviceParts(root);
    const missing = { ...a.workspace, packages: a.workspace.packages.filter(p => packageKey(p) !== parts[0].packageKey) };
    expect(() => resolveDriver(missing, a.componentKey)).toThrow(/缺少|未安装/);
    const wrong = parseWorkspace({ ...a.workspace, packages: a.workspace.packages.map(p => p !== root ? p : { ...root,
      composition: { ...root.composition, parts: parts.map((part, i) => i ? part : { ...part, quantity: part.quantity + 1 }) },
    }) });
    expect(() => resolveDriver(wrong, a.componentKey)).toThrow(/数量|用量/);
    const conflict = { ...a.workspace, packages: a.workspace.packages.map(p => packageKey(p) === parts[0].packageKey
      ? { ...p, source: { ...p.source, title: "其它规格" } } : p) };
    expect(() => buildComponent(conflict, "driver", selections("driver"))).toThrow(/不同内容/);
  });
});
