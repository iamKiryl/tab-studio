import type { PropsWithChildren, ReactNode } from "react";

interface AppLayoutProps extends PropsWithChildren {
  header: ReactNode;
  sidebar: ReactNode;
  footer: ReactNode;
}

export function AppLayout({ header, sidebar, footer, children }: AppLayoutProps) {
  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#d7d9d6] text-zinc-900">
      <header className="sticky top-0 z-40 border-b border-black/60 bg-[#20242a] shadow-lg">
        {header}
      </header>

      <main className="grid min-w-0 grid-cols-[minmax(0,1fr)] lg:grid-cols-[252px_minmax(0,1fr)]">
        <aside className="min-w-0 border-r border-black/50 bg-[#292e35] lg:sticky lg:top-[116px] lg:h-[calc(100vh-174px)] lg:overflow-y-auto">
          {sidebar}
        </aside>
        <section className="min-w-0 p-2.5 sm:p-3">{children}</section>
      </main>

      <footer className="sticky bottom-0 z-30 border-t border-black/50 bg-[#252a30] shadow-[0_-6px_18px_rgba(0,0,0,0.18)]">
        {footer}
      </footer>
    </div>
  );
}
