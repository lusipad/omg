import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Blocks,
  Bot,
  Building2,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cog,
  Compass,
  Cpu,
  Eye,
  Fan,
  Play,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { UNIVERSAL_ARCHETYPES, type UniversalArchetypeId } from "@contracts/universal-archetypes";
import { Button } from "@/components/ui/button";
import {
  LEARNING_TOPICS,
  type LearningTopicId,
  type ShowcaseTemplateId,
} from "@/lib/learning-topics";

type ShowcaseFilter = "all" | "aerospace" | "robotics" | "mechanism";

interface ShowcaseCardItem {
  readonly id: ShowcaseTemplateId;
  readonly group: Exclude<ShowcaseFilter, "all">;
  readonly badge: string;
  readonly domain: string;
  readonly title: string;
  readonly summary: string;
  readonly icon: LucideIcon;
}

const ARCHETYPE_ICON: Record<UniversalArchetypeId, { icon: LucideIcon; group: Exclude<ShowcaseFilter, "all"> }> = {
  "reusable-tvc-rocket": { icon: Rocket, group: "aerospace" },
  "rescue-helicopter": { icon: Fan, group: "aerospace" },
  "oriental-pearl-tower": { icon: Building2, group: "aerospace" },
  "four-wheel-rover": { icon: Car, group: "robotics" },
  "gripper-pick-arm": { icon: Bot, group: "robotics" },
  "four-bar-linkage": { icon: Cog, group: "mechanism" },
  "spring-suspension-rig": { icon: Activity, group: "mechanism" },
};

