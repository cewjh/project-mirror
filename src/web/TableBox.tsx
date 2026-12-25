import type { ReactNode } from "react";

/** A wide table scrolls inside this box, never the page. */
export function TableBox({ children }: { children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll the box
    <section className="scroll" aria-label="Tablo" tabIndex={0}>
      {children}
    </section>
  );
}
