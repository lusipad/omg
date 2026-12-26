import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, FileText, PackageSearch, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import ProductLayout from "@/components/ProductLayout";
import PageHeader from "@/components/PageHeader";
import StatusBadge from "@/components/StatusBadge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/providers/trpc";
import { cn } from "@/lib/utils";

const categoryNames: Record<string, string> = {
  ball_screw: "滚珠丝杠",
  linear_guide: "直线导向",
  servo_motor: "伺服电机",
  servo_drive: "伺服驱动器",
  gearbox: "精密减速器",
  encoder: "编码器",
  controller: "控制器",
  wheel: "轮体",
  safety: "安全部件",
};

const verificationFilters = [
  { key: "all", label: "全部状态" },
  { key: "source_recorded", label: "来源已记录" },
  { key: "engineer_reviewed", label: "工程师已复核" },
  { key: "supplier_confirmed", label: "供应商已确认" },
  { key: "pending", label: "待完成" },
] as const;

type VerificationFilter = (typeof verificationFilters)[number]["key"];

export default function ComponentLibrary() {
  const components = trpc.catalog.components.useQuery();
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<VerificationFilter>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const rows = useMemo(() => components.data ?? [], [components.data]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: rows.length };
    for (const item of rows) {
      counts[item.category] = (counts[item.category] ?? 0) + 1;
    }
    return counts;
  }, [rows]);

  const availableCategories = useMemo(
    () => Object.keys(categoryNames).filter((key) => (categoryCounts[key] ?? 0) > 0),
    [categoryCounts],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((component) => {
      if (categoryFilter !== "all" && component.category !== categoryFilter) return false;
      const latest = [...component.revisions].sort((a, b) => b.id - a.id)[0];
      const revStatus = latest?.verificationStatus ?? "pending";
      if (statusFilter !== "all" && revStatus !== statusFilter) return false;
      if (!needle) return true;
      return `${component.model} ${component.manufacturer.name} ${categoryNames[component.category] ?? component.category} ${latest?.revisionLabel ?? ""} ${latest?.sourceVersion ?? ""}`
        .toLowerCase()
        .includes(needle);
    });
  }, [rows, query, categoryFilter, statusFilter]);

  const selected = rows.find((component) => component.id === selectedId);
  const latestRevision = selected ? [...selected.revisions].sort((a, b) => b.id - a.id)[0] : undefined;
  const hasFilters = Boolean(query.trim()) || categoryFilter !== "all" || statusFilter !== "all";

  async function copyComponentSummary() {
    if (!selected || !latestRevision) return;
    const params = Object.entries(latestRevision.parameters as Record<string, unknown>)
      .map(([k, v]) => `  - ${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
      .join("\n");
    const summary = [
      `${selected.manufacturer.name} · ${selected.model}`,
      `类别：${categoryNames[selected.category] ?? selected.category}`,
      `最新修订：${latestRevision.revisionLabel}（状态：${latestRevision.verificationStatus}）`,
      `官方资料：${latestRevision.sourceTitle} | 版本：${latestRevision.sourceVersion || "未标明"} | 定位：${latestRevision.sourceLocator}`,
      `资料链接：${latestRevision.sourceUrl}`,
      params ? `已记录参数：\n${params}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      toast.success("已复制型号与参数摘要");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("浏览器未授予剪贴板权限，请手动复制");
    }
  }

  return (
    <ProductLayout>
      <div className="page-enter mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8">
        <PageHeader
          eyebrow="Component provenance"
          title="部件与来源"
          description="按类别、验证状态或型号核对部件的样本版本、页码和官方原文。来源已记录的部件仍需供应商确认和工程师复核。"
        />
        <section className="surface overflow-hidden">
          <div className="space-y-3 border-b p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="搜索制造商、型号或部件类别"
                  type="search"
                  className="pl-9"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索制造商、型号、修订或类别…"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span role="status" className="text-xs text-muted-foreground">
                  {components.data ? `显示 ${filtered.length} / ${rows.length} 个部件` : "—"}
                </span>
                {hasFilters && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setQuery("");
                      setCategoryFilter("all");
                      setStatusFilter("all");
                    }}
                  >
                    <RotateCcw className="size-3" />
                    重置
                  </Button>
                )}
              </div>
            </div>

            {/* Category filter chips */}
            {rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div role="group" aria-label="按部件类别筛选" className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    aria-pressed={categoryFilter === "all"}
                    onClick={() => setCategoryFilter("all")}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                      categoryFilter === "all"
                        ? "border-primary/60 bg-primary/15 text-primary"
                        : "border-border/80 bg-background/50 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    全部类别 <span className="mono text-[10px] opacity-80">{categoryCounts.all ?? 0}</span>
                  </button>
                  {availableCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={categoryFilter === cat}
                      onClick={() => setCategoryFilter(cat)}
                      className={cn(
                        "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                        categoryFilter === cat
                          ? "border-primary/60 bg-primary/15 text-primary"
                          : "border-border/80 bg-background/50 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {categoryNames[cat]}
                      <span className="mono text-[10px] opacity-80">{categoryCounts[cat]}</span>
                    </button>
                  ))}
                </div>

                {/* Verification status filter */}
                <div role="group" aria-label="按验证状态筛选" className="flex flex-wrap items-center gap-1 rounded-lg border bg-background/50 p-0.5">
                  {verificationFilters.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={statusFilter === item.key}
                      onClick={() => setStatusFilter(item.key)}
                      className={cn(
                        "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                        statusFilter === item.key
                          ? "bg-secondary text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {components.isLoading ? (
            <div className="space-y-3 p-5">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="h-12 animate-pulse rounded bg-muted/50" />
              ))}
            </div>
          ) : components.error ? (
            <div className="p-8 text-center text-destructive">{components.error.message}</div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <PackageSearch className="h-7 w-7 text-muted-foreground" strokeWidth={1.3} />
              <h3 className="mt-4 text-sm font-medium">{rows.length ? "没有匹配的部件" : "部件库等待首批官方资料"}</h3>
              <p className="mt-2 max-w-md text-xs leading-6 text-muted-foreground">
                {rows.length ? "调整类别、验证状态或搜索关键词后再试。" : "系统不会用无来源的示例数值填充商业部件库。"}
              </p>
              {hasFilters && (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-4"
                  onClick={() => {
                    setQuery("");
                    setCategoryFilter("all");
                    setStatusFilter("all");
                  }}
                >
                  重置全部筛选
                </Button>
              )}
            </div>
          ) : (
            <div className="thin-scrollbar overflow-x-auto">
              <table className="data-table max-md:block">
                <thead className="max-md:sr-only">
                  <tr>
                    <th>制造商 / 型号</th>
                    <th>类别</th>
                    <th>最新修订</th>
                    <th>样本版本</th>
                    <th>验证状态</th>
                    <th>来源</th>
                  </tr>
                </thead>
                <tbody className="max-md:block max-md:divide-y">
                  {filtered.map((component) => {
                    const revision = [...component.revisions].sort((a, b) => b.id - a.id)[0];
                    return (
                      <tr
                        key={component.id}
                        tabIndex={0}
                        role="button"
                        aria-label={`查看 ${component.manufacturer.name} ${component.model} 来源与参数`}
                        className="cursor-pointer focus-visible:bg-accent/55 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary max-md:grid max-md:grid-cols-2 max-md:items-center max-md:gap-2 max-md:p-4 max-md:[&>td]:border-0 max-md:[&>td]:p-0"
                        onClick={() => {
                          setCopied(false);
                          setSelectedId(component.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setCopied(false);
                            setSelectedId(component.id);
                          }
                        }}
                      >
                        <td className="break-words">
                          <div className="text-xs text-muted-foreground">{component.manufacturer.name}</div>
                          <div className="mono mt-1 text-sm font-medium text-foreground">{component.model}</div>
                        </td>
                        <td className="text-muted-foreground max-md:text-right">{categoryNames[component.category] ?? component.category}</td>
                        <td className="break-words">
                          <span className="text-xs text-muted-foreground md:hidden">最新修订 </span>
                          <span className="mono">{revision?.revisionLabel ?? "—"}</span>
                        </td>
                        <td className="break-words text-xs text-muted-foreground max-md:text-right">
                          <span className="md:hidden">样本版本 </span>
                          {revision?.sourceVersion || "资料未标明"}
                        </td>
                        <td>
                          <StatusBadge status={revision?.verificationStatus ?? "pending"} />
                        </td>
                        <td className="max-md:text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            tabIndex={-1}
                            className="gap-2 text-primary"
                          >
                            <FileText className="size-3.5" />
                            查看记录
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <Dialog
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
            setCopied(false);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto [overflow-wrap:anywhere] sm:max-w-[720px]">
          {selected && latestRevision && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
                  <div>
                    <DialogTitle className="mono">
                      {selected.manufacturer.name} · {selected.model}
                    </DialogTitle>
                    <DialogDescription className="mt-1">
                      {categoryNames[selected.category] ?? selected.category} / {latestRevision.revisionLabel}
                    </DialogDescription>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => void copyComponentSummary()}
                  >
                    {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                    {copied ? "已复制摘要" : "复制型号与参数摘要"}
                  </Button>
                </div>
              </DialogHeader>
              <div className="flex flex-wrap gap-2">
                <StatusBadge status={latestRevision.verificationStatus} />
                <span className="status-pill border-border bg-muted text-muted-foreground">
                  {latestRevision.sourceVersion || "样本版本未标明"}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="surface-inset p-4">
                  <div className="eyebrow">官方资料</div>
                  <div className="mt-2 text-xs leading-6">{latestRevision.sourceTitle}</div>
                  <div className="mono mt-2 text-[10px] text-muted-foreground">定位：{latestRevision.sourceLocator}</div>
                </div>
                <div className="surface-inset p-4">
                  <div className="eyebrow">来源证据</div>
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-muted-foreground">
                    {latestRevision.sourceEvidence}
                  </p>
                </div>
              </div>
              <div className="surface-inset overflow-hidden">
                <div className="border-b px-4 py-3 text-xs font-medium">已记录参数</div>
                <dl>
                  {Object.entries(latestRevision.parameters as Record<string, unknown>).map(([key, value]) => (
                    <div key={key} className="flex items-start justify-between gap-4 border-b px-4 py-3 last:border-0">
                      <dt className="mono text-[11px] text-muted-foreground">{key}</dt>
                      <dd className="mono text-right text-xs text-foreground">
                        {typeof value === "object" ? JSON.stringify(value) : String(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
              <a
                href={latestRevision.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 text-xs font-medium text-primary hover:underline"
              >
                打开制造商官方资料
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <p className="rounded-md border border-amber-400/15 bg-amber-400/[.055] p-3 text-[11px] leading-5 text-amber-200/80">
                使用边界：以上参数只按官方资料记录。采购、选型、接口兼容和实机应用仍需供应商确认及工程师复核。
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </ProductLayout>
  );
}