const SHOWCASE_ITEMS: readonly ShowcaseCardItem[] = [
  ...UNIVERSAL_ARCHETYPES.map((item) => {
    const meta = ARCHETYPE_ICON[item.id];
    return {
      id: item.id,
      group: meta.group,
      badge: item.badge,
      domain: item.category === "flagship" ? "空天 / 地标" : "典型机构",
      title: item.title,
      summary: item.subtitle,
      icon: meta.icon,
    };
  }),
  {
    id: "gantry-mill",
    group: "mechanism",
    badge: "数控机床",
    domain: "精密加工",
    title: "龙门双立柱三轴数控铣床",
    summary: "对称双柱门架与滚珠丝杠三轴联动结构，兼顾高抗弯刚度与大工作台行程。",
    icon: Cpu,
  },
  {
    id: "pmsm-cutaway-drive",
    group: "mechanism",
    badge: "内部解剖",
    domain: "伺服传动",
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

export interface PrincipleToPracticeHubProps {
  activeTopicId: LearningTopicId | null;
  savedMachines: ReadonlyArray<MechanicalAssembly>;
  onSelectTopic: (topicId: LearningTopicId | null) => void;
  onEnterDissect: (topicId: LearningTopicId) => void;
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

        <svg viewBox="0 0 420 210" className="h-48 w-full rounded-md border bg-[#0a1311]">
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

        <svg viewBox="0 0 420 210" className="h-48 w-full rounded-md border bg-[#0a1311]">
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

function RoverMicroLab({ onNext }: { onNext: () => void }) {
  const [driveWheels, setDriveWheels] = useState<0 | 2 | 4>(4);
  const [slopeDeg, setSlopeDeg] = useState(10);
  const [mu, setMu] = useState(1.35);

  const massKg = 2.42;
  const weightN = massKg * 9.81;
  const slopeRad = (slopeDeg * Math.PI) / 180;
  const slopeDemandN = weightN * Math.sin(slopeRad);
  const normalN = weightN * Math.cos(slopeRad);
  const frac = driveWheels === 4 ? 1 : driveWheels === 2 ? 0.5 : 0;
  const maxFrictionN = mu * normalN * frac;
  const motorForceCapN = driveWheels * (0.28 / 0.042);
  const effectiveDriveN = Math.min(maxFrictionN, motorForceCapN);
  const maxSlopeDeg = driveWheels === 0 ? 0 : (Math.atan(mu * frac) * 180) / Math.PI;

  const canClimb = driveWheels > 0 && effectiveDriveN > slopeDemandN * 1.05;
  const verdictText = driveWheels === 0
    ? "纯橡胶轮胎未连接轮毂电机（0 驱）：切向驱动力为 0 N，车体会在斜坡上直接溜车滑下。"
    : !canClimb
      ? `下滑分力 (${slopeDemandN.toFixed(1)} N) 已逼近或超过可用牵引力 (${effectiveDriveN.toFixed(1)} N)，轮胎会打滑停滞！`
      : `${driveWheels} 轮电驱搭配摩擦系数 μ=${mu.toFixed(2)}，提供 ${effectiveDriveN.toFixed(1)} N 有效牵引力，无滑移稳稳爬上 ${slopeDeg}° 坡道！`;

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">实时因果示意图：斜坡下滑力 vs 库仑摩擦牵引锥</span>
          <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${canClimb ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>
            {canClimb ? "稳健爬坡" : "打滑 / 溜车"}
          </span>
        </div>

        <svg viewBox="0 0 420 210" className="h-48 w-full rounded-md border bg-[#0a1311]">
          <g transform={`translate(210, 146) rotate(${-slopeDeg})`}>
            {/* Ramp surface */}
            <line x1="-185" y1="18" x2="185" y2="18" stroke="#64748b" strokeWidth="3" />
            {/* Rover chassis */}
            <rect x="-46" y="-22" width="92" height="24" rx="5" fill="#cbd5e1" stroke="#475569" strokeWidth="1.4" />
            <circle cx="-28" cy="8" r="10" fill={driveWheels === 4 ? "#10b981" : "#475569"} stroke="#e2e8f0" strokeWidth="1.5" />
            <circle cx="28" cy="8" r="10" fill={driveWheels >= 2 ? "#10b981" : "#475569"} stroke="#e2e8f0" strokeWidth="1.5" />
            <text x="0" y="-7" textAnchor="middle" fill="#0f172a" fontSize="9" fontWeight="600">{driveWheels} 轮电驱</text>

            {/* Drive arrow up-slope */}
            {effectiveDriveN > 0.5 && (
              <g>
                <line x1="48" y1="-8" x2={48 + Math.min(90, effectiveDriveN * 3)} y2="-8" stroke="#10b981" strokeWidth="3" />
                <text x="54" y="-16" fill="#34d399" fontSize="9" fontWeight="600">牵引 {effectiveDriveN.toFixed(1)} N</text>
              </g>
            )}
            {/* Slope gravity drag arrow down-slope */}
            {slopeDemandN > 0.5 && (
              <g>
                <line x1="-48" y1="-8" x2={-48 - Math.min(90, slopeDemandN * 3)} y2="-8" stroke="#f43f5e" strokeWidth="3" />
                <text x="-54" y="-16" textAnchor="end" fill="#fb7185" fontSize="9" fontWeight="600">下滑 {slopeDemandN.toFixed(1)} N</text>
              </g>
            )}
          </g>
          <text x="20" y="24" fill="#94a3b8" fontSize="10">当前坡度 α = {slopeDeg}° · 摩擦极限角 α_max = {maxSlopeDeg.toFixed(0)}°</text>
        </svg>

        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
            <span className="font-medium text-foreground">轮毂驱动电机配置</span>
            <div className="flex gap-1">
              {([0, 2, 4] as const).map((cnt) => (
                <Button
                  key={cnt}
                  size="sm"
                  variant={driveWheels === cnt ? "default" : "outline"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setDriveWheels(cnt)}
                >
                  {cnt === 0 ? "0驱 (纯胶胎)" : `${cnt} 轮电驱`}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
              <div className="flex justify-between">
                <span className="font-medium">斜坡坡度 α</span>
                <span className="mono text-primary">{slopeDeg}°</span>
              </div>
              <input
                type="range"
                aria-label="斜坡坡度"
                min={0}
                max={35}
                step={1}
                value={slopeDeg}
                className="h-4 w-full accent-primary"
                onChange={(e) => setSlopeDeg(Number(e.currentTarget.value))}
              />
            </label>

            <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
              <div className="flex justify-between">
                <span className="font-medium">轮胎静摩擦系数 μ</span>
                <span className="mono text-primary">{mu.toFixed(2)}</span>
              </div>
              <input
                type="range"
                aria-label="轮胎静摩擦系数"
                min={0.2}
                max={1.35}
                step={0.05}
                value={mu}
                className="h-4 w-full accent-primary"
                onChange={(e) => setMu(Number(e.currentTarget.value))}
              />
            </label>
          </div>
        </div>
      </div>

      <div className="surface flex flex-col justify-between gap-3 p-4 text-xs">
        <div className="space-y-3">
          <div className={`rounded-md border p-3 ${canClimb ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100" : "border-amber-500/45 bg-amber-500/10 text-amber-100"}`}>
            <div className="flex items-center gap-1.5 font-semibold">
              {canClimb ? <CheckCircle2 className="size-4 text-emerald-400" /> : <AlertTriangle className="size-4 text-amber-300" />}
              <span>原理结论</span>
            </div>
            <p className="mt-1.5 leading-relaxed">{verdictText}</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">坡道下滑分力</div>
              <div className="mono mt-0.5 text-sm font-bold text-rose-300">{slopeDemandN.toFixed(1)} N</div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">可用有效牵引</div>
              <div className="mono mt-0.5 text-sm font-bold text-emerald-300">{effectiveDriveN.toFixed(1)} N</div>
            </div>
            <div className="col-span-2 rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">当前驱动极限爬坡角 α_max</div>
              <div className="mono mt-0.5 text-sm font-bold text-sky-300">{maxSlopeDeg.toFixed(0)}°</div>
            </div>
          </div>

          <details className="rounded-md border bg-background/50 px-2.5 py-2">
            <summary className="cursor-pointer select-none text-[11px] text-muted-foreground hover:text-foreground">
              查看背后数学控制方程
            </summary>
            <p className="mono mt-1.5 break-words rounded bg-background/80 p-2 text-[11px] text-sky-300">
              τ_motor / R ≤ μ N_i ； F_slope = M g sin α ； α_max = arctan(μ_eff)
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

function PmsmMicroLab({ onNext }: { onNext: () => void }) {
  const [loadTorqueNm, setLoadTorqueNm] = useState(1.3);
  const [backlashUm, setBacklashUm] = useState(10);
  const [busVoltV, setBusVoltV] = useState(310);

  const kt = 0.62;
  const rPhase = 1.45;
  const iqA = loadTorqueNm / kt;
  const copperLossW = 1.5 * iqA * iqA * rPhase;
  const windingTempC = 25 + copperLossW * 1.85;
  const demagPct = windingTempC > 80 ? Math.min(18, (windingTempC - 80) * 0.12) : 0;
  const baseSpeedRpm = Math.round((busVoltV / 310) * 3000);
  const quadrantBumpUm = Math.round(backlashUm * 1.15);

  const thermalWarn = windingTempC > 115;
  const backlashWarn = backlashUm > 15;
  const healthy = !thermalWarn && !backlashWarn;

  const verdictText = thermalWarn
    ? `持续过载导致铜损发热（${windingTempC.toFixed(0)} °C），磁瓦高温退磁 ${demagPct.toFixed(1)}%，伺服即将热保护停机！`
    : backlashWarn
      ? `丝杠背隙 ${backlashUm} μm 偏大：工作台过象限换向会产生约 ±${quadrantBumpUm} μm 滞后突跳，需双螺母预压或光栅全闭环补偿。`
      : `母线电压 ${busVoltV} V 支持最高基速 ${baseSpeedRpm} rpm，绕组温升 ${windingTempC.toFixed(0)} °C 处于安全区，具备微米级跟随精度！`;

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">实时因果示意图：定子绕组温升、转子磁瓦与丝杠背隙死区</span>
          <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${healthy ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>
            {thermalWarn ? "绕组过热退磁" : backlashWarn ? "过象限背隙超标" : "精密健康运行"}
          </span>
        </div>

        <svg viewBox="0 0 420 210" className="h-48 w-full rounded-md border bg-[#0a1311]">
          {/* Stator Cross Section (Left) */}
          <g transform="translate(115, 105)">
            <circle cx="0" cy="0" r="64" fill="#1e293b" stroke="#64748b" strokeWidth="3" />
            <circle
              cx="0"
              cy="0"
              r="48"
              fill="none"
              stroke={thermalWarn ? "#f43f5e" : windingTempC > 85 ? "#fb923c" : "#d97706"}
              strokeWidth="12"
              strokeDasharray="16 9"
            />
            <circle cx="0" cy="0" r="28" fill="#0f172a" stroke="#38bdf8" strokeWidth="3" />
            <circle cx="0" cy="0" r="10" fill="#cbd5e1" />
            <text x="0" y="84" textAnchor="middle" fill="#cbd5e1" fontSize="10">
              绕组 {windingTempC.toFixed(0)} °C · I_q = {iqA.toFixed(1)} A
            </text>
          </g>

          {/* Coupling & Ballscrew (Right) */}
          <g transform="translate(210, 105)">
            <rect x="0" y="-8" width="175" height="16" rx="3" fill="#475569" stroke="#94a3b8" strokeWidth="1.2" />
            {/* Screw threads */}
            {[20, 40, 60, 80, 100, 120, 140, 160].map((x) => (
              <line key={x} x1={x} y1="-8" x2={x - 6} y2="8" stroke="#94a3b8" strokeWidth="1.4" />
            ))}
            {/* Ball nut + Backlash gap highlight */}
            <rect x="70" y="-22" width="46" height="44" rx="4" fill="#0f766e" stroke="#2dd4bf" strokeWidth="1.5" />
            <rect x="64" y="-12" width={Math.max(2, backlashUm * 0.45)} height="24" fill={backlashWarn ? "#f43f5e" : "#fbbf24"} opacity="0.85" />
            <text x="92" y="42" textAnchor="middle" fill="#cbd5e1" fontSize="10">
              背隙死区 ±{quadrantBumpUm} μm
            </text>
          </g>
        </svg>

        <div className="grid gap-2.5 text-xs sm:grid-cols-3">
          <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
            <div className="flex justify-between">
              <span className="font-medium">负载转矩</span>
              <span className="mono text-primary">{loadTorqueNm.toFixed(1)} N·m</span>
            </div>
            <input
              type="range"
              aria-label="负载转矩"
              min={0.5}
              max={3.5}
              step={0.1}
              value={loadTorqueNm}
              className="h-4 w-full accent-primary"
              onChange={(e) => setLoadTorqueNm(Number(e.currentTarget.value))}
            />
          </label>

          <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
            <div className="flex justify-between">
              <span className="font-medium">丝杠背隙</span>
              <span className="mono text-primary">{backlashUm} μm</span>
            </div>
            <input
              type="range"
              aria-label="丝杠背隙"
              min={0}
              max={30}
              step={2}
              value={backlashUm}
              className="h-4 w-full accent-primary"
              onChange={(e) => setBacklashUm(Number(e.currentTarget.value))}
            />
          </label>

          <label className="block space-y-1 rounded-md border bg-background/60 p-2.5">
            <div className="flex justify-between">
              <span className="font-medium">母线电压</span>
              <span className="mono text-primary">{busVoltV} V</span>
            </div>
            <input
              type="range"
              aria-label="母线电压"
              min={180}
              max={310}
              step={10}
              value={busVoltV}
              className="h-4 w-full accent-primary"
              onChange={(e) => setBusVoltV(Number(e.currentTarget.value))}
            />
          </label>
        </div>
      </div>

      <div className="surface flex flex-col justify-between gap-3 p-4 text-xs">
        <div className="space-y-3">
          <div className={`rounded-md border p-3 ${healthy ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100" : "border-amber-500/45 bg-amber-500/10 text-amber-100"}`}>
            <div className="flex items-center gap-1.5 font-semibold">
              {healthy ? <CheckCircle2 className="size-4 text-emerald-400" /> : <AlertTriangle className="size-4 text-amber-300" />}
              <span>原理结论</span>
            </div>
            <p className="mt-1.5 leading-relaxed">{verdictText}</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">绕组稳态温度</div>
              <div className={`mono mt-0.5 text-sm font-bold ${thermalWarn ? "text-rose-300" : "text-foreground"}`}>
                {windingTempC.toFixed(0)} °C
              </div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">弱磁前基速</div>
              <div className="mono mt-0.5 text-sm font-bold text-sky-300">{baseSpeedRpm} rpm</div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">换向背隙突跳</div>
              <div className={`mono mt-0.5 text-sm font-bold ${backlashWarn ? "text-amber-300" : "text-emerald-300"}`}>
                ±{quadrantBumpUm} μm
              </div>
            </div>
            <div className="rounded-md border bg-background/60 p-2.5">
              <div className="text-[11px] text-muted-foreground">高温退磁衰减</div>
              <div className="mono mt-0.5 text-sm font-bold text-foreground">-{demagPct.toFixed(1)}%</div>
            </div>
          </div>

          <details className="rounded-md border bg-background/50 px-2.5 py-2">
            <summary className="cursor-pointer select-none text-[11px] text-muted-foreground hover:text-foreground">
              查看背后数学控制方程
            </summary>
            <p className="mono mt-1.5 break-words rounded bg-background/80 p-2 text-[11px] text-sky-300">
              T_e = 1.5 p ψ_f(T_m) i_q ； P_cu = 1.5 R_s(T_w) i_q² ； v_d² + v_q² ≤ (V_dc / √3)²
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
  const [showcaseOpen, setShowcaseOpen] = useState(false);
  const [filter, setFilter] = useState<ShowcaseFilter>("all");

  const activeTopic = useMemo(
    () => (activeTopicId ? LEARNING_TOPICS.find((t) => t.id === activeTopicId) ?? null : null),
    [activeTopicId],
  );

  const visibleShowcase = useMemo(
    () => (filter === "all" ? SHOWCASE_ITEMS : SHOWCASE_ITEMS.filter((item) => item.group === filter)),
    [filter],
  );

  // Sub-View B: Interactive Step 1 Principle Micro-Lab
  if (activeTopic) {
    const TopicIcon = activeTopic.icon;
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl space-y-4 p-3 sm:p-5">
          {/* Top 4-Step Progress Stepper */}
          <div className="surface flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onSelectTopic(null)}>
                <ArrowLeft className="size-3.5" /> 返回主题列表
              </Button>
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <TopicIcon className="size-4 text-primary" />
                {activeTopic.title}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <span className="rounded bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                ① 交互看原理
              </span>
              <span className="text-muted-foreground">→</span>
              <button
                type="button"
                className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => onEnterDissect(activeTopic.id)}
              >
                ② 透视拆真机
              </button>
              <span className="text-muted-foreground">→</span>
              <button
                type="button"
                className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => onEnterGuidedBuild(activeTopic.id)}
              >
                ③ 从零亲手搭
              </button>
              <span className="text-muted-foreground">→</span>
              <button
                type="button"
                className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => onEnterVerify(activeTopic.id)}
              >
                ④ 真物理验收
              </button>
            </div>
          </div>

          <div>
            <h2 className="text-base font-semibold text-foreground">
              第一步：先花 30 秒看懂核心物理因果
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{activeTopic.question}</p>
          </div>

          {activeTopic.id === "rocket" && <RocketMicroLab onNext={() => onEnterDissect("rocket")} />}
          {activeTopic.id === "helicopter" && <HelicopterMicroLab onNext={() => onEnterDissect("helicopter")} />}
          {activeTopic.id === "rover" && <RoverMicroLab onNext={() => onEnterDissect("rover")} />}
          {activeTopic.id === "pmsm" && <PmsmMicroLab onNext={() => onEnterDissect("pmsm")} />}
        </div>
      </div>
    );
  }

  // Sub-View A: Calm 4-Topic Hub + Quiet Power-User Fast Lane
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-5 p-3 sm:p-5">
        <section aria-labelledby="principle-hub-heading" className="space-y-3">
          <div>
            <h2 id="principle-hub-heading" className="flex items-center gap-2 text-base font-semibold text-foreground sm:text-lg">
              <Sparkles className="size-4 text-primary" />
              从原理到实操：先看懂物理规律，再亲手把机器造出来
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              选一个你感兴趣的机械主题，顺着「① 交互看原理 → ② 透视拆真机 → ③ 从零亲手搭 → ④ 真物理验收」四步走通完整工程闭环。
            </p>
          </div>

          {/* 4 Core Learning Topic Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {LEARNING_TOPICS.map((topic) => {
              const Icon = topic.icon;
              return (
                <div
                  key={topic.id}
                  className={`surface flex flex-col justify-between gap-3 p-4 ${topic.accentCls}`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded bg-background/80 px-2 py-0.5 text-[11px] font-medium text-primary">
                        <Icon className="size-3.5" /> {topic.badge}
                      </span>
                      <span className="text-[11px] text-muted-foreground">4 步完整路线</span>
                    </div>
                    <h3 className="text-base font-semibold text-foreground">{topic.title}</h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">{topic.question}</p>
                    <p className="rounded bg-background/50 px-2 py-1 text-[11px] text-foreground/85">
                      {topic.routeSummary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <Button size="sm" className="h-8 flex-1 text-xs" onClick={() => onSelectTopic(topic.id)}>
                      从原理开始学 <ArrowRight className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-2 text-xs"
                      onClick={() => onEnterDissect(topic.id)}
                    >
                      <Eye className="size-3.5" /> 拆机
                    </Button>
                    {topic.labId && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 px-2 text-xs"
                        onClick={() => onEnterGuidedBuild(topic.id)}
                      >
                        <Blocks className="size-3.5" /> 从0搭
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-2 text-xs"
                      onClick={() => onEnterVerify(topic.id)}
                    >
                      <Play className="size-3.5" /> 试车
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Quiet Power-User Fast Lane */}
        <section aria-label="老手自由创造快捷入口" className="surface space-y-3 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-foreground">已经是老手，想跳过原理直接动手？</p>
              <p className="text-[11px] text-muted-foreground">
                随时开启 0 件空白画布自由创造，或直接从 9 套成品样机库（含东方明珠、机械臂、四连杆、龙门铣床）切入拆改。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onStartBlank}>
                <Plus className="size-3.5" /> 0件空白画布
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-8 text-xs"
                aria-expanded={showcaseOpen}
                onClick={() => setShowcaseOpen((v) => !v)}
              >
                <Compass className="size-3.5" />
                {showcaseOpen ? "收起样机库" : `展开全部 ${SHOWCASE_ITEMS.length} 套样机`}
                {showcaseOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </Button>
            </div>
          </div>

          {showcaseOpen && (
            <div className="space-y-3 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">全部成品样机库</span>
                <div role="tablist" aria-label="按类别筛选成品样机" className="flex flex-wrap gap-1 rounded-md border bg-background/60 p-0.5">
                  {SHOWCASE_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="tab"
                      aria-selected={filter === f.id}
                      onClick={() => setFilter(f.id)}
                      className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                        filter === f.id
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleShowcase.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.id} className="flex flex-col justify-between gap-2 rounded-md border bg-background/50 p-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                            <Icon className="size-3" /> {item.badge}
                          </span>
                          <span className="text-[10px] text-muted-foreground">{item.domain}</span>
                        </div>
                        <h3 className="text-xs font-semibold text-foreground">{item.title}</h3>
                        <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{item.summary}</p>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Button size="sm" className="h-7 px-2 text-xs" onClick={() => onLoadShowcase(item.id, "simulate")}>
                          <Play className="size-3" /> 运行物理
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onLoadShowcase(item.id, "build")}>
                          拆解改装
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Saved Local Machines (compact row when present) */}
        {savedMachines.length > 0 && (
          <section aria-labelledby="saved-machines-heading" className="space-y-2">
            <h3 id="saved-machines-heading" className="text-xs font-semibold text-muted-foreground">
              我的本地已存作品 ({savedMachines.length})
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {savedMachines.map((m) => (
                <div key={m.id} className="surface flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-foreground">{m.name}</p>
                    <p className="text-[11px] text-muted-foreground">{m.nodes.length} 个零件</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => onOpenSaved(m.id, "build")}>
                      <Blocks className="size-3" /> 拼装
                    </Button>
                    <Button size="sm" className="h-7 px-2 text-[11px]" onClick={() => onOpenSaved(m.id, "simulate")}>
                      <Play className="size-3" /> 仿真
                    </Button>
                    <button
                      type="button"
                      aria-label={`删除 ${m.name}`}
                      className="rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                      onClick={() => onDeleteSaved(m.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
