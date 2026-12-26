import type { ReactNode } from "react";

export default function PageHeader({ eyebrow, title, description, actions }: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="eyebrow mb-3 flex items-center gap-2 text-primary">
          <span className="h-0.5 w-5 bg-current" />{eyebrow}
        </div>
        <h1 className="display-title text-3xl font-semibold leading-tight sm:text-4xl">{title}</h1>
        {description && <p className="mt-3 max-w-3xl text-[13px] leading-6 text-muted-foreground sm:text-sm">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
