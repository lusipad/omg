import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowRight,
  ArrowUpRight,
  Blocks,
  Bot,
  Boxes,
  Clock3,
  Factory,
  FolderKanban,
  GitCommitHorizontal,
  Layers3,
  Library,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Truck,
  WandSparkles,
} from "lucide-react";
import { toast } from "sonner";
import ProductLayout from "@/components/ProductLayout";
import AutomationWizard from "@/components/AutomationWizard";
import PageHeader from "@/components/PageHeader";
import StatusBadge from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/providers/trpc";
import { RELEASE_MANIFEST } from "@contracts/release-manifest";
import { cn } from "@/lib/utils";

const templates = [
  { key: "blank" as const, name: "空白项目", detail: "从模块库逐个组成", icon: FolderKanban },
  { key: "cnc" as const, name: "三轴 CNC", detail: "X / Y / Z 直线轴", icon: Factory },
  { key: "arm" as const, name: "六轴机械臂", detail: "J1—J6 旋转关节", icon: Bot },
  { key: "mobile" as const, name: "差速移动平台", detail: "左右独立驱动轮", icon: Truck },
];

const PROJECT_STATUS_FILTERS = [
  { key: "all", label: "全部" },
  { key: "draft", label: "草稿" },
  { key: "in_review", label: "复核中" },
  { key: "pilot_ready", label: "试点就绪" },
  { key: "archived", label: "已归档" },
] as const;

type ProjectStatusFilter = (typeof PROJECT_STATUS_FILTERS)[number]["key"];

const STUDIO_BRIDGES = [
  {
    to: "/twin",
    title: "机械造物台",
    desc: "做原理实验、自由拼装并跑三维物理仿真",
    icon: Blocks,
  },
  {
    to: "/twin?view=examples",
    title: "标准算例库",
    desc: "按定位、轨迹、加工偏差与产线问题试跑对标",
    icon: Library,
  },
  {
    to: "/modules",
    title: "模块实时试算",
    desc: "在线微调负载、速度与导程，即刻看推力与转矩",
    icon: Boxes,
  },
] as const;

const { checks } = RELEASE_MANIFEST;
const passed = checks.filter((check) => check.status === "passed").length;
const updatedAt = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function nextProjectCode() {
  const date = new Date();
  return `PRJ-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}-${String(date.getHours()).padStart(2, "0")}${String(date.getMinutes()).padStart(2, "0")}`;
}

