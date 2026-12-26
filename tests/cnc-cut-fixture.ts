import { buildDriveMotor } from "../contracts/drive-motor";
import { buildFeedAxis, buildThreeAxisCnc } from "../contracts/drive-train";
import { buildComponent, componentSlots, type WorkshopKind } from "../contracts/machine-parts";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { emptyWorkspace } from "../contracts/twin-simulation";

export function cuttingMachine() {
  const blank = buildCompleteFromZeroMotorAssembly();
  const motor = buildDriveMotor(emptyWorkspace(), blank.workspace, blank.assembly, { model: "铣削试验电机", qInductanceH: 0.001 });
  let ws = motor.workspace;
  function make(kind: WorkshopKind) {
    const choices = Object.fromEntries(componentSlots(ws, kind).map(s => [s.id, s.options[0].key]));
    const result = buildComponent(ws, kind, choices);
    ws = result.workspace;
    return result.componentKey;
  }
  const feed = { screw: make("screw"), guide: make("guide"), driver: make("driver") };
  const parts = { frame: make("frame"), fixture: make("fixture"), control: make("control"), spindle: make("spindle") };
  const axis = buildFeedAxis(ws, motor.motorKey, 5, 5, feed);
  const xyz = { x: axis.axisKey, y: axis.axisKey, z: axis.axisKey };
  const cnc = buildThreeAxisCnc(axis.workspace, xyz, undefined, parts);
  return { ...cnc, feed, parts, motorKey: motor.motorKey, axisKey: axis.axisKey };
}
