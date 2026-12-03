import { EXPORT_BG, EXPORT_SCALE } from "@/constants";
import type { CouponSelection } from "@/components/couponUtils";
import { potentialReturn, totalOdds } from "@/components/couponUtils";

/**
 * Kuponu native Canvas 2D API ilə PNG şəklində yaradır.
 *
 * html2canvas istifadə etmir — bu, xarici kitabxana olmadan, birbaşa canvas-a
 * çəkərək PNG yaradır. Nəticə daha sürətli və etibarlıdır.
 */

const WIDTH = 600 * EXPORT_SCALE;
const PADDING = 24 * EXPORT_SCALE;
const LINE_H = 22 * EXPORT_SCALE;
const HEADER_H = 56 * EXPORT_SCALE;
const ROW_H = 44 * EXPORT_SCALE;
const FOOTER_H = 80 * EXPORT_SCALE;

export function renderCouponPng(
  items: CouponSelection[],
  stake: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    const odds = totalOdds(items);
    const ret = potentialReturn(items, stake);

    // Yüksək keyfiyyət üçün ölçü
    const scale = EXPORT_SCALE;
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEADER_H + items.length * ROW_H + FOOTER_H + PADDING * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      resolve(null);
      return;
    }

    // Fon
    ctx.fillStyle = EXPORT_BG;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Başlıq
    ctx.fillStyle = "#10b981";
    ctx.font = `bold ${18 * scale}px system-ui, sans-serif`;
    ctx.fillText("⚽ Futbol Proqnoz Kuponu", PADDING, PADDING + 24 * scale);

    // Xətt
    ctx.strokeStyle = "#333";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PADDING, HEADER_H);
    ctx.lineTo(canvas.width - PADDING, HEADER_H);
    ctx.stroke();

    // Matç sətirləri
    let y = HEADER_H + PADDING + 16 * scale;
    for (const item of items) {
      // Komandalar
      ctx.fillStyle = "#f4f4f5";
      ctx.font = `${13 * scale}px system-ui, sans-serif`;
      ctx.fillText(
        `${item.homeTeam} vs ${item.awayTeam}`,
        PADDING,
        y,
      );

      // Bazar və seçim
      ctx.fillStyle = "#a1a1aa";
      ctx.font = `${11 * scale}px system-ui, sans-serif`;
      ctx.fillText(
        `${item.marketLabel} · ${item.selection}`,
        PADDING,
        y + 16 * scale,
      );

      // Əmsal
      ctx.fillStyle = "#10b981";
      ctx.font = `bold ${13 * scale}px system-ui, sans-serif`;
      ctx.textAlign = "right";
      ctx.fillText(item.odds, canvas.width - PADDING, y + 8 * scale);
      ctx.textAlign = "left";

      y += ROW_H;
    }

    // Alt hissə
    const footerY = canvas.height - FOOTER_H + 24 * scale;

    ctx.strokeStyle = "#333";
    ctx.beginPath();
    ctx.moveTo(PADDING, footerY - 8 * scale);
    ctx.lineTo(canvas.width - PADDING, footerY - 8 * scale);
    ctx.stroke();

    ctx.fillStyle = "#a1a1aa";
    ctx.font = `${12 * scale}px system-ui, sans-serif`;
    ctx.fillText(`Ümumi əmsal: ${odds.toFixed(2)}`, PADDING, footerY + 12 * scale);
    ctx.fillText(`Stake: ${stake} AZN`, PADDING, footerY + 28 * scale);

    ctx.fillStyle = "#10b981";
    ctx.font = `bold ${14 * scale}px system-ui, sans-serif`;
    ctx.fillText(`Məqsud: ${ret.toFixed(2)} AZN`, PADDING, footerY + 44 * scale);

    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}
