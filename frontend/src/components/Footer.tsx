export function Footer() {
  return (
    <footer className="mt-12 border-t border-[var(--atlas-border)] pt-6 text-xs text-[var(--atlas-text-muted)]">
      <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
        <p className="flex items-center gap-2">
          {/* Same file as the tab icon; decorative, the name follows. */}
          <img src="/favicon.svg" alt="" width={20} height={20} className="h-5 w-5 shrink-0" />
          <span>
            <strong className="font-medium text-[var(--atlas-text)]">Atlas</strong> · part of{' '}
            <a
              href="https://yudistira.dev"
              target="_blank"
              rel="noreferrer"
              className="underline decoration-[var(--atlas-border)] underline-offset-4 transition-colors hover:text-[var(--atlas-text)]"
            >
              yudistira.dev
            </a>
          </span>
        </p>

        <nav aria-label="Related projects" className="flex items-center gap-4">
          <a
            href="https://github.com/JustCLE4R/atlas"
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-[var(--atlas-text)]"
          >
            GitHub
          </a>
          <a
            href="https://tools.yudistira.dev"
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-[var(--atlas-text)]"
          >
            Rhea
          </a>
          <a
            href="https://github.com/JustCLE4R/charon"
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-[var(--atlas-text)]"
          >
            Charon
          </a>
        </nav>
      </div>
    </footer>
  );
}
