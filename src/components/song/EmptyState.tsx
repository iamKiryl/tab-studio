interface EmptyStateProps {
  title: string;
  detail: string;
}

export function EmptyState({ title, detail }: EmptyStateProps) {
  return (
    <div className="flex min-h-[220px] items-center justify-center rounded-lg border border-dashed border-paper-edge bg-paper-sheet px-6 text-center">
      <div className="max-w-md">
        <h3 className="text-base font-semibold text-paper-ink">{title}</h3>
        <p className="mt-2 text-sm leading-6 text-paper-muted">{detail}</p>
      </div>
    </div>
  );
}