export default function Home() {
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const projects = trpc.project.list.useQuery();
  const [open, setOpen] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectStatusFilter>("all");
  const [form, setForm] = useState({ name: "", code: nextProjectCode(), description: "", template: "cnc" as "blank" | "cnc" | "arm" | "mobile" });
  const create = trpc.project.create.useMutation({
    onSuccess: async (result) => {
      await utils.project.list.invalidate();
      setOpen(false);
      toast.success(`项目已创建，包含 ${result.moduleCount} 个组成模块`);
      navigate(`/projects/${result.projectId}`);
    },
    onError: (error) => toast.error(error.message),
  });

  const rows = useMemo(() => projects.data ?? [], [projects.data]);

  const stats = useMemo(() => {
    return {
      projects: rows.length,
      modules: rows.reduce((sum, project) => sum + project.modules.length, 0),
      review: rows.filter((project) => project.status === "in_review").length,
      versions: rows.reduce((sum, project) => sum + project.currentVersionNo, 0),
    };
  }, [rows]);

  const statusCounts = useMemo<Record<ProjectStatusFilter, number>>(() => {
    const counts: Record<ProjectStatusFilter, number> = { all: rows.length, draft: 0, in_review: 0, pilot_ready: 0, archived: 0 };
    for (const item of rows) {
      if (item.status in counts) counts[item.status as Exclude<ProjectStatusFilter, "all">]++;
    }
    return counts;
  }, [rows]);

  const filteredProjects = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((project) => {
      if (statusFilter !== "all" && project.status !== statusFilter) return false;
      if (!needle) return true;
      return `${project.name} ${project.code}`.toLowerCase().includes(needle);
    });
  }, [rows, query, statusFilter]);

  const hasFilters = Boolean(query.trim()) || statusFilter !== "all";

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate({ ...form, description: form.description || undefined });
  }

  return (
    <ProductLayout>
      <div className="page-enter mx-auto max-w-[1500px] px-4 py-4 sm:p-6 lg:p-8">
        <section className="relative isolate overflow-hidden rounded-2xl border bg-card p-5 sm:p-8 xl:p-10">
          <img src={`${import.meta.env.BASE_URL}studio/pmsm.webp`} alt="" className="absolute inset-y-0 right-0 -z-20 h-full w-full object-cover object-center sm:w-2/3" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-card via-card/90 to-card/60 sm:from-[34%] sm:via-card/80 sm:via-[54%] sm:to-transparent sm:to-[85%]" />
          <div className="max-w-[30rem] sm:w-1/2">
            <PageHeader
              eyebrow="Project workspace"
              title="客户项目"
              description="选择设备并填写需求，自动配置模块、初算和筛选部件，冻结 V1 草案。每次保存都能追溯计算规则与部件修订。"
            />
            <div className="flex flex-wrap gap-2">
              <Button className="h-10 max-sm:flex-1 max-sm:gap-1.5 max-sm:has-[>svg]:px-2" onClick={() => setAutoOpen(true)}>
                <WandSparkles />自动生成方案
              </Button>
              <Button variant="outline" className="h-10 bg-background/60 max-sm:gap-1.5 max-sm:has-[>svg]:px-2" onClick={() => setOpen(true)}>
                <SlidersHorizontal />高级模式
              </Button>
            </div>
          </div>
        </section>

        {/* Compact Studio & Tool Bridge Strip */}
        <section aria-label="快捷入口" className="mt-4 grid gap-3 md:grid-cols-3">
          {STUDIO_BRIDGES.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="surface-interactive group flex items-center gap-3.5 px-4 py-3.5"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground group-hover:text-primary">
                    <span>{item.title}</span>
                    <ArrowUpRight className="size-3.5 opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.desc}</p>
                </div>
              </Link>
            );
          })}
        </section>

        <AutomationWizard open={autoOpen} onOpenChange={setAutoOpen} />
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[620px]">
            <form onSubmit={submit}>
              <DialogHeader>
                <DialogTitle>高级模式 · 手动组成项目</DialogTitle>
                <DialogDescription>适合非标准结构或需要自行决定模块组成的场景。模板只创建同级实例和默认初算，不会自动分配整机需求。</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-5 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="project-name">项目名称</Label><Input id="project-name" required minLength={2} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：华东客户上下料单元" /></div>
                <div className="space-y-2"><Label htmlFor="project-code">项目编号</Label><Input id="project-code" required pattern="[A-Za-z0-9][A-Za-z0-9_-]+" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} className="mono" /></div>
                <div className="space-y-2 sm:col-span-2"><Label htmlFor="project-description">需求摘要</Label><Textarea id="project-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="客户现场、工件、节拍、空间与待确认条件…" rows={3} /></div>
                <div className="sm:col-span-2">
                  <Label>组成模板</Label>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {templates.map((template) => (
                      <button
                        key={template.key}
                        type="button"
                        aria-pressed={form.template === template.key}
                        onClick={() => setForm({ ...form, template: template.key })}
                        className={cn("flex items-center gap-3 rounded-md border p-3 text-left transition-colors hover:bg-accent/50", form.template === template.key && "border-primary/45 bg-primary/10")}
                      >
                        <template.icon className={cn("h-5 w-5 text-muted-foreground", form.template === template.key && "text-primary")} strokeWidth={1.5} />
                        <span>
                          <span className="block text-[13px] font-medium">{template.name}</span>
                          <span className="mt-1 block text-[11px] text-muted-foreground">{template.detail}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>取消</Button>
                <Button type="submit" disabled={create.isPending}>{create.isPending ? "正在生成项目…" : "创建并进入工作台"}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <dl className="my-4 grid grid-cols-2 gap-y-5 py-2 sm:my-5 sm:grid-cols-4">
          {[
            { label: "客户项目", value: stats.projects, icon: FolderKanban, suffix: "个" },
            { label: "模块实例", value: stats.modules, icon: Layers3, suffix: "个" },
            { label: "待复核项目", value: stats.review, icon: Clock3, suffix: "项" },
            { label: "冻结快照", value: stats.versions, icon: GitCommitHorizontal, suffix: "份" },
          ].map((item) => (
            <div key={item.label} className="px-3 even:border-l sm:border-l sm:px-6 sm:first:border-0 xl:px-10">
              <dt className="flex items-center gap-2 text-xs text-muted-foreground"><item.icon className="size-4" />{item.label}</dt>
              <dd className="mt-2 flex items-end gap-2">
                <span className="metric-value">{projects.data ? item.value : "—"}</span>
                <span className="text-xs text-muted-foreground">{item.suffix}</span>
              </dd>
            </div>
          ))}
        </dl>

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_310px]">
          <section className="surface min-w-0 overflow-hidden">
            <div className="space-y-3 border-b px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2.5">
                  <h2 className="text-base font-semibold">最近项目</h2>
                  <span className="text-xs text-muted-foreground">
                    {hasFilters ? `匹配 ${filteredProjects.length} / ${rows.length}` : "按更新时间排序"}
                  </span>
                </div>
                {rows.length > 0 && (
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      type="search"
                      aria-label="搜索项目名称或编号"
                      placeholder="搜索项目名称或编号…"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      className="h-8 bg-background/60 pl-8 text-xs"
                    />
                  </div>
                )}
              </div>

              {rows.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div role="group" aria-label="按项目状态筛选" className="flex flex-wrap gap-1.5">
                    {PROJECT_STATUS_FILTERS.map((item) => {
                      const active = statusFilter === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setStatusFilter(item.key)}
                          className={cn(
                            "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors",
                            active
                              ? "border-primary/60 bg-primary/15 text-primary"
                              : "border-border/70 bg-background/40 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <span>{item.label}</span>
                          <span className="mono text-[10px] opacity-80">{statusCounts[item.key]}</span>
                        </button>
                      );
                    })}
                  </div>
                  {hasFilters && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setQuery("");
                        setStatusFilter("all");
                      }}
                    >
                      <RotateCcw className="size-3" />
                      重置
                    </Button>
                  )}
                </div>
              )}
            </div>

            {projects.isLoading ? (
              <div className="space-y-3 p-5">
                {[1, 2, 3].map((row) => <div key={row} className="h-12 animate-pulse rounded bg-muted/60" />)}
              </div>
            ) : projects.error ? (
              <div className="p-8 text-center text-sm text-destructive">{projects.error.message}</div>
            ) : stats.projects === 0 ? (
              <div className="flex flex-col items-center px-6 py-12 text-center">
                <FolderKanban className="size-7 text-primary" strokeWidth={1.5} />
                <h3 className="mt-4 font-medium">还没有客户项目</h3>
                <p className="mt-2 text-xs leading-6 text-muted-foreground">从三轴 CNC、六轴机械臂或差速移动平台开始。</p>
                <Button variant="outline" className="mt-5" onClick={() => setAutoOpen(true)}>
                  自动生成第一个方案<ArrowRight />
                </Button>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                <Search className="size-6 text-muted-foreground" />
                <p className="text-xs text-muted-foreground">当前搜索或状态筛选下没有匹配的项目。</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setStatusFilter("all");
                  }}
                >
                  显示全部项目
                </Button>
              </div>
            ) : (
              <ul className="divide-y">
                {filteredProjects.map((project) => {
                  const template = templates.find((item) => item.key === project.applicationType);
                  const Icon = template?.icon ?? FolderKanban;
                  return (
                    <li key={project.id}>
                      <Link
                        to={`/projects/${project.id}`}
                        className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-4 transition-colors hover:bg-accent/35 focus-visible:outline-offset-[-2px] md:grid-cols-[minmax(0,1fr)_9rem_6rem_6.5rem_1rem] md:px-5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="hidden size-10 shrink-0 place-items-center rounded-lg border bg-muted/50 text-muted-foreground group-hover:text-primary sm:grid">
                            <Icon className="size-5" strokeWidth={1.5} />
                          </span>
                          <div className="min-w-0">
                            <h3 className="truncate font-medium group-hover:text-primary">{project.name}</h3>
                            <span className="mono mt-1 block truncate text-xs text-muted-foreground">{project.code}</span>
                          </div>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          <span className="mb-1 hidden text-foreground md:block">{template?.name ?? "自定义设备"}</span>
                          {project.modules.length} 个模块 · {project.currentVersionNo ? `V${project.currentVersionNo}` : "未冻结"}
                        </div>
                        <StatusBadge className="col-start-2 row-start-1 justify-self-end md:col-auto md:row-auto md:justify-self-start" status={project.status} />
                        <span className="mono text-right text-xs text-muted-foreground">{updatedAt.format(project.updatedAt)}</span>
                        <ArrowUpRight className="hidden size-4 text-muted-foreground group-hover:text-primary md:block" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <aside className="surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">客户试点门槛</h2>
              <span className="text-xs text-muted-foreground">已通过 {passed} / {checks.length}</span>
            </div>
            <div className="my-4 flex gap-1" aria-hidden="true">
              {checks.map((check) => (
                <span
                  key={check.key}
                  className={cn(
                    "h-1.5 flex-1 rounded-full bg-muted",
                    check.status === "passed" && "bg-emerald-400",
                    check.status === "blocked" && "bg-red-400",
                    check.status === "recorded" && "bg-sky-400",
                  )}
                />
              ))}
            </div>
            <ul className="space-y-4">
              {checks.filter((check) => check.status === "blocked" || check.status === "pending").map((check) => (
                <li key={check.key}>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[13px] font-medium">
                    {check.title}
                    <StatusBadge status={check.status} />
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{check.evidence}</p>
                </li>
              ))}
            </ul>
            <Button asChild variant="outline" className="mt-5 w-full">
              <Link to="/validation">查看全部记录与验证边界<ArrowRight /></Link>
            </Button>
          </aside>
        </div>
      </div>
    </ProductLayout>
  );
}
