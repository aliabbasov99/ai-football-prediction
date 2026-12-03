import { parseForm } from "./utils";
import { cn } from "@/lib/utils";

/**
 * "W D L W W" — W yaşıl, D sarı, L qırmızı.
 *
 * `form` bazada üç formada olur (`["W","W"]`, `"W D L"`, `"WWWWW"`) —
 * hamısı `parseForm` ilə bir nəticə = bir hərf vəziyyətinə gətirilir.
 */
export function FormBadge({ form, className }: { form: string; className?: string }) {
  const items = parseForm(form).slice(0, 5);
  if (items.length === 0) return null;

  const tone = (result: string) =>
    result === "W"
      ? "bg-success/15 text-success"
      : result === "D"
        ? "bg-warn/15 text-warn"
        : "bg-danger/15 text-danger";

  return (
    <div className={cn("flex items-center gap-1", className)}>
      {items.map((result, i) => (
        <span
          key={i}
          title={result === "W" ? "Qələbə" : result === "D" ? "Heç-heçə" : "Məğlubiyyət"}
          className={cn(
            "grid h-5 w-5 place-items-center rounded text-[10px] font-semibold",
            tone(result),
          )}
        >
          {result}
        </span>
      ))}
    </div>
  );
}
