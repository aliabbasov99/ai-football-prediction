"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Copy,
  Download,
  Link2,
  Receipt,
  Share2,
  Ticket,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { CouponItemRow } from "@/components/CouponItemRow";
import {
  hasConflictingSelections,
  potentialReturn,
  totalOdds,
  type CouponSelection,
} from "@/components/couponUtils";
import { useCoupon } from "@/context/CouponContext";
import { DUR, EASE_OUT } from "@/components/motion";
import { FacebookIcon, TelegramIcon, TwitterIcon, WhatsAppIcon } from "@/components/BrandIcons";
import { renderCouponPng } from "@/lib/couponExport";

export function CouponPanel() {
  const { items, stake, setStake, isOpen, close, remove, clear } = useCoupon();
  const panelRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [copied, setCopied] = useState(false);
  const reduce = useReducedMotion();

  const conflict = hasConflictingSelections(items);
  const odds = totalOdds(items);
  const ret = potentialReturn(items, stake);

  const backdropExit = reduce ? undefined : { opacity: 0 };
  const conflictExit = reduce ? undefined : { opacity: 0, height: 0 };
  const shareExit = reduce ? undefined : { opacity: 0, height: 0 };

  /* ---- PNG ixrac (Canvas 2D API) ---- */
  async function exportPng() {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await renderCouponPng(items, stake);
      if (!blob) return;
      const link = document.createElement("a");
      link.download = `kupon-${Date.now()}.png`;
      link.href = URL.createObjectURL(blob);
      link.click();
      URL.revokeObjectURL(link.href);
    } catch {
      alert("PNG ixracı alına bilmədi.");
    } finally {
      setExporting(false);
    }
  }

  /* ---- Android native paylaşma (Web Share API) ---- */
  async function shareNative() {
    if (items.length === 0) return;
    const text = buildShareText(items, odds, ret, stake);
    const url = typeof window !== "undefined" ? window.location.href : "";

    try {
      // PNG faylı yaradıb native paylaşma ilə göndərmək (Android-da işləyir)
      const blob = await renderCouponPng(items, stake);
      if (blob && navigator.canShare) {
        const file = new File([blob], "kupon.png", { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: "Futbol Proqnoz Kuponu", text, url, files: [file] });
          return;
        }
      }
      // Şəkil dəstəklənmirsə yalnız mətn paylaş
      if (navigator.share) {
        await navigator.share({ title: "Futbol Proqnoz Kuponu", text, url });
        return;
      }
    } catch (e) {
      // İstifəçi paylaşımı ləğv etdirsə, heç nə etmə
      if (e instanceof Error && e.name === "AbortError") return;
    }

    // Web Share API yoxdursa kopyalama fallback
    await copyToClipboard();
  }

  /* ---- Paylaşma mətni ---- */
  function buildShareText(
    list: CouponSelection[],
    total: number,
    potential: number,
    amount: number,
  ): string {
    if (list.length === 0) return "";
    const lines = list.map(
      (i) =>
        "\u2022 " +
        i.homeTeam +
        " vs " +
        i.awayTeam +
        " \u2014 " +
        i.marketLabel +
        " " +
        i.selection +
        " @ " +
        i.odds,
    );
    return [
      "\u26BD Futbol Proqnoz Kuponu",
      ...lines,
      "",
      "\u039Cmumi \u0259msal: " + total.toFixed(2),
      "Stake: " + amount + " AZN",
      "\u039C\u0259qsud: " + potential.toFixed(2) + " AZN",
      "",
      "ai-football-prediction",
    ].join("\n");
  }

  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(
        buildShareText(items, odds, ret, stake) +
          "\n" +
          (typeof window !== "undefined" ? window.location.href : ""),
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert("Kopyalamaq mümkün olmadı.");
    }
  }

  const shareLinks = [
    {
      label: "WhatsApp",
      href: "https://wa.me/?text=" + encodeURIComponent(buildShareText(items, odds, ret, stake)),
      color: "hover:bg-green-600/15 hover:text-green-600",
      Icon: WhatsAppIcon,
    },
    {
      label: "Telegram",
      href:
        "https://t.me/share/url?url=" +
        encodeURIComponent(typeof window !== "undefined" ? window.location.href : ""),
      color: "hover:bg-blue-500/15 hover:text-blue-500",
      Icon: TelegramIcon,
    },
    {
      label: "Twitter",
      href:
        "https://twitter.com/intent/tweet?text=" +
        encodeURIComponent(buildShareText(items, odds, ret, stake)),
      color: "hover:bg-sky-500/15 hover:text-sky-500",
      Icon: TwitterIcon,
    },
    {
      label: "Facebook",
      href:
        "https://www.facebook.com/sharer/sharer.php?u=" +
        encodeURIComponent(typeof window !== "undefined" ? window.location.href : ""),
      color: "hover:bg-blue-700/15 hover:text-blue-700",
      Icon: FacebookIcon,
    },
  ];

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={backdropExit}
            transition={{ duration: DUR.base, ease: EASE_OUT }}
            onClick={close}
            className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm"
            aria-hidden
          />
        )}
      </AnimatePresence>

      <motion.aside
        initial={false}
        animate={{ x: isOpen ? 0 : "100%" }}
        transition={{ duration: DUR.slow, ease: EASE_OUT }}
        className="coupon-export fixed right-0 top-0 z-50 flex h-full w-full max-w-sm flex-col border-l border-line bg-base"
        aria-hidden={!isOpen}
      >
        <div className="flex items-center justify-between border-b border-line bg-surface/60 px-4 py-3 backdrop-blur-sm">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Ticket className="h-4 w-4 text-brand" strokeWidth={2.25} />
            Kupon
            {items.length > 0 && (
              <span className="pill badge-muted">{items.length}</span>
            )}
          </h2>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowShare((v) => !v)}
              className="btn btn-ghost !px-2 !py-1.5"
              aria-label="Paylaş"
              title="Paylaş"
            >
              <Share2 className="h-4 w-4" strokeWidth={2.25} />
            </button>
            <button
              onClick={close}
              className="btn btn-ghost !px-2 !py-1.5"
              aria-label="Bağla"
            >
              <X className="h-4 w-4" strokeWidth={2.25} />
            </button>
          </div>
        </div>

        <AnimatePresence>
          {showShare && items.length > 0 && (
            <motion.div
              initial={reduce ? false : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={shareExit}
              transition={{ duration: DUR.base, ease: EASE_OUT }}
              className="border-b border-line bg-surface/60 px-4 py-3 backdrop-blur-sm"
            >
              <p className="mb-2 text-xs font-medium text-ink-muted">Paylaş</p>
              <div className="flex flex-wrap gap-2">
                {shareLinks.map((s) => (
                  <a
                    key={s.label}
                    href={s.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={s.label}
                    className={
                      "grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface-2 transition-colors " +
                      s.color
                    }
                  >
                    <s.Icon className="h-4 w-4" />
                  </a>
                ))}
                <button
                  onClick={shareNative}
                  title="Cihaz paylaşması (PNG ilə)"
                  className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface-2 transition-colors hover:bg-brand/15 hover:text-brand"
                >
                  <Share2 className="h-4 w-4" />
                </button>
                <button
                  onClick={copyToClipboard}
                  title="Kopyala"
                  className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface-2 transition-colors hover:bg-brand/15 hover:text-brand"
                >
                  {copied ? (
                    <Link2 className="h-4 w-4 text-brand" strokeWidth={2.25} />
                  ) : (
                    <Copy className="h-4 w-4" strokeWidth={2.25} />
                  )}
                </button>
              </div>
              {copied && <p className="mt-1.5 text-[11px] text-success">Kopyalandı!</p>}
            </motion.div>
          )}
        </AnimatePresence>

        <div ref={panelRef} className="flex min-h-0 flex-1 flex-col bg-surface/50">
          <div className="flex-1 space-y-2 overflow-y-auto p-4">
            {items.length === 0 ? (
              <div className="grid place-items-center gap-3 py-16 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-xl border border-line bg-surface-2">
                  <Ticket className="h-6 w-6 text-ink-faint" strokeWidth={1.75} />
                </span>
                <p className="text-sm font-medium text-ink">Kupon boşdur</p>
                <p className="max-w-[240px] text-xs leading-relaxed text-ink-faint">
                  Proqnozlar səhifəsində əmsal seçdikdə məhsullar burada toplanacaq.
                </p>
              </div>
            ) : (
              items.map((item) => (
                <CouponItemRow key={item.key} item={item} onRemove={remove} />
              ))
            )}
          </div>

          {items.length > 0 && (
            <div className="space-y-4 border-t border-line bg-surface/80 p-4 backdrop-blur-sm">
              <AnimatePresence>
                {conflict && (
                  <motion.p
                    initial={reduce ? false : { opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={conflictExit}
                    transition={{ duration: DUR.base, ease: EASE_OUT }}
                    className="flex items-start gap-2 overflow-hidden rounded-lg border border-warn/30 bg-warn/10 p-2.5 text-xs leading-relaxed text-warn"
                  >
                    <TriangleAlert
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      strokeWidth={2.25}
                    />
                    <span>
                      Eyni matçda bir-birini əks edən seçimlər var (məs. 1 və 2). Bu kupon
                      uğurlu ola bilməz.
                    </span>
                  </motion.p>
                )}
              </AnimatePresence>

              <label className="block text-xs font-medium text-ink-muted">
                Stake (AZN)
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={stake}
                  onChange={(e) => setStake(Math.max(0, Number(e.target.value) || 0))}
                  className="input mt-1.5 !font-semibold"
                />
              </label>

              <div className="card-inset space-y-1.5 p-3 text-sm">
                <div className="flex justify-between text-ink-muted">
                  <span>Ümumi əmsal</span>
                  <span className="font-semibold tabular-nums text-ink">
                    {odds.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between text-ink-muted">
                  <span>Məqsud</span>
                  <span className="font-semibold tabular-nums text-success">
                    {ret.toFixed(2)} AZN
                  </span>
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={exportPng}
                  disabled={exporting}
                  className="btn btn-ghost flex-1"
                  title="PNG olaraq endir"
                >
                  <Download className="h-4 w-4" strokeWidth={2.25} />
                  {exporting ? "İxrac…" : "PNG"}
                </button>
                <button
                  onClick={() => setShowShare((v) => !v)}
                  className="btn btn-ghost flex-1"
                  title="Paylaş"
                >
                  <Share2 className="h-4 w-4" strokeWidth={2.25} />
                  Paylaş
                </button>
                <button onClick={clear} className="btn btn-danger" title="Təmizlə">
                  <Trash2 className="h-4 w-4" strokeWidth={2.25} />
                </button>
              </div>

              <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-faint">
                <Receipt className="h-3 w-3" strokeWidth={2.25} />
                Bu proqnozlar məlumat üçündür, məsləhət deyil
              </p>
            </div>
          )}
        </div>
      </motion.aside>
    </>
  );
}
