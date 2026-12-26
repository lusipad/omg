import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Boxes,
  Check,
  FileCheck2,
  Gauge,
  GitBranch,
  Loader2,
  Move3d,
  RotateCcw,
  Sparkles,
  WandSparkles,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import StatusBadge from "@/components/StatusBadge";
import { trpc } from "@/providers/trpc";
import {
  AUTOMATION_DEFAULTS,
  AUTOMATION_DEVICES,
  AUTOMATION_REQUIREMENT_FIELDS,
  autoProjectInputSchema,
  generateAutomationPlan,
  type AutoProjectInput,
  type AutoTemplate,
  type AutomationPlan,
  type PlannedModule,
} from "@contracts/automation";
import { cn } from "@/lib/utils";

const deviceIcons = { cnc: Boxes, arm: GitBranch, mobile: Move3d };
const defaultNames: Record<AutoTemplate, string> = {
  cnc: "三轴数控机床方案",
  arm: "六轴机械臂方案",
  mobile: "差速轮式机器人方案",
};

type RequirementPreset = {
  id: string;
  label: string;
  caption: string;
  values: Record<string, number>;
};

const OPERATING_PRESETS: Record<AutoTemplate, RequirementPreset[]> = {
  cnc: [
    {
      id: "cnc-light-fast",
      label: "轻载高速",
      caption: "35 kg · 450 mm/s · 轻型快移",
      values: { travelXMm: 400, travelYMm: 300, travelZMm: 200, movingMassKg: 35, maxSpeedMmS: 450, accelerationMss2: 2.5 },
    },
    {
      id: "cnc-standard",
      label: "标准工业",
      caption: "120 kg · 200 mm/s · 通用三轴",
      values: { ...AUTOMATION_DEFAULTS.cnc },
    },
    {
      id: "cnc-heavy-rigid",
      label: "重载高刚性",
      caption: "420 kg · 120 mm/s · 大行程重切",
      values: { travelXMm: 1000, travelYMm: 700, travelZMm: 400, movingMassKg: 420, maxSpeedMmS: 120, accelerationMss2: 0.8 },
    },
  ],
  arm: [
    {
      id: "arm-light-fast",
      label: "轻载高速",
      caption: "3 kg · 650 mm · 桌面高速分拣",
      values: { payloadKg: 3, reachMm: 650, maxJointSpeedDegS: 150, jointAccelerationDegS2: 420 },
    },
    {
      id: "arm-standard",
      label: "标准工业",
      caption: "10 kg · 1200 mm · 通用六轴",
      values: { ...AUTOMATION_DEFAULTS.arm },
    },
    {
      id: "arm-heavy-rigid",
      label: "重载高刚性",
      caption: "35 kg · 1850 mm · 重载搬运",
      values: { payloadKg: 35, reachMm: 1850, maxJointSpeedDegS: 35, jointAccelerationDegS2: 90 },
    },
  ],
  mobile: [
    {
      id: "mobile-light-fast",
      label: "轻载高速",
      caption: "35 kg · 0.65 m/s · 室内轻型巡检",
      values: { totalMassKg: 35, maxSpeedMps: 0.65, accelerationMps2: 0.8, gradePercent: 5, wheelDiameterMm: 220 },
    },
    {
      id: "mobile-standard",
      label: "标准工业",
      caption: "80 kg · 1.0 m/s · 标准厂区底盘",
      values: { ...AUTOMATION_DEFAULTS.mobile },
    },
    {
      id: "mobile-heavy-rigid",
      label: "重载高刚性",
      caption: "260 kg · 15% 坡度 · 重载爬坡",
      values: { totalMassKg: 260, maxSpeedMps: 0.5, accelerationMps2: 0.35, gradePercent: 15, wheelDiameterMm: 260 },
    },
  ],
};

function newProjectCode() {
  return `AUTO-${Date.now().toString(36).toUpperCase()}`;
}

