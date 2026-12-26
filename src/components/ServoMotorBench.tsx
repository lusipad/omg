import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Layers2, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { Button } from "@/components/ui/button";
import {
  CUTAWAY_NODE_BY_ROLE,
  DEFAULT_PMSM_SELECTION,
  EDU_CNC_X_AXIS_SPEC,
  resolvePmsmFeedAxis,
  roleForCutawayNode,
  togglePmsmPart,
  type PmsmPartRole,
  type PmsmPartSelection,
} from "@/lib/pmsm-feed-journey";
import SandboxViewport3D from "./SandboxViewport3D";
import "./FocusedBench.css";
import "./ServoMotorBench.css";

interface ServoMotorBenchProps {
  workspace: TwinWorkspace;
  assembly: MechanicalAssembly;
  commands: Record<string, number>;
  selectedNodeId: string;
  selection: PmsmPartSelection;
  workbenchBusy?: boolean;
  onSelectNode: (id: string) => void;
  onChangeSelection: (next: PmsmPartSelection) => void;
  onSimulate: () => void;
  onBuildAxis: () => void;
  onOpenEditor: () => void;
  onOpenWorkbench: () => void;
}

export default function ServoMotorBench({
  workspace,
  assembly,
  commands,
  selectedNodeId,
  selection,
  workbenchBusy = false,
  onSelectNode,
  onChangeSelection,
  onSimulate,
  onBuildAxis,
  onOpenEditor,
  onOpenWorkbench,
}: ServoMotorBenchProps) {
  const [exploded, setExploded] = useState(false);
  const [activeRole, setActiveRole] = useState<PmsmPartRole>(() => roleForCutawayNode(selectedNodeId) ?? "rotor");
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  const resolved = useMemo(() => resolvePmsmFeedAxis(selection), [selection]);
  const qInductanceMh = resolved.parameters.qInductanceH * 1000;
  const rotorInertiaE5 = resolved.parameters.rotorInertiaKgM2 * 1e5;
  const tableInertiaE5 = resolved.tableReflectedInertiaKgM2 * 1e5;
  const totalInertiaE5 = resolved.totalInertiaKgM2 * 1e5;
  const bearingViscousE4 = resolved.parameters.bearingViscousNmS * 1e4;
  const totalViscousE4 = resolved.totalBearingViscousNmS * 1e4;

  const partCards: ReadonlyArray<{
    role: PmsmPartRole;
    title: string;
    badge: string;
    heading: string;
    detail: string;
    switchLabel: string;
  }> = [
    {
      role: "stator",
      title: "定子绕组",
      badge: `${selection.stator} · ${qInductanceMh.toFixed(0)} mH`,
      heading: `${selection.stator} · q 轴电感 ${qInductanceMh.toFixed(0)} mH`,
      detail:
        selection.stator === "S40-STD"
          ? `每相电阻 2 Ω，电气时间常数 ${resolved.electricalTauMs.toFixed(2)} ms，q 轴电流响应较快。`
          : `q 轴电感增至 3 倍（电气时间常数 ${resolved.electricalTauMs.toFixed(2)} ms），相同母线电压下电流升降变缓。`,
      switchLabel: selection.stator === "S40-STD" ? "换高感 S40-HL" : "换标准 S40-STD",
    },
    {
      role: "rotor",
      title: "永磁转子",
      badge: `${selection.rotor} · ${rotorInertiaE5.toFixed(1)}e-5`,
      heading: `${selection.rotor} · 转动惯量 ${rotorInertiaE5.toFixed(1)}×10⁻⁵ kg·m²`,
      detail:
        selection.rotor === "R40-STD"
          ? `转子自身占整轴折算总惯量的 ${resolved.rotorInertiaSharePct.toFixed(1)}%（5 kg 滑台经 5 mm 丝杠仅折算 ${tableInertiaE5.toFixed(2)}×10⁻⁵）。`
          : `转子惯量增至 3 倍（占总惯量 ${resolved.rotorInertiaSharePct.toFixed(1)}%），加速与反向制动惯性显著上升。`,
      switchLabel: selection.rotor === "R40-STD" ? "换重转子 R40-HI" : "换标准 R40-STD",
    },
    {
      role: "bearing",
      title: "支承轴承 × 2",
      badge: `${selection.bearing} · ${bearingViscousE4.toFixed(1)}e-4`,
      heading: `${selection.bearing} × 2 · 合计粘滞 ${totalViscousE4.toFixed(1)}×10⁻⁴ N·m·s/rad`,
      detail:
        selection.bearing === "B08-STD"
          ? "两只标准深沟球轴承粘滞阻力较小，高速旋转段电磁转矩主要用于驱动惯量。"
          : "单只粘滞阻尼增至 3 倍，高速旋转时摩擦阻力矩增大，消耗更多有效驱动电流。",
      switchLabel: selection.bearing === "B08-STD" ? "换高阻尼 B08-HI" : "换标准 B08-STD",
    },
  ];

  const currentCard = partCards.find((item) => item.role === activeRole) ?? partCards[1]!;
  const effectiveNodeId = selectedNodeId || CUTAWAY_NODE_BY_ROLE[activeRole];

  function selectRole(role: PmsmPartRole) {
    setActiveRole(role);
    onSelectNode(CUTAWAY_NODE_BY_ROLE[role]);
  }

  function handleViewportSelect(nodeId: string) {
    onSelectNode(nodeId);
    const mapped = roleForCutawayNode(nodeId);
    if (mapped) setActiveRole(mapped);
  }

  return (
    <div className="focused-scroll">
      <section className="focused-wrap focused-bench servo-bench" aria-labelledby="servo-bench-heading">
        <div className="focused-bench__intro">
          <p className="focused-bench__kicker">
            伺服进给实验 <span>/</span> 电机选件装轴
          </p>
          <h2 id="servo-bench-heading" ref={heading} tabIndex={-1}>
            换哪件内部零件来试轴？
          </h2>
          <p>
            从定子、转子和一对轴承组出 EDU-FRAME-40 伺服电机，装入 {EDU_CNC_X_AXIS_SPEC.leadMmPerRev} mm/rev 丝杠轴（移动质量{" "}
            {EDU_CNC_X_AXIS_SPEC.tableMassKg} kg）。
          </p>
        </div>

        <div className="focused-bench__scene" role="group" aria-label="可透视点选的伺服与丝杠三维解剖模型">
          <SandboxViewport3D
            workspace={workspace}
            assembly={assembly}
            commands={commands}
            mode={exploded ? "explode" : "build"}
            explodePct={exploded ? 36 : 0}
            xrayMode
            selectedNodeId={effectiveNodeId}
            armedBlockId={null}
            subtreeOnly={false}
            showLeaders={exploded}
            showLabels={!exploded}
            showTipMarker={false}
            worldTargets={[]}
            fitRequestToken={0}
            interactionHint="外壳已半透明 · 拖动旋转或点选内部定转子与轴承"
            onSelectNode={handleViewportSelect}
            onSnapBlock={() => {}}
          />
          <button
            type="button"
            className="focused-bench__explode"
            aria-pressed={exploded}
            onClick={() => setExploded((v) => !v)}
          >
            <Layers2 size={14} /> {exploded ? "合拢装配" : "分解视图"}
          </button>
        </div>

        <div className="focused-bench__controls">
          <div className="focused-bench__heading">
            <h3>选择电机部件</h3>
            <div className="flex flex-wrap items-center gap-2">
              <span>整轴总惯量 {totalInertiaE5.toFixed(2)}×10⁻⁵ kg·m²</span>
              {(selection.stator !== DEFAULT_PMSM_SELECTION.stator ||
                selection.rotor !== DEFAULT_PMSM_SELECTION.rotor ||
                selection.bearing !== DEFAULT_PMSM_SELECTION.bearing) && (
                <button
                  type="button"
                  onClick={() => onChangeSelection(DEFAULT_PMSM_SELECTION)}
                  className="inline-flex items-center gap-1 rounded border border-input px-2 py-0.5 text-[11px] text-muted-foreground hover:border-foreground/50 hover:text-foreground"
                >
                  <RotateCcw size={11} aria-hidden="true" /> 恢复标准件
                </button>
              )}
            </div>
          </div>
          <div className="focused-bench__choices servo-bench__parts" role="group" aria-label="选择电机部件">
            {partCards.map((item) => (
              <button
                key={item.role}
                type="button"
                aria-pressed={item.role === activeRole}
                onClick={() => selectRole(item.role)}
              >
                {item.title}
                <small>{item.badge}</small>
              </button>
            ))}
          </div>
          <div className="focused-bench__adjust">
            <div role="status">
              <strong>{currentCard.heading}</strong>
              <p>{currentCard.detail}</p>
            </div>
            <button
              type="button"
              className="focused-bench__switch"
              onClick={() => onChangeSelection(togglePmsmPart(selection, currentCard.role))}
            >
              {currentCard.switchLabel}
            </button>
          </div>
        </div>

        <div className="focused-bench__actions">
          <Button type="button" variant="outline" onClick={onBuildAxis}>用当前电机搭直线轴</Button>
          <Button type="button" size="lg" className="focused-bench__run" onClick={onSimulate}>
            去跑阶跃响应 <ArrowRight size={16} />
          </Button>
          <button type="button" className="focused-bench__link" onClick={onOpenEditor}>
            完整三维解剖台
          </button>
          <button
            type="button"
            className="focused-bench__link"
            disabled={workbenchBusy}
            onClick={onOpenWorkbench}
          >
            {workbenchBusy ? "正在装入 CNC-A…" : "装入 CNC-A 专业工作台"}
          </button>
        </div>

        <details className="focused-bench__details">
          <summary>
            <SlidersHorizontal size={15} /> 装机参数、配合校验与依据 <ChevronDown size={14} />
          </summary>
          <div className="focused-bench__evidence">
            <dl>
              <div>
                <dt>自组电机修订</dt>
                <dd>
                  {resolved.motorPackage.model} @ {resolved.revisionTag}
                </dd>
              </div>
              <div>
                <dt>机座配合与径向气隙</dt>
                <dd>
                  {EDU_CNC_X_AXIS_SPEC.fit} · (24 − 23)/2 = {resolved.airgapMm.toFixed(1)} mm
                </dd>
              </div>
              <div>
                <dt>极对数 / 轴承安装轴颈</dt>
                <dd>{resolved.parameters.polePairs} 对极 · Ø8 mm</dd>
              </div>
              <div>
                <dt>永磁磁链 ψ 与转矩常数 Kt</dt>
                <dd>
                  {(resolved.fluxLinkageWb * 1000).toFixed(1)} mWb · {resolved.ktNmPerA.toFixed(3)} N·m/A
                </dd>
              </div>
              <div>
                <dt>转子惯量 + 5 kg 滑台折算惯量</dt>
                <dd>
                  {rotorInertiaE5.toFixed(2)} + {tableInertiaE5.toFixed(2)} = {totalInertiaE5.toFixed(2)} ×10⁻⁵ kg·m²
                </dd>
              </div>
              <div>
                <dt>峰值电流上限 / 峰值电磁转矩</dt>
                <dd>
                  {resolved.parameters.windingCurrentLimitA} A · {resolved.peakTorqueNm.toFixed(2)} N·m
                </dd>
              </div>
            </dl>
            <p>
              电机包由所选定子、转子与两只同修订轴承按 <code>GouyuanMotor.PMServoMotor 1.0.0</code> 组装并校验接口，不覆写原件额定值。5 mm/rev
              细导程将 5 kg 移动质量折算到电机轴端后仅为 {tableInertiaE5.toFixed(2)}×10⁻⁵ kg·m²，因此微观转子惯量的变化会直接主导整根进给轴的瞬态快慢。
            </p>
          </div>
        </details>
      </section>
    </div>
  );
}
