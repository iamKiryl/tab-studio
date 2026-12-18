import { useEffect, useRef, type PropsWithChildren, type ReactNode } from "react";

interface AppLayoutProps extends PropsWithChildren {
  header: ReactNode;
  sidebar: ReactNode;
  footer: ReactNode;
}

/** Publishes an element's height as a CSS variable on the root, so sticky offsets follow it. */
function useHeightVariable(name: string) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const root = document.documentElement;
    const publish = () => root.style.setProperty(name, `${node.getBoundingClientRect().height}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty(name);
    };
  }, [name]);
  return ref;
}

export function AppLayout({ header, sidebar, footer, children }: AppLayoutProps) {
  const headerRef = useHeightVariable("--header-height");
  const footerRef = useHeightVariable("--footer-height");

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#d7d9d6] text-zinc-900">
      <header ref={headerRef} data-app-header className="sticky top-0 z-40 border-b border-black/60 bg-[#20242a] shadow-lg">
        {header}
      </header>

      <main className="grid min-w-0 grid-cols-[minmax(0,1fr)] lg:grid-cols-[252px_minmax(0,1fr)]">
        <aside className="min-w-0 border-r border-black/50 bg-[#292e35] lg:sticky lg:top-[var(--header-height)] lg:h-[calc(100vh_-_var(--header-height)_-_var(--footer-height))] lg:overflow-y-auto">
          {sidebar}
        </aside>
        <section className="min-w-0 p-2.5 sm:p-3">{children}</section>
      </main>

      <footer ref={footerRef} data-app-footer className="sticky bottom-0 z-30 border-t border-black/50 bg-[#252a30] shadow-[0_-6px_18px_rgba(0,0,0,0.18)]">
        {footer}
      </footer>
    </div>
  );
}
