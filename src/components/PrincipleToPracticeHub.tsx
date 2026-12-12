import { useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Blocks,
  Bot,
  Building2,
  Car,
  CheckCircle2,
  ChevronDown,
  Cog,
  Compass,
  Cpu,
  Fan,
  FolderOpen,
  Play,
  Plus,
  Rocket,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { UNIVERSAL_ARCHETYPES, type UniversalArchetypeId } from "@contracts/universal-archetypes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import RoverInclineLab from "./RoverInclineLab";
import ServoBacklashLab from "./ServoBacklashLab";
import "./PrincipleToPracticeHub.css";
import {
  LEARNING_TOPICS,
  type LearningTopicId,
  type ShowcaseTemplateId,
} from "@/lib/learning-topics";

type ShowcaseFilter = "all" | "aerospace" | "robotics" | "mechanism";

interface ShowcaseCardItem {
  readonly id: ShowcaseTemplateId;
  readonly cover: string;
  readonly group: Exclude<ShowcaseFilter, "all">;
  readonly title: string;
  readonly summary: string;
  readonly icon: LucideIcon;
}

const ARCHETYPE_META: Record<UniversalArchetypeId, Pick<ShowcaseCardItem, "icon" | "group" | "cover">> = {
  "reusable-tvc-rocket": { icon: Rocket, group: "aerospace", cover: "rocket" },
  "rescue-helicopter": { icon: Fan, group: "aerospace", cover: "helicopter" },
  "oriental-pearl-tower": { icon: Building2, group: "aerospace", cover: "tower" },
  "four-wheel-rover": { icon: Car, group: "robotics", cover: "rover" },
  "gripper-pick-arm": { icon: Bot, group: "robotics", cover: "arm" },
  "four-bar-linkage": { icon: Cog, group: "mechanism", cover: "linkage" },
  "spring-suspension-rig": { icon: Activity, group: "mechanism", cover: "spring" },
};

const SHOWCASE_ITEMS: readonly ShowcaseCardItem[] = [
  ...UNIVERSAL_ARCHETYPES.map((item) => ({
    id: item.id,
    title: item.title,
    summary: item.subtitle,
    ...ARCHETYPE_META[item.id],
  })),
  {
    id: "gantry-mill",
    cover: "mill",
    group: "mechanism",
    title: "龙门双立柱三轴数控铣床",
    summary: "对称双柱门架与滚珠丝杠三轴联动结构，兼顾高抗弯刚度与大工作台行程。",
    icon: Cpu,
  },
  {
    id: "pmsm-cutaway-drive",
    cover: "pmsm",
    group: "mechanism",
    title: "永磁同步伺服与丝杠解剖总成",
    summary: "硅钢叠片、6 相绕组、N42SH 磁瓦、抱闸、光学码盘与全闭环光栅尺完整拆解。",
    icon: Zap,
  },
];

const SHOWCASE_FILTERS: ReadonlyArray<{ id: ShowcaseFilter; label: string }> = [
  { id: "all", label: `全部 (${SHOWCASE_ITEMS.length})` },
  { id: "aerospace", label: "空天与地标" },
  { id: "robotics", label: "移动与机械臂" },
  { id: "mechanism", label: "机构与机床" },
];

const topicLabels = {
  rocket: "推力与转向",
  helicopter: "升力与反扭矩",
  pmsm: "背隙与定位误差",
};

export interface PrincipleToPracticeHubProps {
  visible: boolean;
  activeTopicId: LearningTopicId | null;
  savedMachines: ReadonlyArray<MechanicalAssembly>;
  onSelectTopic: (topicId: LearningTopicId | null) => void;
  onEnterDissect: (topicId: LearningTopicId, drivenWheels?: number) => void;
  onEnterGuidedBuild: (topicId: LearningTopicId) => void;
  onEnterVerify: (topicId: LearningTopicId, mode?: "mujoco" | "l3") => void;
  onStartBlank: () => void;
  onLoadShowcase: (id: ShowcaseTemplateId, targetStage: "build" | "simulate") => void;
  onOpenSaved: (assemblyId: string, targetStage: "build" | "simulate") => void;
  onDeleteSaved: (assemblyId: string) => void;
}

function RocketMicroLab({ onNext }: { onNext: () => void }) {
  const [impellerCoupled, setImpellerCoupled] = useState(true);
  const [omegaPump, setOmegaPump] = useState(18.5);
  const [tvcDeg, setTvcDeg] = useState(0);

  const massKg = 1.31;
  const weightN = massKg * 9.81;
  const thrustN = impellerCoupled ? Number((85 * (omegaPump / 18.5)).toFixed(1)) : 0;
  const twRatio = weightN > 0 ? thrustN / weightN : 0;
  const accelZ = (thrustN - weightN) / massKg;
  const pitchTorqueNm = thrustN * 0.22 * Math.sin((tvcDeg * Math.PI) / 180);

  const lifted = impellerCoupled && twRatio > 1.15;
  const statusKind: "pass" | "warn" = lifted ? "pass" : "warn";
  const verdictText = !impellerCoupled
    ? "未接入电泵叶轮：喷管无增压供流（质量流量 ṁ = 0），无论电机怎么转，喷管推力恒为 0 N，无法升空。"
    : twRatio <= 1.15
      ? "电机转速不足（T/W ≤ 1.15）：推力还不足以克服整箭重力，请调高无刷电机转速。"
      : Math.abs(tvcDeg) > 1
        ? `电泵推重比 T/W = ${twRatio.toFixed(2)} 顺利离台！TVC 喷管偏转 ${tvcDeg > 0 ? "+" : ""}${tvcDeg}° 产生 ${pitchTorqueNm.toFixed(2)} N·m 俯仰力矩实施程序转弯。`
        : `电泵增压供流生效，推重比 T/W = ${twRatio.toFixed(2)} > 1.2，推力大幅克服重力垂直拔地升空！`;

  const plumeLen = impellerCoupled ? Math.max(0, (thrustN / 85) * 44) : 0;
  const rocketYOffset = lifted ? Math.min(28, (twRatio - 1) * 6) : 0;

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
      {/* Left: Interactive Visual Diagram + 3 Controls */}
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">实时因果示意图：电机 → 离心叶轮 → 拉瓦尔喷管</span>
          <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${lifted ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>
            {lifted ? "离台升空" : "压在发射台"}
          </span>
        </div>

        <svg viewBox="0 0 420 210" className="engineering-grid h-48 w-full rounded-md border">
          {/* Ground launch pad */}
          <line x1="20" y1="186" x2="400" y2="186" stroke="#334155" strokeWidth="2" />
          <rect x="172" y="180" width="76" height="6" rx="2" fill="#475569" />

          {/* Rocket body */}
          <g transform={`translate(210, ${132 - rocketYOffset}) rotate(${tvcDeg * 0.45})`}>
            {/* Nose cone */}
            <polygon points="0,-78 -24,-44 24,-44" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.2" />
            {/* Tank */}
            <rect x="-24" y="-44" width="48" height="58" rx="3" fill="#cbd5e1" stroke="#64748b" strokeWidth="1.2" />
            <text x="0" y="-20" textAnchor="middle" fill="#0f172a" fontSize="8.5" fontWeight="600">贮箱</text>
            <text x="0" y="-8" textAnchor="middle" fill="#334155" fontSize="8">1.31 kg</text>

            {/* Pump & motor bay */}
            <rect
              x="-21"
              y="14"
              width="42"
              height="18"
              rx="2"
              fill={impellerCoupled ? "#0f766e" : "#334155"}
              stroke={impellerCoupled ? "#2dd4bf" : "#94a3b8"}
              strokeWidth="1.4"
            />
            <text x="0" y="26" textAnchor="middle" fill="#f8fafc" fontSize="8">
              {impellerCoupled ? "电机+叶轮" : "缺叶轮"}
            </text>

            {/* TVC Nozzle + Exhaust Plume */}
            <g transform={`translate(0, 32) rotate(${-tvcDeg * 1.4})`}>
              <polygon points="-7,0 7,0 13,16 -13,16" fill="#475569" stroke="#94a3b8" strokeWidth="1.2" />
              {plumeLen > 2 && (
                <polygon
                  points={`-10,16 10,16 0,${16 + plumeLen}`}
                  fill="url(#rocketPlumeGrad)"
                />
              )}
            </g>

            {/* Upward Thrust Arrow */}
            {thrustN > 1 && (
              <g>
                <line x1="-48" y1="26" x2="-48" y2={26 - Math.min(72, thrustN * 0.8)} stroke="#10b981" strokeWidth="3" />
                <polygon
                  points={`-53,${26 - Math.min(72, thrustN * 0.8)} -43,${26 - Math.min(72, thrustN * 0.8)} -48,${18 - Math.min(72, thrustN * 0.8)}`}
                  fill="#10b981"
                />
                <text x="-56" y="4" textAnchor="end" fill="#34d399" fontSize="10" fontWeight="600">
                  推力 F = {thrustN.toFixed(1)} N
                </text>
              </g>
            )}

            {/* Downward Gravity Arrow */}
            <g>
              <line x1="48" y1="-10" x2="48" y2="20" stroke="#f43f5e" strokeWidth="2.5" />
              <polygon points="43,20 53,20 48,28" fill="#f43f5e" />
              <text x="58" y="10" textAnchor="start" fill="#fb7185" fontSize="10" fontWeight="600">
                重力 M·g = {weightN.toFixed(1)} N
              </text>
            </g>
          </g>

          <defs>
            <linearGradient id="rocketPlumeGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fde047" />
              <stop offset="55%" stopColor="#fb923c" />
              <stop offset="100%" stopColor="#ef4444" stopOpacity="0.1" />
            </linearGradient>
          </defs>
        </svg>

        {/* Intuitive Controls */}
        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
            <div>
              <p className="font-medium text-foreground">电泵叶轮供流耦合</p>
              <p className="text-[11px] text-muted-foreground">试试关闭叶轮，看纯喷管为什么无法产生推力</p>
            </div>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant={!impellerCoupled ? "destructive" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setImpellerCoupled(false)}
              >
                未接叶轮
              </Button>
              <Button
                size="sm"
                variant={impellerCoupled ? "default" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setImpellerCoupled(true)}
              >
                已接电泵叶轮
              </Button>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
              <div className="flex justify-between">
                <span className="font-medium">无刷电机转速 ω_pump</span>
                <span className="mono text-primary">{omegaPump.toFixed(1)} rad/s</span>
              </div>
              <input
                type="range"
                aria-label="无刷电机转速"
                min={0}
                max={20}
                step={0.5}
                value={omegaPump}
                className="h-4 w-full accent-primary"
                onChange={(e) => setOmegaPump(Number(e.currentTarget.value))}
              />
            </label>

            <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
              <div className="flex justify-between">
                <span className="font-medium">TVC 伺服舵机摆角 δ</span>
                <span className="mono text-primary">{tvcDeg > 0 ? `+${tvcDeg}` : tvcDeg}°</span>
              </div>
              <input
                type="range"
                aria-label="TVC 伺服舵机摆角"
                min={-15}
                max={15}
                step={1}
                value={tvcDeg}
                className="h-4 w-full accent-primary"
                onChange={(e) => setTvcDeg(Number(e.currentTarget.value))}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Right: Verdict + Key Readouts + Next Step CTA */}
      <div className="surface flex flex-col justify-between gap-3 p-4 text-xs">
        <div className="space-y-3">
          <div
            className={`rounded-md border p-3 ${
              statusKind === "pass"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                : "border-amber-500/45 bg-amber-500/10 text-amber-100"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {statusKind === "pass" ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="size-4 shrink-0 text-amber-300" />
              )}
              <span>原理结论</span>
            </div>
            <p className="mt-1.5 leading-relaxed">{verdictText}</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">耦合推力 F</div>
              <div className="mono mt-0.5 text-sm font-bold text-foreground">{thrustN.toFixed(1)} N</div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">有效推重比 T/W</div>
              <div className={`mono mt-0.5 text-sm font-bold ${twRatio > 1.15 ? "text-emerald-300" : "text-amber-300"}`}>
                {twRatio.toFixed(2)}
              </div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">垂直加速度 a_z</div>
              <div className="mono mt-0.5 text-sm font-bold text-sky-300">
                {accelZ >= 0 ? "+" : ""}{accelZ.toFixed(1)} m/s²
              </div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">姿态俯仰力矩</div>
              <div className="mono mt-0.5 text-sm font-bold text-foreground">{pitchTorqueNm.toFixed(2)} N·m</div>
            </div>
          </div>

          <details className="rounded-md border bg-background/50 px-2.5 py-2">
            <summary className="cursor-pointer select-none text-[11px] text-muted-foreground hover:text-foreground">
              查看背后数学控制方程
            </summary>
            <p className="mono mt-1.5 break-words rounded bg-background/80 p-2 text-[11px] text-sky-300">
              ω_pump → ṁ = ṁ_max·|ω_pump|/ω₀ ⇒ F = ṁ·v_e ； M z̈ = F cos δ - M g ； I_y θ̈ = F·L_z sin δ
            </p>
          </details>
        </div>

        <Button size="sm" className="h-9 w-full text-xs" onClick={onNext}>
          懂原理了，去 ② 透视拆真机 <ArrowRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function HelicopterMicroLab({ onNext }: { onNext: () => void }) {
  const [counterCoupled, setCounterCoupled] = useState(true);
  const [omegaRotor, setOmegaRotor] = useState(22);

  const massKg = 1.65;
  const weightN = massKg * 9.81;
  const kLift = 0.042;
  const kDrag = 0.0045;
  const liftN = (counterCoupled ? 2 : 1) * kLift * omegaRotor * omegaRotor;
  const dragTorque1 = kDrag * omegaRotor * omegaRotor;
  const netYawTorque = counterCoupled ? 0 : dragTorque1;
  const twRatio = liftN / weightN;

  const stableClimb = counterCoupled && twRatio > 1.15;
  const verdictText = !counterCoupled && omegaRotor > 4
    ? `单旋翼会产生 ${netYawTorque.toFixed(2)} N·m 未抵消偏航反扭，机身会立刻朝相反方向猛烈自旋失控！`
    : twRatio <= 1.15
      ? "气动升力与转速平方 ω² 成正比，当前转速下总升力小于重力，请拉高电机转速。"
      : `上下共轴无刷电机严格反向等速转动（ratio = -1）：净偏航反扭归零，推重比 T/W = ${twRatio.toFixed(2)} 稳稳垂直拉升！`;

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">实时因果示意图：双旋翼气动升力 (∝ ω²) 与反扭抵消</span>
          <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${stableClimb ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>
            {!counterCoupled && omegaRotor > 4 ? "偏航失控自旋" : stableClimb ? "反扭归零 · 稳态爬升" : "升力不足"}
          </span>
        </div>

        <svg viewBox="0 0 420 210" className="engineering-grid h-48 w-full rounded-md border">
          <line x1="20" y1="186" x2="400" y2="186" stroke="#334155" strokeWidth="2" />
          <g transform={`translate(210, ${138 - (stableClimb ? 26 : 0)})`}>
            {/* Fuselage */}
            <rect x="-32" y="-12" width="64" height="30" rx="12" fill="#cbd5e1" stroke="#64748b" strokeWidth="1.3" />
            <text x="0" y="7" textAnchor="middle" fill="#0f172a" fontSize="9" fontWeight="600">
              {!counterCoupled && omegaRotor > 4 ? "机身猛烈自旋!" : "机身稳态"}
            </text>
            {/* Mast */}
            <rect x="-4" y="-56" width="8" height="44" fill="#475569" />
            {/* Lower rotor */}
            <rect x="-78" y="-34" width="156" height="6" rx="3" fill="#38bdf8" />
            <text x="86" y="-29" fill="#38bdf8" fontSize="9">下桨 (+ω)</text>
            {/* Upper counter-rotor */}
            {counterCoupled && (
              <>
                <rect x="-72" y="-54" width="144" height="6" rx="3" fill="#34d399" />
                <text x="80" y="-49" fill="#34d399" fontSize="9">上桨 (-ω)</text>
              </>
            )}
            {/* Yaw torque indicator */}
            {!counterCoupled && omegaRotor > 4 && (
              <path d="M -48,26 A 54,18 0 1,0 48,26" fill="none" stroke="#f43f5e" strokeWidth="2.5" strokeDasharray="5 3" />
            )}
            {/* Lift vector */}
            {liftN > 2 && (
              <g>
                <line x1="-108" y1="14" x2="-108" y2={14 - Math.min(68, liftN * 1.4)} stroke="#10b981" strokeWidth="3" />
                <polygon
                  points={`-113,${14 - Math.min(68, liftN * 1.4)} -103,${14 - Math.min(68, liftN * 1.4)} -108,${6 - Math.min(68, liftN * 1.4)}`}
                  fill="#10b981"
                />
                <text x="-116" y="-12" textAnchor="end" fill="#34d399" fontSize="10" fontWeight="600">
                  升力 {liftN.toFixed(1)} N
                </text>
              </g>
            )}
          </g>
        </svg>

        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
            <div>
              <p className="font-medium text-foreground">上旋翼反向耦合（ratio = -1）</p>
              <p className="text-[11px] text-muted-foreground">对比单旋翼与共轴双反转的偏航稳定性</p>
            </div>
            <div className="flex gap-1">
              <Button size="sm" variant={!counterCoupled ? "destructive" : "outline"} className="h-7 px-2.5 text-xs" onClick={() => setCounterCoupled(false)}>
                单旋翼
              </Button>
              <Button size="sm" variant={counterCoupled ? "default" : "outline"} className="h-7 px-2.5 text-xs" onClick={() => setCounterCoupled(true)}>
                共轴反转
              </Button>
            </div>
          </div>

          <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
            <div className="flex justify-between">
              <span className="font-medium">旋翼无刷电机转速 ω</span>
              <span className="mono text-primary">{omegaRotor.toFixed(0)} rad/s</span>
            </div>
            <input
              type="range"
              aria-label="旋翼无刷电机转速"
              min={0}
              max={28}
              step={1}
              value={omegaRotor}
              className="h-4 w-full accent-primary"
              onChange={(e) => setOmegaRotor(Number(e.currentTarget.value))}
            />
          </label>
        </div>
      </div>

      <div className="surface flex flex-col justify-between gap-3 p-4 text-xs">
        <div className="space-y-3">
          <div className={`rounded-md border p-3 ${stableClimb ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100" : "border-amber-500/45 bg-amber-500/10 text-amber-100"}`}>
            <div className="flex items-center gap-1.5 font-semibold">
              {stableClimb ? <CheckCircle2 className="size-4 text-emerald-400" /> : <AlertTriangle className="size-4 text-amber-300" />}
              <span>原理结论</span>
            </div>
            <p className="mt-1.5 leading-relaxed">{verdictText}</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">气动总升力</div>
              <div className="mono mt-0.5 text-sm font-bold text-foreground">{liftN.toFixed(1)} N</div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">推重比 T/W</div>
              <div className={`mono mt-0.5 text-sm font-bold ${twRatio > 1.15 ? "text-emerald-300" : "text-amber-300"}`}>{twRatio.toFixed(2)}</div>
            </div>
            <div className="col-span-2 rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">净偏航反扭矩 Στ_drag</div>
              <div className={`mono mt-0.5 text-sm font-bold ${netYawTorque === 0 ? "text-emerald-300" : "text-rose-300"}`}>
                {netYawTorque === 0 ? "0.00 N·m（精确抵消）" : `${netYawTorque.toFixed(2)} N·m（机身自旋）`}
              </div>
            </div>
          </div>

          <details className="rounded-md border bg-background/50 px-2.5 py-2">
            <summary className="cursor-pointer select-none text-[11px] text-muted-foreground hover:text-foreground">
              查看背后数学控制方程
            </summary>
            <p className="mono mt-1.5 break-words rounded bg-background/80 p-2 text-[11px] text-sky-300">
              F_lift = k_F ω² ； q₂ = -q₁ ⇒ τ_drag,1 + τ_drag,2 = -k_M ω₁² + k_M (-ω₁)² = 0
            </p>
          </details>
        </div>

        <Button size="sm" className="h-9 w-full text-xs" onClick={onNext}>
          懂原理了，去 ② 透视拆真机 <ArrowRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

export default function PrincipleToPracticeHub({
  visible,
  activeTopicId,
  savedMachines,
  onSelectTopic,
  onEnterDissect,
  onEnterGuidedBuild,
  onEnterVerify,
  onStartBlank,
  onLoadShowcase,
  onOpenSaved,
  onDeleteSaved,
}: PrincipleToPracticeHubProps) {
  const [collection, setCollection] = useState<"home" | "showcase" | "saved">("home");
  const [filter, setFilter] = useState<ShowcaseFilter>("all");
  const activeTopic = LEARNING_TOPICS.find((topic) => topic.id === activeTopicId);
  const screen = activeTopicId ?? collection;
  const scrollArea = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const previousScreen = useRef(screen);

  useLayoutEffect(() => {
    if (!visible) return;
    const from = previousScreen.current;
    previousScreen.current = screen;
    if (from === screen) return;
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
    if (screen === "home") {
      const trigger = document.getElementById(`studio-open-${from}`);
      (trigger ?? scrollArea.current)?.focus();
    } else {
      backButton.current?.focus({ preventScroll: true });
    }
  }, [screen, visible]);

  function backToExperiments() {
    if (activeTopic) onSelectTopic(null);
    setCollection("home");
  }

  const isFeatured = screen === "home" || screen === "rover";
  return (
    <div ref={scrollArea} hidden={!visible} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus:outline-none">
      <div className="studio-labs">
        {screen !== "home" && (
          <div className="mb-5 flex items-center justify-between gap-3">
            <button ref={backButton} type="button" onClick={backToExperiments} className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-4" /> 返回实验室
            </button>
            {activeTopic && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">实验步骤 <ChevronDown className="size-3.5" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onEnterDissect(activeTopic.id)}>拆看结构</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onEnterGuidedBuild(activeTopic.id)}>动手拼装</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onEnterVerify(activeTopic.id)}>运行仿真</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}

        <div hidden={!isFeatured}>
          <RoverInclineLab onNext={(drivenWheels) => onEnterDissect("rover", drivenWheels)} />
        </div>

        {screen === "home" && (
          <section aria-labelledby="more-experiments" className="studio-experiments">
            <div className="studio-labs__section-head">
              <h2 id="more-experiments">更多实验</h2>
              <div className="studio-labs__links">
                <button id="studio-open-showcase" type="button" onClick={() => setCollection("showcase")}>
                  <Blocks size={16} /> 样机库
                </button>
                {savedMachines.length > 0 && (
                  <button id="studio-open-saved" type="button" onClick={() => setCollection("saved")}>
                    <FolderOpen size={16} /> 我的作品
                  </button>
                )}
                <button type="button" onClick={onStartBlank}>
                  <Plus size={17} /> 空白画布
                </button>
              </div>
            </div>
            <div className="studio-experiments__grid">
              {LEARNING_TOPICS.map((topic) => topic.id !== "rover" && (
                <button key={topic.id} id={`studio-open-${topic.id}`} type="button" aria-label={topic.title} onClick={() => onSelectTopic(topic.id)}
                  className="studio-experiment">
                  <img src={`${import.meta.env.BASE_URL}studio/${topic.id}.webp`} alt="" />
                  <span className="studio-experiment__topic"><topic.icon size={16} />{topicLabels[topic.id]}</span>
                  <span className="studio-experiment__title">{topic.title}</span>
                  <span className="studio-experiment__open"><ArrowUpRight size={19} /></span>
                </button>
              ))}
            </div>
          </section>
        )}

        {activeTopic?.id === "pmsm" && <ServoBacklashLab onNext={() => onEnterDissect("pmsm")} />}

        {activeTopic && activeTopic.id !== "rover" && activeTopic.id !== "pmsm" && (
          <section aria-labelledby="topic-title" className="studio-labs__topic">
            <header>
              <img src={`${import.meta.env.BASE_URL}studio/${activeTopic.id}.webp`} alt="" />
              <h2 id="topic-title">{activeTopic.title}</h2>
              <p>{activeTopic.question}</p>
            </header>
            {activeTopic.id === "rocket" && <RocketMicroLab onNext={() => onEnterDissect("rocket")} />}
            {activeTopic.id === "helicopter" && <HelicopterMicroLab onNext={() => onEnterDissect("helicopter")} />}
          </section>
        )}

        {screen === "showcase" && (
          <section aria-labelledby="showcase-heading">
            <h2 id="showcase-heading" className="flex items-center gap-3 text-3xl font-semibold"><Compass className="text-primary" />样机库</h2>
            <div role="group" aria-label="按类别筛选样机" className="my-5 grid grid-cols-2 gap-1.5 sm:flex">
              {SHOWCASE_FILTERS.map((f) => (
                <Button key={f.id} size="sm" variant={filter === f.id ? "secondary" : "ghost"} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label}
                </Button>
              ))}
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {SHOWCASE_ITEMS.filter((item) => filter === "all" || item.group === filter).map((item) => (
                <article key={item.id} className="surface flex min-w-0 flex-col overflow-hidden">
                  <img src={`${import.meta.env.BASE_URL}studio/${item.cover}.webp`} alt="" className="aspect-[2.1] w-full object-cover" loading="lazy" />
                  <div className="flex flex-1 flex-col p-5">
                    <h3 className="flex items-start gap-2 text-base font-semibold"><item.icon className="mt-0.5 size-[18px] shrink-0 text-primary" />{item.title}</h3>
                    <p className="mb-5 mt-2 flex-1 text-[13px] leading-relaxed text-muted-foreground">{item.summary}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => onLoadShowcase(item.id, "build")}><Blocks /> 拆解改装</Button>
                      <Button size="sm" variant="ghost" onClick={() => onLoadShowcase(item.id, "simulate")}><Play /> 运行仿真</Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {screen === "saved" && (
          <section aria-labelledby="saved-machines-heading">
            <h2 id="saved-machines-heading" className="mb-5 text-2xl font-semibold tracking-tight">我的作品</h2>
            {savedMachines.length === 0 && <p className="text-sm text-muted-foreground">本机暂无已保存的作品。</p>}
            {savedMachines.map((machine) => (
              <div key={machine.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold">{machine.name}</h3>
                  <p className="text-xs text-muted-foreground">{machine.nodes.length} 个零件</p>
                </div>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="secondary" onClick={() => onOpenSaved(machine.id, "build")}><Blocks /> 拼装</Button>
                  <Button size="sm" variant="ghost" onClick={() => onOpenSaved(machine.id, "simulate")}><Play /> 仿真</Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`删除 ${machine.name}`} onClick={() => onDeleteSaved(machine.id)}><Trash2 /></Button>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
