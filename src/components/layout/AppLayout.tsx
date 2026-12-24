import { useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from "react";
import { ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import { isBoolean, usePersistentState } from "../../features/settings/settings";
import type { PaperTheme } from "../../types/song";
import { cn } from "../../utils/classNames";

interface AppLayoutProps extends PropsWithChildren {
  header: ReactNode;
  sidebar: ReactNode;
  /** What the sidebar's bar says next to its name on a narrow window: the selected track. */
  sidebarNote: string;
  footer: ReactNode;
  paper: PaperTheme;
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

export function AppLayout({ header, sidebar, sidebarNote, footer, paper, children }: AppLayoutProps) {
  const headerRef = useHeightVariable("--header-height");
  const footerRef = useHeightVariable("--footer-height");
  // On a narrow window the sidebar is above the score and would push it off the screen: it is
  // folded into a bar there. Beside the score (lg) it is always open.
  const [sidebarOpen, setSidebarOpen] = usePersistentState("side-panel-open", isBoolean, false);
  // On a phone it opens over the score, from the button at the bottom, and starts closed.
  const [sheetOpen, setSheetOpen] = useState(false);
  const FoldIcon = sidebarOpen ? ChevronUp : ChevronDown;

  return (
    <div data-paper={paper} className="min-h-screen w-full max-w-full overflow-x-clip bg-paper-page text-paper-ink">
      <header ref={headerRef} data-app-header className="sticky top-0 z-40 border-b border-black/60 bg-[#20242a] shadow-lg">
        {header}
      </header>

      <main className="grid min-w-0 grid-cols-[minmax(0,1fr)] lg:grid-cols-[252px_minmax(0,1fr)]">
        <aside className="min-w-0 border-r border-black/50 bg-[#292e35] lg:sticky lg:top-[var(--header-height)] lg:h-[calc(100vh_-_var(--header-height)_-_var(--footer-height))] lg:overflow-y-auto">
          <button
            type="button"
            aria-expanded={sidebarOpen}
            aria-controls="side-panel"
            onClick={() => setSidebarOpen((open) => !open)}
            className="flex h-9 w-full min-w-0 items-center gap-2 border-b border-black/40 px-3 text-left text-zinc-200 hover:bg-white/5 max-sm:hidden lg:hidden"
          >
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4 shrink-0 text-[#e5a02a]" />
            <span className="shrink-0 text-[11px] font-bold uppercase">Guitar, tracks & mixer</span>
            <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-400">{sidebarNote}</span>
            <FoldIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-zinc-400" />
          </button>
          <div
            id="side-panel"
            className={cn(
              "max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[var(--footer-height)] max-sm:top-[var(--header-height)] max-sm:z-30 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:bg-[#292e35]",
              !sheetOpen && "max-sm:hidden",
              !sidebarOpen && "sm:hidden",
              "lg:block",
            )}
          >
            {sidebar}
          </div>
        </aside>
        <section className="min-w-0 p-2.5 sm:p-3">{children}</section>
      </main>

      <footer ref={footerRef} data-app-footer className="sticky bottom-0 z-30 border-t border-black/50 bg-[#252a30] shadow-[0_-6px_18px_rgba(0,0,0,0.18)] max-sm:flex">
        <button
          type="button"
          aria-label="Guitar, tracks & mixer"
          aria-expanded={sheetOpen}
          aria-controls="side-panel"
          onClick={() => setSheetOpen((open) => !open)}
          className={cn(
            "flex w-[68px] shrink-0 flex-col items-center justify-center gap-1 low:gap-0 border-r border-white/10 text-[10px] font-bold sm:hidden",
            sheetOpen ? "bg-[#e5a02a] text-[#252a30]" : "text-zinc-200",
          )}
        >
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
          Tracks
        </button>
        <div className="min-w-0 flex-1">{footer}</div>
      </footer>
    </div>
  );
}
