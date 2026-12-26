import { FRAME_DEFLECTION_UM, type CncHardware } from "@contracts/cnc-hardware";
import type { ContourProfile } from "@contracts/twin-device";
import { deviceIdentity } from "@/lib/device-composition-view";

export default function MachineConditions({ hardware, profile, movingMassKg }: {
  hardware: CncHardware; profile: ContourProfile; movingMassKg: number[];
}) {
  const { frame, fixture, control, clamp } = hardware;
  if (!frame && !fixture && !control) return null;
  const travel = profile.maxMm.map((max, i) => max - profile.minMm[i]);
  const values = (v: number[]) => v.map(n => Number(n.toFixed(2))).join(" / ");
  return <section aria-label="整机工况" className="surface space-y-3 p-4 text-xs leading-5 sm:px-6">
    <h3 className="text-base font-semibold">整机工况</h3>
    <div className="grid gap-4 md:grid-cols-3">
      {frame && <div>
        <strong className="text-primary">床身 · {deviceIdentity(frame.key)[2]}</strong>
        <p>等效刚度 {frame.stiffnessNPerMm.toFixed(1)} N/mm</p>
        <p className="text-muted-foreground">按 {FRAME_DEFLECTION_UM} μm 试算变形限值和各轴移动质量限制加速度。</p>
      </div>}
      {fixture && clamp && <div>
        <strong className="text-primary">气动夹具 · {deviceIdentity(fixture.key)[2]}</strong>
        <p>Y 轴附加质量 {fixture.massKg.toFixed(3)} kg · 合拢 {clamp.timeMs.toFixed(2)} ms</p>
        <p className="text-muted-foreground">{clamp.pressureMPa} MPa 下理想推力 {clamp.forceN.toFixed(1)} N，未计摩擦与切削力。</p>
      </div>}
      {fixture && !clamp && <div>
        <strong className="text-primary">气动夹具 · {deviceIdentity(fixture.key)[2]}</strong>
        <p>Y 轴附加质量 {fixture.massKg.toFixed(3)} kg</p>
        <p className="text-amber-300">请装夹宽度为 {fixture.openingMm - fixture.strokeMm}–{fixture.openingMm} mm 的毛坯。</p>
      </div>}
      {control && <div>
        <strong className="text-primary">整机电控 · {deviceIdentity(control.key)[2]}</strong>
        <p>{control.pulseHz / 1000} kHz · {control.pulsesPerRev} 脉冲/转 · {control.rpm} rpm</p>
        <p className="text-muted-foreground">柜内电源 {control.voltageV} V{fixture && ` · 电磁阀线圈 ${fixture.coilV} V`}，按各轴导程折算进给上限。</p>
      </div>}
    </div>
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-2 font-mono">
      <span>X / Y / Z 初始移动质量 {movingMassKg.map(n => n.toFixed(3)).join(" / ")} kg</span>
      <span>行程 {values(travel)} mm</span>
      <span>进给上限 {values(profile.maxFeedMmMin)} mm/min</span>
      <span>加速度上限 {values(profile.accelerationMmS2)} mm/s²</span>
    </div>
  </section>;
}
