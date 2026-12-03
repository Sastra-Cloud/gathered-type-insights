import type { SectionProps } from "../types";

export function Section({ title, description, detail, aside, children }: SectionProps) {
  if (detail || aside) {
    return (
      <section className="bg-card rounded-xl p-4 elevation-panel sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{title}</h2>
            {detail}
          </div>
          {aside}
        </div>
        {children}
      </section>
    );
  }

  return (
    <section className="bg-card rounded-xl p-5 elevation-panel sm:p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      {description ? <p className="text-muted-foreground mt-1 mb-5 text-[13px]">{description}</p> : null}
      {children}
    </section>
  );
}
