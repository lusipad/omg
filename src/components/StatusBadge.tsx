import { AlertTriangle, Ban, Check, CircleDashed, Clock3, FileCheck2, FlaskConical } from "lucide-react";
import { cn } from "@/lib/utils";

type StatusVisual = {
  label: string;
  className: string;
  dotClass: string;
  icon: typeof Check;
};

const styles: Record<string, StatusVisual> = {
  ok: {
    label: "初算通过",
    className: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    icon: Check,
  },
  passed: {
    label: "已通过",
    className: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    icon: Check,
  },
  warning: {
    label: "需复核",
    className: "border-amber-400/35 bg-amber-500/12 text-amber-200",
    dotClass: "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.75)]",
    icon: AlertTriangle,
  },
  blocked: {
    label: "已阻断",
    className: "border-red-400/35 bg-red-500/14 text-red-200",
    dotClass: "bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.8)]",
    icon: Ban,
  },
  draft: {
    label: "草稿",
    className: "border-slate-400/25 bg-slate-400/10 text-slate-200",
    dotClass: "bg-slate-400",
    icon: CircleDashed,
  },
  in_review: {
    label: "复核中",
    className: "border-amber-400/35 bg-amber-500/12 text-amber-200",
    dotClass: "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.7)]",
    icon: Clock3,
  },
  pilot_ready: {
    label: "试点就绪",
    className: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    icon: FlaskConical,
  },
  archived: {
    label: "已归档",
    className: "border-slate-500/25 bg-slate-500/10 text-slate-400",
    dotClass: "bg-slate-500",
    icon: CircleDashed,
  },
  recorded: {
    label: "来源已记录",
    className: "border-sky-400/30 bg-sky-500/12 text-sky-200",
    dotClass: "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.65)]",
    icon: FileCheck2,
  },
  source_recorded: {
    label: "来源已记录",
    className: "border-sky-400/30 bg-sky-500/12 text-sky-200",
    dotClass: "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.65)]",
    icon: FileCheck2,
  },
  engineer_reviewed: {
    label: "工程师已复核",
    className: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    icon: Check,
  },
  supplier_confirmed: {
    label: "供应商已确认",
    className: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    icon: Check,
  },
  pending: {
    label: "待完成",
    className: "border-slate-400/25 bg-slate-400/10 text-slate-200",
    dotClass: "bg-slate-400",
    icon: Clock3,
  },
  pilot: {
    label: "试点规则",
    className: "border-violet-400/30 bg-violet-500/12 text-violet-200",
    dotClass: "bg-violet-400 shadow-[0_0_6px_rgba(167,139,250,0.7)]",
    icon: FlaskConical,
  },
  released: {
    label: "已发布",
    className: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    icon: Check,
  },
  retired: {
    label: "已停用",
    className: "border-slate-500/25 bg-slate-500/10 text-slate-400",
    dotClass: "bg-slate-500",
    icon: Ban,
  },
};

export default function StatusBadge({ status, label, className }: { status: string; label?: string; className?: string }) {
  const config: StatusVisual = styles[status] ?? {
    label: status,
    className: "border-border/80 bg-muted/70 text-muted-foreground",
    dotClass: "bg-muted-foreground/70",
    icon: CircleDashed,
  };
  const Icon = config.icon;
  return (
    <span
      data-status={status}
      className={cn(
        "status-pill shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 tracking-tight shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]",
        config.className,
        className,
      )}
    >
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full", config.dotClass)} />
      <Icon className="h-3 w-3 shrink-0 opacity-90" strokeWidth={1.9} aria-hidden="true" />
      <span>{label ?? config.label}</span>
    </span>
  );
}
