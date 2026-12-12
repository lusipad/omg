import { ShieldCheck } from "lucide-react";
import ProductLayout from "@/components/ProductLayout";
import PageHeader from "@/components/PageHeader";
import StatusBadge from "@/components/StatusBadge";
import { trpc } from "@/providers/trpc";
import type { ModuleField } from "@contracts/module-catalog";

const diagrams = {
  linear_axis: (
    <>
      <path d="M22 82h216v9H22zM29 47h14v35H29zM212 47h14v35h-14zM43 59h169v10H43zM43 77h169" />
      {Array.from({ length: 23 }, (_, i) => <path key={i} d={`M${48 + i * 7} 59l-4 10`} />)}
      <path fill="#22272f" stroke="currentColor" d="M94 41h72v10H94zM102 51h56v30h-56zM109 59h42v10h-42z" />
      <path stroke="currentColor" d="M78 28h104m-97-5-7 5 7 5m90-10 7 5-7 5" />
    </>
  ),
  rotary_joint: (
    <>
      <path d="M60 94h86v7H60zM72 94V55a30 30 0 0 1 60 0v39M76 86h52" />
      <path fill="#22272f" d="M96 34l87-15a12 12 0 0 1 7 23l-80 34a22 22 0 1 1-14-42Z" />
      <circle cx="186" cy="31" r="6" />
      <circle cx="102" cy="55" r="16" stroke="currentColor" />
      <circle cx="102" cy="55" r="6" />
      <path stroke="currentColor" d="M58 66A45 45 0 0 1 113 11m-5-6 6 6-8 4" />
    </>
  ),
  drive_wheel: (
    <>
      <path d="M46 38h68v39H46l-7-7V45zM114 33h18v49h-18zM132 50h32v15h-32M48 44v27m9-23h49m-49 9h49m-49 9h49" />
      <circle cx="178" cy="57" r="45" fill="#161a20" />
      <circle cx="178" cy="57" r="41" strokeWidth="4" strokeDasharray="4 4" />
      <circle cx="178" cy="57" r="32" />
      <circle cx="178" cy="57" r="24" stroke="currentColor" />
      <circle cx="178" cy="57" r="9" />
      {Array.from({ length: 8 }, (_, i) => <circle key={i} cx="178" cy="40" r="2" transform={`rotate(${i * 45} 178 57)`} />)}
      <path stroke="currentColor" d="M223 27a54 54 0 0 1 0 60m8-3-8 4-1-9" />
    </>
  ),
};

export default function ModuleLibrary() {
  const modules = trpc.catalog.modules.useQuery();
  return (
    <ProductLayout>
      <div className="page-enter mx-auto max-w-[1400px] px-4 py-7 sm:px-6 lg:px-8">
        <PageHeader eyebrow="Module catalog" title="通用模块库" description="模块版本定义输入字段和计算规则。各实例独立保存配置与部件选择，互不影响。" />
        <div className="mb-6 grid gap-4 border-y py-5 sm:grid-cols-3">
          {[{ n: "01", t: "定义", d: "名称、输入单位和规则版本" }, { n: "02", t: "组成", d: "在 CNC、机械臂或移动平台中实例化" }, { n: "03", t: "追溯", d: "配置、计算和部件修订共同冻结" }].map((item) => <div key={item.n} className="flex gap-3"><span className="mono text-xs text-primary">{item.n}</span><div><div className="text-xs font-medium">{item.t}</div><div className="mt-1 text-[11px] text-muted-foreground">{item.d}</div></div></div>)}
        </div>
        {modules.isLoading ? <div className="grid gap-4 lg:grid-cols-3">{[1, 2, 3].map((item) => <div key={item} className="h-80 animate-pulse rounded-md bg-muted/40" />)}</div> : modules.error ? <div className="surface p-8 text-center text-destructive">{modules.error.message}</div> : (
          <div className="grid items-start gap-4 md:grid-cols-3">
            {modules.data?.map((definition) => {
              const diagram = diagrams[definition.key as keyof typeof diagrams];
              const version = [...definition.versions].sort((a, b) => b.id - a.id)[0];
              const fields = version ? (version.inputSchema as { fields?: ModuleField[] }).fields ?? [] : [];
              return <article key={definition.id} className="surface overflow-hidden">
                <div className="border-b p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-muted-foreground">{definition.family}</div>
                    {version && <StatusBadge status={version.status} />}
                  </div>
                  {diagram && (
                    <div className="engineering-grid mt-4 rounded-lg border px-1 py-2">
                      <svg viewBox="0 0 260 114" aria-hidden="true" className="mx-auto h-28 w-full text-primary" fill="none" stroke="#bbc4d2" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round">
                        {diagram}
                      </svg>
                    </div>
                  )}
                  <h2 className="display-title mt-5 text-xl font-semibold">{definition.name}</h2>
                  <p className="mt-3 text-xs leading-6 text-muted-foreground md:min-h-24 xl:min-h-[4.5rem] 2xl:min-h-12">{definition.description}</p>
                </div>
                <div className="grid grid-cols-2 border-b text-center"><div className="border-r p-3"><div className="eyebrow">模块版本</div><div className="mono mt-1.5 text-xs">V{version?.version ?? "—"}</div></div><div className="p-3"><div className="eyebrow">规则版本</div><div className="mono mt-1.5 text-xs">{version?.ruleVersion ?? "—"}</div></div></div>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-xs font-medium hover:bg-accent/30"><span>输入字段与单位</span><span className="mono text-[10px] text-muted-foreground group-open:hidden">展开 +</span><span className="mono hidden text-[10px] text-muted-foreground group-open:inline">收起 −</span></summary>
                  <div className="border-t">{fields.map((field) => <div key={field.key} className="border-b px-5 py-3 last:border-0"><div className="flex items-center justify-between gap-3"><span className="text-xs">{field.label}</span><span className="mono text-[10px] text-primary">{field.unit}</span></div><div className="mono mt-1 text-[10px] text-muted-foreground">{field.key}</div><p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">{field.description}</p></div>)}</div>
                </details>
                <div className="flex gap-2 border-t bg-muted/20 px-5 py-3 text-[11px] leading-5 text-muted-foreground"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />初算输出不自动等同于合格选型，警告与假设随每次计算保存。</div>
              </article>;
            })}
          </div>
        )}
      </div>
    </ProductLayout>
  );
}
