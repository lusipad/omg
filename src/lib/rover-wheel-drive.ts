import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { inferEffectiveJointMode } from "@contracts/mujoco-compiler";
import { packageKey } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";

export const ROVER_WHEEL_POSITIONS = [
  { id: "wheel_fl", label: "左前轮", mount: "fl_axle" },
  { id: "wheel_fr", label: "右前轮", mount: "fr_axle" },
  { id: "wheel_rl", label: "左后轮", mount: "rl_axle" },
  { id: "wheel_rr", label: "右后轮", mount: "rr_axle" },
] as const;

export function roverWheelDriveState(workspace: TwinWorkspace, assembly: MechanicalAssembly, id: string): "driven" | "passive" | "other" | "missing" {
  const position = ROVER_WHEEL_POSITIONS.find((wheel) => wheel.id === id);
  const node = assembly.nodes.find((part) => part.id === id);
  if (!position || !node) return "missing";
  const device = workspace.packages.find((pkg) => packageKey(pkg) === node.packageKey);
  const part = device?.mechanics;
  if (node.parent?.node !== "chassis" || node.parent.mount !== position.mount || node.coupledTo ||
      part?.kind !== "part" || part.joint.type !== "hinge") return "other";
  const mode = inferEffectiveJointMode({ part, jointMode: node.jointMode }, device);
  if (mode === "velocity") return "driven";
  return mode === "passive" ? "passive" : "other";
}

export function setRoverWheelDrive(workspace: TwinWorkspace, assembly: MechanicalAssembly, id: string, enabled: boolean): MechanicalAssembly {
  const state = roverWheelDriveState(workspace, assembly, id);
  if (state !== (enabled ? "passive" : "driven")) return assembly;
  return {
    ...assembly,
    nodes: assembly.nodes.map((node) => node.id === id ? { ...node, jointMode: enabled ? "velocity" : "passive" } : node),
  };
}
