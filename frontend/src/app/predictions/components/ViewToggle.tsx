"use client";

import { cn } from "@/lib/utils";

export type ViewMode = "dar" | "genis";

interface ViewToggleProps {
  mode: ViewMode;
  onChange: (mode: ViewMode) => void;
}

/**
 * Görünüm düyməsi — misli.az-dakı "DAR / GENİŞ" keçidi.
 *
 * DAR: matçlar sıx sətirlərdir, hər bazarın əmsalı satır içində görünür.
 * GENİŞ: matçlar genişlənir, aşağıda statistika açılır.
 */
export function ViewToggle({ mode, onChange }: ViewToggleProps) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
        Görünüş
      </span>
      <div className="flex rounded-md border border-line-soft bg-surface-2 p-0.5">
        {(
          [
            { id: "dar", label: "DAR" },
            { id: "genis", label: "GENİŞ" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            onClick={() => onChange(opt.id)}
            aria-pressed={mode === opt.id}
            className={cn(
              "rounded px-2.5 py-1 text-[11px] font-semibold transition-colors",
              mode === opt.id ? "bg-brand text-base" : "text-ink-faint hover:text-ink",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