function fmtMetric(value: number | undefined, digits = 1) {
  if (value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("zh-CN", { maximumFractionDigits: digits });
}

function sameValues(a: Record<string, number>, b: Record<string, number>) {
  const keys = Object.keys(b);
  return keys.every((key) => a[key] === b[key]);
}

function moduleHeadlineMetrics(module: PlannedModule): Array<{ label: string; value: string; unit: string }> {
  const m = module.result.metrics;
  if (module.key === "linear_axis") {
    return [
      { label: "设计推力", value: fmtMetric(m.designForceN, 0), unit: "N" },
      { label: "丝杠转矩", value: fmtMetric(m.screwTorqueNm, 2), unit: "N·m" },
      { label: "丝杠转速", value: fmtMetric(m.screwSpeedRpm, 0), unit: "rpm" },
    ];
  }
  if (module.key === "rotary_joint") {
    return [
      { label: "输出转矩", value: fmtMetric(m.outputTorqueNm, 1), unit: "N·m" },
      { label: "电机转速", value: fmtMetric(m.motorSpeedRpm, 0), unit: "rpm" },
      { label: "峰值功率", value: fmtMetric(m.peakPowerW, 0), unit: "W" },
    ];
  }
  return [
    { label: "单轮转矩", value: fmtMetric(m.wheelTorqueNm, 1), unit: "N·m" },
    { label: "电机转速", value: fmtMetric(m.motorSpeedRpm, 0), unit: "rpm" },
    { label: "峰值功率", value: fmtMetric(m.peakPowerW, 0), unit: "W" },
  ];
}

function summarizePlan(plan: AutomationPlan) {
  let okCount = 0;
  let warningCount = 0;
  let blockedCount = 0;
  let moduleWarningTotal = 0;
  let maxSpeedRpm = 0;
  let maxTorqueNm = 0;
  let maxPeakPowerW = 0;

  for (const mod of plan.modules) {
    if (mod.result.status === "blocked") blockedCount += 1;
    else if (mod.result.status === "warning") warningCount += 1;
    else okCount += 1;
    moduleWarningTotal += mod.result.warnings.length;

    const m = mod.result.metrics;
    const speed = m.motorSpeedRpm ?? m.screwSpeedRpm ?? 0;
    const torque = m.outputTorqueNm ?? m.wheelTorqueNm ?? m.screwTorqueNm ?? 0;
    const power = m.peakPowerW ?? 0;
    if (speed > maxSpeedRpm) maxSpeedRpm = speed;
    if (torque > maxTorqueNm) maxTorqueNm = torque;
    if (power > maxPeakPowerW) maxPeakPowerW = power;
  }

  const overallStatus = blockedCount > 0 ? "blocked" : warningCount > 0 ? "warning" : "ok";
  const torqueLabel =
    plan.template === "cnc" ? "最大丝杠转矩" : plan.template === "arm" ? "最大关节输出矩" : "单轮设计转矩";

  return {
    okCount,
    warningCount,
    blockedCount,
    moduleWarningTotal,
    maxSpeedRpm,
    maxTorqueNm,
    maxPeakPowerW,
    overallStatus,
    torqueLabel,
  };
}

function statusLampClass(status: string) {
  if (status === "blocked") return "bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.8)]";
  if (status === "warning") return "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.75)]";
  return "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]";
}

export default function AutomationWizard({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [template, setTemplate] = useState<AutoTemplate>("cnc");
  const [requirements, setRequirements] = useState<Record<string, number>>({ ...AUTOMATION_DEFAULTS.cnc });
  const [code, setCode] = useState(newProjectCode);
  const [name, setName] = useState(defaultNames.cnc);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");

  const device = AUTOMATION_DEVICES.find((item) => item.key === template)!;
  const input = { code, name, description, template, requirements } as AutoProjectInput;
  const preview = useMemo<{ plan?: AutomationPlan; error?: string }>(() => {
    try {
      return { plan: generateAutomationPlan(autoProjectInputSchema.parse(input)) };
    } catch (cause) {
      const issue = (cause as { issues?: Array<{ path: PropertyKey[]; message: string }> }).issues?.[0];
      return { error: issue ? `${String(issue.path.at(-1) ?? "输入")}：${issue.message}` : "请检查输入" };
    }
    // The preview deliberately reads only the draft input, never persisted project state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, name, description, template, requirements]);

  const planSummary = useMemo(() => (preview.plan ? summarizePlan(preview.plan) : null), [preview.plan]);
  const presets = OPERATING_PRESETS[template];

  const createAutomatic = trpc.project.createAutomatic.useMutation({
    onSuccess: async (output) => {
      await utils.project.list.invalidate();
      resetWizard();
      onOpenChange(false);
      toast.success("自动方案已生成", {
        description: `${output.moduleCount} 个组成模块 · V${output.versionNo} 草案 · ${output.pendingConfirmationCount} 项待确认`,
      });
      navigate(`/projects/${output.projectId}?generated=1`);
    },
    onError: (cause) => setError(cause.message),
  });

  function resetWizard() {
    setStep(1);
    setTemplate("cnc");
    setRequirements({ ...AUTOMATION_DEFAULTS.cnc });
    setCode(newProjectCode());
    setName(defaultNames.cnc);
    setDescription("");
    setError("");
  }

  function chooseTemplate(next: AutoTemplate) {
    setTemplate(next);
    setRequirements({ ...AUTOMATION_DEFAULTS[next] });
    setName(defaultNames[next]);
    setError("");
  }

  function applyPreset(values: Record<string, number>) {
    setRequirements({ ...values });
    setError("");
  }

  function goToRequirements() {
    setStep(2);
    setError("");
  }

  function goToReview() {
    const parsed = autoProjectInputSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(`${String(issue.path.at(-1) ?? "输入")}：${issue.message}`);
      return;
    }
    setStep(3);
    setError("");
  }

  function submit() {
    const parsed = autoProjectInputSchema.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "请检查输入");
      return;
    }
    setError("");
    createAutomatic.mutate(parsed.data);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!createAutomatic.isPending) onOpenChange(next); }}>
      <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto p-0 thin-scrollbar">
        <div className="border-b bg-primary/[.035] px-5 py-5 sm:px-7">
          <DialogHeader>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[.18em] text-primary">
              <WandSparkles className="h-3.5 w-3.5" />
              Automatic engineering draft
            </div>
            <DialogTitle className="display-title text-xl">从整机需求自动生成方案</DialogTitle>
            <DialogDescription>选择设备、填写少量需求，系统自动创建组成、完成初算、生成候选 BOM 和首版快照。</DialogDescription>
          </DialogHeader>
          <div className="mt-5 grid grid-cols-3 gap-2">
            {["选择设备", "整机需求", "确认并生成"].map((label, index) => {
              const number = (index + 1) as 1 | 2 | 3;
              return (
                <button
                  key={label}
                  type="button"
                  disabled={number > step || createAutomatic.isPending}
                  onClick={() => number < step && setStep(number)}
                  className={cn(
                    "flex items-center gap-2 rounded border px-2.5 py-2 text-left text-[11px] text-muted-foreground transition-colors",
                    step === number && "border-primary/35 bg-primary/10 text-primary",
                    number < step && "text-foreground hover:bg-accent/50",
                  )}
                >
                  <span
                    className={cn(
                      "mono grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[9px]",
                      step === number && "border-primary/50 bg-primary/15 text-primary",
                      number < step && "border-primary/40 bg-primary/15 text-primary",
                    )}
                  >
                    {number < step ? <Check className="h-3 w-3" /> : `0${number}`}
                  </span>
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-6 sm:px-7">
          {step === 1 && (
            <div className="space-y-3">
              {AUTOMATION_DEVICES.map((item) => {
                const Icon = deviceIcons[item.key];
                const active = template === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => chooseTemplate(item.key)}
                    className={cn(
                      "group flex w-full items-start gap-4 rounded-md border p-4 text-left transition-colors hover:border-primary/25 hover:bg-primary/[.035]",
                      active && "border-primary/45 bg-primary/[.065]",
                    )}
                  >
                    <span
                      className={cn(
                        "grid h-11 w-11 shrink-0 place-items-center rounded-md border bg-background/70 text-muted-foreground",
                        active && "border-primary/35 text-primary",
                      )}
                    >
                      <Icon className="h-5 w-5" strokeWidth={1.5} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{item.name}</span>
                        <span className="mono rounded border px-1.5 py-0.5 text-[9px] text-muted-foreground">
                          {item.moduleCount} MODULES
                        </span>
                      </span>
                      <span className="mt-1.5 block text-xs leading-5 text-muted-foreground">{item.summary}</span>
                      <span className="mt-1 block text-[10px] leading-4 text-muted-foreground/80">{item.scope}</span>
                    </span>
                    <span
                      className={cn(
                        "mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full border",
                        active ? "border-primary bg-primary text-primary-foreground" : "border-border",
                      )}
                    >
                      {active && <Check className="h-3 w-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {step === 2 && (
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.95fr)]">
              {/* 左侧：一键工况预设 + 整机需求表单 */}
              <div className="min-w-0 space-y-4">
                <div className="flex items-start gap-3 rounded-md border bg-muted/25 p-3.5">
                  <Bot className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium">{device.name} · 只需填写整机级需求</div>
                    <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                      其余参数由明示规则分配，进入工作台后仍可逐项修改。数值变动会即时刷新右侧初算预演。
                    </p>
                  </div>
                </div>

                {/* 一键工况预设 */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="eyebrow flex items-center gap-1.5">
                      <Zap className="h-3 w-3 text-primary" />
                      一键工况预设
                    </span>
                    {!sameValues(requirements, AUTOMATION_DEFAULTS[template]) && (
                      <button
                        type="button"
                        onClick={() => applyPreset(AUTOMATION_DEFAULTS[template])}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <RotateCcw className="h-3 w-3" />
                        恢复默认
                      </button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {presets.map((preset) => {
                      const active = sameValues(requirements, preset.values);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => applyPreset(preset.values)}
                          className={cn(
                            "rounded-md border px-3 py-2 text-left transition-colors",
                            active
                              ? "border-primary/45 bg-primary/10 text-foreground"
                              : "border-border/80 bg-background/50 text-muted-foreground hover:border-primary/30 hover:text-foreground",
                          )}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-medium">{preset.label}</span>
                            {active && <Check className="h-3 w-3 shrink-0 text-primary" />}
                          </div>
                          <div className="mono mt-1 truncate text-[10px] text-muted-foreground">{preset.caption}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 整机需求数值字段 */}
                <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
                  {AUTOMATION_REQUIREMENT_FIELDS[template].map((field) => (
                    <div key={field.key} className="min-w-0">
                      <label className="field-label" htmlFor={`auto-${field.key}`}>
                        <span className="truncate">{field.label}</span>
                        <span className="mono shrink-0 text-[10px] font-normal text-primary">{field.unit}</span>
                      </label>
                      <input
                        id={`auto-${field.key}`}
                        className="number-input"
                        type="number"
                        min={field.min}
                        max={field.max}
                        step={field.step}
                        value={Number.isFinite(requirements[field.key]) ? requirements[field.key] : ""}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setRequirements((current) => ({
                            ...current,
                            [field.key]: raw === "" ? Number.NaN : Number(raw),
                          }));
                        }}
                      />
                      <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">{field.description}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 右侧：实时方案预演卡 */}
              <aside
                aria-label="实时方案预演"
                className="surface-inset min-w-0 space-y-3.5 border-border/80 bg-background/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
                  <div>
                    <div className="eyebrow flex items-center gap-1.5 text-primary">
                      <Gauge className="h-3 w-3" />
                      实时方案预演
                    </div>
                    <p className="mt-1 text-xs font-medium text-foreground">
                      {device.shortName} · {preview.plan ? `${preview.plan.modules.length} 个模块即时初算` : "等待合法输入"}
                    </p>
                  </div>
                  {planSummary && <StatusBadge status={planSummary.overallStatus} />}
                </div>

                {preview.plan && planSummary ? (
                  <>
                    {/* 状态灯分布 + 关键主指标 */}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-md border border-border/70 bg-card/70 px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">正常 / 警告 / 阻断</div>
                        <div className="mono mt-1 flex items-center gap-1.5 text-xs font-semibold">
                          <span className="text-emerald-300">{planSummary.okCount}</span>
                          <span className="text-muted-foreground/50">/</span>
                          <span className={planSummary.warningCount > 0 ? "text-amber-300" : "text-muted-foreground"}>
                            {planSummary.warningCount}
                          </span>
                          <span className="text-muted-foreground/50">/</span>
                          <span className={planSummary.blockedCount > 0 ? "text-red-300" : "text-muted-foreground"}>
                            {planSummary.blockedCount}
                          </span>
                        </div>
                      </div>
                      <div className="rounded-md border border-border/70 bg-card/70 px-2.5 py-2">
                        <div className="truncate text-[10px] text-muted-foreground">最高转速</div>
                        <div className="mono mt-1 truncate text-xs font-semibold text-foreground">
                          {fmtMetric(planSummary.maxSpeedRpm, 0)}
                          <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">rpm</span>
                        </div>
                      </div>
                      <div className="rounded-md border border-border/70 bg-card/70 px-2.5 py-2">
                        <div className="truncate text-[10px] text-muted-foreground">待确认项</div>
                        <div className="mono mt-1 text-xs font-semibold text-foreground">
                          {preview.plan.pendingConfirmations.length}
                          <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">项</span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-md border border-border/60 bg-card/50 px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">{planSummary.torqueLabel}</div>
                        <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                          {fmtMetric(planSummary.maxTorqueNm, 2)}
                          <span className="ml-1 text-[10px] font-normal text-muted-foreground">N·m</span>
                        </div>
                      </div>
                      <div className="rounded-md border border-border/60 bg-card/50 px-2.5 py-2">
                        <div className="text-[10px] text-muted-foreground">单模块峰值功率</div>
                        <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                          {fmtMetric(planSummary.maxPeakPowerW, 0)}
                          <span className="ml-1 text-[10px] font-normal text-muted-foreground">W</span>
                        </div>
                      </div>
                    </div>

                    {/* 各模块实时状态灯与初算结果 */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span>各模块初算状态</span>
                        <span className="mono">
                          {planSummary.moduleWarningTotal > 0 ? `${planSummary.moduleWarningTotal} 条模块告警` : "无超限告警"}
                        </span>
                      </div>
                      <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5 thin-scrollbar">
                        {preview.plan.modules.map((mod) => {
                          const metrics = moduleHeadlineMetrics(mod);
                          const firstWarning = mod.result.warnings[0];
                          return (
                            <li
                              key={mod.instanceName}
                              className={cn(
                                "rounded-md border px-2.5 py-2 text-[11px]",
                                mod.result.status === "blocked"
                                  ? "border-red-400/35 bg-red-500/[0.08]"
                                  : mod.result.status === "warning"
                                    ? "border-amber-400/35 bg-amber-500/[0.07]"
                                    : "border-border/70 bg-card/65",
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                                  <span
                                    aria-hidden="true"
                                    className={cn("h-2 w-2 shrink-0 rounded-full", statusLampClass(mod.result.status))}
                                  />
                                  <span className="truncate">{mod.instanceName}</span>
                                </span>
                                <span className="mono shrink-0 text-[10px] text-muted-foreground">
                                  {metrics[0].value} {metrics[0].unit} · {metrics[1].value} {metrics[1].unit}
                                </span>
                              </div>
                              {firstWarning && (
                                <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-amber-200/90">
                                  {firstWarning.message}
                                  {mod.result.warnings.length > 1 ? `（另有 ${mod.result.warnings.length - 1} 条）` : ""}
                                </p>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </>
                ) : (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/10 p-3 text-xs leading-5 text-red-200"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                    <span>{preview.error ?? "请填写合法的数值范围以实时预览初算结果。"}</span>
                  </div>
                )}
              </aside>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="auto-project-name">方案名称</Label>
                  <Input id="auto-project-name" className="mt-2" value={name} onChange={(event) => setName(event.target.value)} />
                </div>
                <div>
                  <Label htmlFor="auto-project-code">项目编号</Label>
                  <Input id="auto-project-code" className="mono mt-2" value={code} onChange={(event) => setCode(event.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="auto-project-description">现场说明（可选）</Label>
                  <Textarea
                    id="auto-project-description"
                    className="mt-2"
                    rows={2}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="例如：工件材料、运行节拍、安装空间、供电或客户特殊约束。"
                  />
                </div>
              </div>

              {preview.plan && planSummary ? (
                <div className="rounded-md border bg-background/45">
                  <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="eyebrow">自动生成范围与初算汇总</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm font-medium">
                        <span>
                          {device.name} · {preview.plan.modules.length} 个组成模块
                        </span>
                        <StatusBadge status={planSummary.overallStatus} />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-primary">
                      <span className="inline-flex items-center gap-1.5">
                        <FileCheck2 className="h-4 w-4" />
                        初算 + 候选 BOM + V1 快照
                      </span>
                      <span className="mono rounded border border-border/80 bg-card px-2 py-0.5 text-[10px] text-muted-foreground">
                        待确认 {preview.plan.pendingConfirmations.length} 项 · 告警 {planSummary.moduleWarningTotal} 条
                      </span>
                    </div>
                  </div>

                  {/* 各模块核心初算指标与警告条数 */}
                  <div className="grid gap-2.5 p-4 sm:grid-cols-2">
                    {preview.plan.modules.map((mod) => {
                      const metrics = moduleHeadlineMetrics(mod);
                      const warnCount = mod.result.warnings.length;
                      return (
                        <div
                          key={mod.instanceName}
                          className={cn(
                            "rounded-md border p-3",
                            mod.result.status === "blocked"
                              ? "border-red-400/35 bg-red-500/[0.06]"
                              : mod.result.status === "warning"
                                ? "border-amber-400/35 bg-amber-500/[0.05]"
                                : "border-border/75 bg-card/65",
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-foreground">{mod.instanceName}</span>
                            <div className="flex items-center gap-1.5">
                              {warnCount > 0 && (
                                <span className="mono rounded border border-amber-400/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                                  {warnCount} 条警告
                                </span>
                              )}
                              <StatusBadge status={mod.result.status} />
                            </div>
                          </div>
                          <dl className="mt-2.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2">
                            {metrics.map((metric) => (
                              <div key={metric.label} className="min-w-0">
                                <dt className="truncate text-[10px] text-muted-foreground">{metric.label}</dt>
                                <dd className="mono mt-0.5 truncate text-xs font-semibold text-foreground">
                                  {metric.value}
                                  <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">{metric.unit}</span>
                                </dd>
                              </div>
                            ))}
                          </dl>
                          {warnCount > 0 && (
                            <p className="mt-2 border-t border-border/50 pt-1.5 text-[10px] leading-4 text-amber-200/90">
                              {mod.result.warnings[0].message}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="border-t bg-muted/15 px-4 py-3 text-[11px] leading-5 text-muted-foreground">
                    生成后进入工作台集中处理计算警告、缺失部件与工程假设。候选部件仅完成现有资料初筛，不代表接口、寿命、热或供应商选型完成。
                  </div>

                  <details className="border-t px-4 py-3">
                    <summary className="cursor-pointer text-[11px] text-muted-foreground">
                      查看 {preview.plan.assumptions.length} 条自动分配假设与 {preview.plan.warnings.length} 条边界警告
                    </summary>
                    <ul className="mt-3 space-y-2 text-[10px] leading-5 text-muted-foreground">
                      {[...preview.plan.assumptions, ...preview.plan.warnings].map((item) => (
                        <li key={item} className="flex gap-2">
                          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              ) : (
                <div className="rounded border border-destructive/25 bg-destructive/10 p-3 text-xs text-red-300">
                  {preview.error}
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded border border-destructive/25 bg-destructive/10 p-3 text-[11px] leading-5 text-red-300"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </div>
          )}
        </div>

        <DialogFooter className="border-t bg-card/60 px-5 py-4 sm:px-7">
          <div className="mr-auto hidden items-center gap-2 text-[10px] text-muted-foreground sm:flex">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            自动生成可修改草案，不自动批准制造
          </div>
          {step > 1 && (
            <Button
              variant="outline"
              disabled={createAutomatic.isPending}
              onClick={() => {
                setStep((step - 1) as 1 | 2);
                setError("");
              }}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              上一步
            </Button>
          )}
          {step === 1 && (
            <Button onClick={goToRequirements}>
              填写整机需求
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          )}
          {step === 2 && (
            <Button onClick={goToReview} disabled={!preview.plan}>
              预览自动方案
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          )}
          {step === 3 && (
            <Button disabled={!preview.plan || createAutomatic.isPending} onClick={submit}>
              {createAutomatic.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <WandSparkles className="mr-2 h-4 w-4" />
              )}
              {createAutomatic.isPending ? "正在生成完整方案…" : "生成方案并进入工作台"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
