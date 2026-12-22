import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { DEMO_MODE } from "@/lib/demo";
import { getDict, isLocale, pick } from "@/lib/i18n";
import { getHomeFamilies, getTopCategories, type HomeFamily } from "@/db/queries";
import { TileEditor } from "./TileEditor";

export default async function HomepageFamilies({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdmin(locale);
  const t = getDict(locale);
  const [roots, families] = await Promise.all([getTopCategories(), getHomeFamilies()]);
  const groups = new Map<string, HomeFamily[]>();
  for (const family of families) {
    if (!groups.has(family.rootPath)) groups.set(family.rootPath, []);
    groups.get(family.rootPath)!.push(family);
  }

  return (
    <main className="max-w-3xl text-sm">
      <h1 className="mb-2 text-xl font-bold">{t.homeTiles}</h1>
      <p className="mb-4">{t.tileHelp}</p>
      {roots.map(root => {
        const rows = groups.get(root.path);
        if (!rows) return null;
        return (
          <details key={root.id} className="border-t border-[var(--color-rule)]">
            <summary className="cursor-pointer py-3 font-bold">{pick(root, "name", locale)}</summary>
            <TileEditor locale={locale} root={root.id} demo={DEMO_MODE} version={rows[0].saved}
              initial={{ count: rows[0].tileCount, pins: rows.filter(f => f.pinned).map(f => f.id) }}
              families={[...rows].sort((a,b) => a.naturalOrder - b.naturalOrder)
                .map(f => ({ id: f.id, name: pick(f, "name", locale) }))} />
          </details>
        );
      })}
    </main>
  );
}
