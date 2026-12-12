import { describe, expect, it } from "vitest";
import { buildFourWheelRoverTemplate } from "../contracts/universal-archetypes";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import { ROVER_WHEEL_POSITIONS, roverWheelDriveState, setRoverWheelDrive } from "../src/lib/rover-wheel-drive";

describe("底盘拼装到轮速试车", () => {
  const { workspace, assembly } = buildFourWheelRoverTemplate();

  it("只停用选中车轮的执行器，再接入可恢复同一份装配", () => {
    const passive = setRoverWheelDrive(workspace, assembly, "wheel_fr", false);
    const result = compileAssemblyToMujoco(workspace, passive);
    expect(result.actuatorMeta.map((a) => a.nodePath)).toEqual(["wheel_fl", "wheel_rl", "wheel_rr"]);
    expect(passive.nodes.map((node) => node.id)).toEqual(assembly.nodes.map((node) => node.id));
    expect(setRoverWheelDrive(workspace, passive, "wheel_fr", true)).toEqual(assembly);
    expect(roverWheelDriveState(workspace, assembly, "wheel_fr")).toBe("driven");
  });

  it("四轮均设为随动时保留车轮和自由底盘，但没有轮速执行器", () => {
    const passive = ROVER_WHEEL_POSITIONS.reduce((current, wheel) =>
      setRoverWheelDrive(workspace, current, wheel.id, false), assembly);
    expect(passive.baseMobility).toBe("free");
    expect(passive.nodes).toHaveLength(assembly.nodes.length);
    expect(compileAssemblyToMujoco(workspace, passive).actuatorMeta).toHaveLength(0);
    expect(setRoverWheelDrive(workspace, passive, "wheel_fl", false)).toBe(passive);
  });

  it("与求解器共用默认驱动判定，跳过未安装、错位和耦合的轮轴", () => {
    const legacy = { ...assembly, nodes: assembly.nodes.map((n) => n.id === "wheel_fl" ? { ...n, jointMode: undefined } : n) };
    expect(roverWheelDriveState(workspace, legacy, "wheel_fl")).toBe("driven");
    for (const change of [{ parent: null }, { coupledTo: { path: "wheel_rr", ratio: 1 } }]) {
      const custom = { ...assembly, nodes: assembly.nodes.map((n) => n.id === "wheel_fl" ? { ...n, ...change } : n) };
      expect(roverWheelDriveState(workspace, custom, "wheel_fl")).toBe("other");
      expect(setRoverWheelDrive(workspace, custom, "wheel_fl", false)).toBe(custom);
    }
    expect(roverWheelDriveState(workspace, { ...assembly, nodes: [] }, "wheel_fl")).toBe("missing");
  });
});
