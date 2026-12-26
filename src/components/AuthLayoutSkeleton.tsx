import { Skeleton } from "./ui/skeleton";

export function AuthLayoutSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载工作区…"
      className="flex min-h-screen w-full overflow-hidden bg-background"
    >
      {/* Desktop sidebar skeleton */}
      <aside className="hidden w-[280px] shrink-0 flex-col justify-between border-r border-border bg-card/40 p-4 md:flex">
        <div className="space-y-6">
          {/* Header / brand area */}
          <div className="flex h-10 items-center gap-3 px-2">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-2.5 w-16 opacity-60" />
            </div>
          </div>

          {/* Navigation items */}
          <div className="space-y-2 px-1">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg opacity-75" />
            <Skeleton className="h-10 w-full rounded-lg opacity-55" />
          </div>
        </div>

        {/* User profile footer */}
        <div className="border-t border-border/60 pt-3">
          <div className="flex items-center gap-3 px-1">
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-2.5 w-32 opacity-65" />
            </div>
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header skeleton */}
        <div className="flex h-14 items-center gap-3 border-b border-border bg-card/40 px-4 md:hidden">
          <Skeleton className="h-8 w-8 rounded-lg" />
          <Skeleton className="h-4 w-28" />
        </div>

        {/* Workspace body skeleton */}
        <div className="flex-1 space-y-5 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-3 w-28 opacity-65" />
              <Skeleton className="h-7 w-52 rounded-md" />
            </div>
            <Skeleton className="h-9 w-32 rounded-md" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="surface space-y-3 p-4">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3 w-36 opacity-65" />
            </div>
            <div className="surface space-y-3 p-4">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-24" />
              <Skeleton className="h-3 w-32 opacity-65" />
            </div>
            <div className="surface hidden space-y-3 p-4 lg:block">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-7 w-32" />
              <Skeleton className="h-3 w-28 opacity-65" />
            </div>
          </div>

          <div className="surface space-y-4 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-6 w-20 rounded-md" />
            </div>
            <Skeleton className="h-56 w-full rounded-lg opacity-80" />
          </div>
        </div>
      </div>
      <span className="sr-only">正在加载工作区…</span>
    </div>
  );
}
