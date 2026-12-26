import { useMemo, useState } from "react";
import { AlertOctagon, ArrowRight, CheckCircle2, ClipboardCheck, Download, ExternalLink, FileClock, Play, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import ProductLayout from "@/components/ProductLayout";
import PageHeader from "@/components/PageHeader";
import StatusBadge from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { RELEASE_MANIFEST, type ReleaseCheck } from "@contracts/release-manifest";
import { modelicaServoProjectPath, studioHref } from "@contracts/studio-navigation";
import { cn } from "@/lib/utils";

type GateFilter = "all" | ReleaseCheck["status"];

const GATE_FILTERS: readonly { key: GateFilter; label: string; barColor?: string }[] = [
  { key: "all", label: "全部门槛" },
  { key: "passed", label: "已通过", barColor: "bg-emerald-400" },
  { key: "recorded", label: "已记录", barColor: "bg-sky-400" },
  { key: "pending", label: "待补充", barColor: "bg-slate-400" },
  { key: "blocked", label: "阻断中", barColor: "bg-red-400" },
];

export default function ValidationCenter() {
  const [statusFilter, setStatusFilter] = useState<GateFilter>("all");
  const checks = RELEASE_MANIFEST.checks;

  const counts = useMemo<Record<GateFilter, number>>(() => {
    const res: Record<GateFilter, number> = { all: checks.length, passed: 0, recorded: 0, pending: 0, blocked: 0 };
    for (const check of checks) res[check.status]++;
    return res;
  }, [checks]);

  const filtered = useMemo(
    () => (statusFilter === "all" ? checks : checks.filter((check) => check.status === statusFilter)),
    [checks, statusFilter],
  );

  const passPct = Math.round((counts.passed / Math.max(1, checks.length)) * 100);

  return (
    <ProductLayout>
      <div className="page-enter mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8">
        <PageHeader
          eyebrow="Verification gates"
          title="验证中心"
          description="核对本版验收证据与阻断项。只有实测、来源记录或具名复核才能更新状态，试点项目仍需工程复核。"
          actions={
            <Button asChild size="sm" className="h-9 gap-1.5 text-xs">
              <Link to={"/twin" + studioHref({ view: "workbench", exampleId: "inovance-servo" })}>
                <Play className="size-3.5" />
                直接打开在线复算工作台
              </Link>
            </Button>
          }
        />

        {/* Top Summary & Visual Segmented Progress */}
        <div className="mb-5 grid gap-3 lg:grid-cols-[1fr_1.4fr_1fr]">
          <div className="surface p-5">
            <div className="eyebrow">当前交付</div>
            <div className="mt-3 text-sm font-medium">{RELEASE_MANIFEST.name}</div>
            <div className="mono mt-2 text-[11px] text-primary">{RELEASE_MANIFEST.release}</div>
          </div>

          <div className="surface p-5">
            <div className="flex items-baseline justify-between gap-2">
              <div className="eyebrow">门槛完成分布</div>
              <span className="mono text-xs text-foreground">
                已通过 <strong className="text-emerald-300">{counts.passed}</strong> / {checks.length}（{passPct}%）
              </span>
            </div>
            <div className="mt-3 flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-muted/60" role="img" aria-label={`共 ${checks.length} 项门槛：已通过 ${counts.passed}，已记录 ${counts.recorded}，待补充 ${counts.pending}，阻断中 ${counts.blocked}`}>
              {checks.map((check) => (
                <span
                  key={check.key}
                  title={`${check.title}（${check.status}）`}
                  className={cn(
                    "h-full flex-1 rounded-full transition-opacity",
                    check.status === "passed" && "bg-emerald-400",
                    check.status === "recorded" && "bg-sky-400",
                    check.status === "pending" && "bg-slate-400/70",
                    check.status === "blocked" && "bg-red-400",
                    statusFilter !== "all" && statusFilter !== check.status && "opacity-25",
                  )}
                />
              ))}
            </div>
            <dl className="mt-3 grid grid-cols-4 gap-2 text-[11px]">
              {([
                { key: "passed", label: "已通过", color: "text-emerald-300" },
                { key: "recorded", label: "已记录", color: "text-sky-300" },
                { key: "pending", label: "待补充", color: "text-slate-300" },
                { key: "blocked", label: "阻断中", color: "text-red-300" },
              ] as const).map((item) => (
                <div key={item.key} className="rounded-md border border-border/60 bg-background/40 px-2 py-1.5">
                  <dt className="text-[10px] text-muted-foreground">{item.label}</dt>
                  <dd className={cn("mono mt-0.5 text-sm font-semibold", item.color)}>{counts[item.key]}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="surface border-amber-400/15 bg-amber-400/[.04] p-5">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              不可直接制造
            </div>
            <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
              当前输出用于方案与试点协同，不是生产图纸、采购定型或安全认证。软件回归结论限于记录的模型版本与工况。
            </p>
          </div>
        </div>

        <section className="surface overflow-hidden">
          <div className="flex flex-col gap-3 border-b px-5 py-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-3">
              <ClipboardCheck className="h-4 w-4 text-primary" />
              <div>
                <h2 className="text-sm font-medium">版本验收记录</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">每一项都保留证据和适用边界</p>
              </div>
            </div>

            <div role="group" aria-label="按门槛状态筛选" className="flex flex-wrap items-center gap-1.5">
              {GATE_FILTERS.map((item) => {
                const active = statusFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(item.key)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                      active
                        ? "border-primary/60 bg-primary/15 text-primary"
                        : "border-border/80 bg-background/50 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {item.barColor && <span className={cn("size-1.5 rounded-full", item.barColor)} />}
                    <span>{item.label}</span>
                    <span className="mono text-[10px] opacity-80">{counts[item.key]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-muted-foreground">当前状态下没有验收记录。</div>
          ) : (
            <div>
              {filtered.map((check) => {
                const originalIndex = checks.findIndex((item) => item.key === check.key);
                return (
                  <div
                    key={check.key}
                    className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 border-b p-5 transition-colors last:border-0 hover:bg-accent/20 md:grid-cols-[42px_minmax(180px,.75fr)_minmax(260px,1.25fr)_130px] md:items-start"
                  >
                    <div
                      className={cn(
                        "flex h-8 w-8 items-center justify-center rounded-md border",
                        check.status === "passed"
                          ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-300"
                          : check.status === "blocked"
                            ? "border-red-400/20 bg-red-400/10 text-red-300"
                            : "bg-muted text-muted-foreground",
                      )}
                    >
                      {check.status === "passed" ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : check.status === "blocked" ? (
                        <AlertOctagon className="h-4 w-4" />
                      ) : (
                        <FileClock className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="mono mb-1 text-[9px] text-muted-foreground">
                        GATE {String(originalIndex + 1).padStart(2, "0")}
                      </div>
                      <h3 className="break-words text-[13px] font-medium leading-5">{check.title}</h3>
                    </div>
                    <div className="col-span-2 md:col-span-1">
                      <p className="text-[13px] leading-6 text-foreground/85">{check.evidence}</p>
                      <p className="mt-2 text-xs leading-5 text-muted-foreground">适用范围 · {check.boundary}</p>
                    </div>
                    <div className="col-span-2 md:col-span-1 md:text-right">
                      <StatusBadge status={check.status} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="surface mt-5 space-y-4 p-5" aria-label="Modelica 在线复算与源码资料">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">在线复算 Modelica 基准工况</h2>
              <p className="mt-1.5 max-w-3xl text-xs leading-6 text-muted-foreground">
                公开工程锁定 Gouyuan.ServoAxis 1.0.0、GouyuanLinear.FeedAxis 1.0.0 与三轴加工追踪模型。你可以直接在浏览器工作台逐点复算，也可下载 Modelica 源码核对原生回归记录。
              </p>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {[
              {
                title: "伺服轴位置阶跃复算",
                detail: "90° 指令 · 惯量比 1→5 · 100 ms 逐点核对",
                to: "/twin" + studioHref({ view: "workbench", exampleId: "inovance-servo" }),
              },
              {
                title: "直线进给轴 BOM 复算",
                detail: "换丝杠导程 / 滑台质量 · 核对转矩与轴向推力",
                to: "/twin" + studioHref({ view: "workbench", exampleId: "modelica-feed-axis" }),
              },
              {
                title: "双产线与三轴圆槽复算",
                detail: "核对派工节拍与 11,337 帧加工跟随偏差",
                to: "/twin" + studioHref({ view: "workbench", exampleId: "cnc-factory" }),
              },
            ].map((bench) => (
              <Link
                key={bench.title}
                to={bench.to}
                className="surface-interactive group flex flex-col justify-between gap-2 rounded-lg p-3.5"
              >
                <div>
                  <div className="text-xs font-semibold text-foreground group-hover:text-primary">{bench.title}</div>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">{bench.detail}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                  打开在线复算工作台 <ArrowRight className="size-3" />
                </span>
              </Link>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-3 text-xs text-primary">
            <Link
              to={"/twin" + studioHref({ view: "resources", source: modelicaServoProjectPath })}
              className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:opacity-85"
            >
              打开伺服轴工程预览
            </Link>
            <a
              href={import.meta.env.BASE_URL + "modelica/Gouyuan.mo"}
              download
              className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:opacity-85"
            >
              <Download className="size-3.5" />
              下载 Modelica 源码
            </a>
            <a
              href="https://github.com/lusipad/omg/blob/main/scripts/modelica/native-results.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:opacity-85"
            >
              查看原生回归记录
              <ExternalLink className="size-3" />
            </a>
          </div>
        </section>
      </div>
    </ProductLayout>
  );
}
