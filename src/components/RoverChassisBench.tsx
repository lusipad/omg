import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Layers2, SlidersHorizontal } from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { packageKey } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { Button } from "@/components/ui/button";
import { ROVER_WHEEL_POSITIONS, roverWheelDriveState } from "@/lib/rover-wheel-drive";
import SandboxViewport3D from "./SandboxViewport3D";
import "./FocusedBench.css";
import "./RoverChassisBench.css";

const wheelStateLabels = { driven: "驱动", passive: "随动", other: "特殊关节", missing: "未安装" } as const;

interface RoverChassisBenchProps {
  workspace: TwinWorkspace;
  assembly: MechanicalAssembly;
  commands: Record<string, number>;
  selectedNodeId: string;
  onSelectNode: (id: string) => void;
  onSetWheelDrive: (id: string, enabled: boolean) => void;
  onSimulate: () => void;
  onOpenEditor: () => void;
}

export default function RoverChassisBench({
  workspace, assembly, commands, selectedNodeId, onSelectNode, onSetWheelDrive, onSimulate, onOpenEditor,
}: RoverChassisBenchProps) {
  const [exploded, setExploded] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const wheels = ROVER_WHEEL_POSITIONS.map((position) => ({
    ...position, state: roverWheelDriveState(workspace, assembly, position.id),
  }));
  const defaultWheel = wheels.find((item) => item.state !== "missing");
  const selected = assembly.nodes.find((part) => part.id === selectedNodeId)
    ?? assembly.nodes.find((part) => part.id === defaultWheel?.id);
  const wheel = wheels.find((item) => item.id === selected?.id);
  const driveCount = wheels.filter((item) => item.state === "driven").length;
  const device = workspace.packages.find((pkg) => packageKey(pkg) === selected?.packageKey);
  const joint = device?.mechanics?.kind === "part" ? device.mechanics.joint : undefined;
  const parent = assembly.nodes.find((node) => node.id === selected?.parent?.node);
  const correspondingWheel = wheels.find((item) => item.id === parent?.id) ?? wheels.find((item) => item.state === "driven" || item.state === "passive");
  const selectedName = wheel?.label ?? selected?.label ?? selected?.id ?? "底盘";
  const driven = wheel?.state === "driven";

  return (
    <div className="focused-scroll">
      <section className="focused-wrap focused-bench chassis-bench" aria-labelledby="chassis-heading">
        <div className="focused-bench__intro">
          <p className="focused-bench__kicker">爬坡车实验 <span>/</span> 底盘拼装</p>
          <h2 id="chassis-heading" ref={heading} tabIndex={-1}>哪些车轮负责驱动？</h2>
          <p>选一个车轮，切换驱动连接，再用这套底盘试车。</p>
        </div>

        <div className="focused-bench__scene" role="group" aria-label="可选择部件的底盘三维装配">
          <SandboxViewport3D workspace={workspace} assembly={assembly} commands={commands}
            mode={exploded ? "explode" : "build"} explodePct={exploded ? 40 : 0}
            selectedNodeId={selected?.id ?? ""} armedBlockId={null} subtreeOnly={false}
            showLeaders={exploded} showLabels={!exploded} showTipMarker={false} worldTargets={[]}
            fitRequestToken={0} interactionHint="拖动旋转 · 点选零件" onSelectNode={onSelectNode} onSnapBlock={() => {}} />
          <button type="button" className="focused-bench__explode" aria-pressed={exploded} onClick={() => setExploded(!exploded)}>
            <Layers2 size={14} /> {exploded ? "合拢装配" : "分解视图"}
          </button>
        </div>

        <div className="focused-bench__controls">
          <div className="focused-bench__heading">
            <h3>选择车轮</h3><span>{driveCount} 轮接入驱动</span>
          </div>
          <div className="focused-bench__choices chassis-bench__wheels" role="group" aria-label="选择车轮">
            {wheels.map((item) => (
              <button key={item.id} type="button" aria-pressed={item.id === selected?.id}
                aria-label={item.label} aria-description={wheelStateLabels[item.state]}
                disabled={item.state === "missing"} onClick={() => onSelectNode(item.id)}>
                <svg width="24" height="28" viewBox="0 0 24 28" aria-hidden="true">
                  <path d="M8 22V7l4-3 4 3v15zM4 7h16M4 21h16" fill="none" stroke="currentColor" strokeOpacity=".5" strokeWidth="1.5" />
                  {ROVER_WHEEL_POSITIONS.map((pos, i) => (
                    <rect key={pos.id} x={i % 2 ? 18 : 1} y={i < 2 ? 3 : 17} width="5" height="8" rx="1.5"
                      fill="currentColor" opacity={item.id === pos.id ? 1 : .3} />
                  ))}
                </svg>
                <span>{item.label}<small>{wheelStateLabels[item.state]}</small></span>
              </button>
            ))}
          </div>
          {wheel && (driven || wheel.state === "passive") ? (
            <div className="focused-bench__adjust">
              <div role="status">
                <strong>{selectedName} · {driven ? "驱动已接入" : "随动"}</strong>
                <p>{driven ? "试车时，这个车轮会接收轮速指令。" : "试车时，这个车轮可随地面接触被动转动。"}</p>
              </div>
              <button type="button" className="focused-bench__switch chassis-bench__switch" onClick={() => onSetWheelDrive(wheel.id, !driven)}>
                {driven ? "设为随动" : "接入驱动"}
              </button>
            </div>
          ) : (
            <div className="focused-bench__adjust">
              <div role="status">
                <strong>{selectedName}</strong>
                <p>{wheel ? "此车轮的关节配置可在完整编辑器中调整。" : "已在模型中选中，可展开查看装配参数。"}</p>
              </div>
              {correspondingWheel && <button type="button" className="focused-bench__switch chassis-bench__switch" onClick={() => onSelectNode(correspondingWheel.id)}>选{correspondingWheel.label}</button>}
            </div>
          )}
        </div>

        <div className="focused-bench__actions">
          <Button type="button" size="lg" className="focused-bench__run chassis-bench__run" onClick={onSimulate}>去试车 <ArrowRight size={16} /></Button>
          <button type="button" className="focused-bench__link" onClick={onOpenEditor}>完整拼装编辑器</button>
          {driveCount === 0 && (
            <p role="status" className="chassis-bench__warn">
              当前没有接入驱动轮，进入试车前建议至少为一只车轮接入驱动。
            </p>
          )}
        </div>

        <details className="focused-bench__details">
          <summary><SlidersHorizontal size={15} /> 装配参数与依据 <ChevronDown size={14} /></summary>
          <div className="focused-bench__evidence">
            <dl>
              <div><dt>当前零件</dt><dd>{selected?.label ?? selectedName}</dd></div>
              {parent && <div><dt>安装位置</dt><dd>{parent.label ?? parent.id} / {selected?.parent?.mount}</dd></div>}
              {device?.primitive?.shape === "cylinder" && <div><dt>直径 × 轴向长度</dt><dd>{device.primitive.radiusMm * 2} × {device.primitive.lengthMm} mm</dd></div>}
              {joint && <div><dt>连接方式</dt><dd>{joint.type === "hinge" ? "转动副" : joint.type === "slide" ? "移动副" : "固定连接"}</dd></div>}
            </dl>
            <p>驱动轮数按当前装配中独立接入轮速驱动的车轮统计。切为随动后，轮轴仍可旋转，求解器只对接入驱动的车轮施加轮速指令。</p>
          </div>
        </details>
      </section>
    </div>
  );
}
