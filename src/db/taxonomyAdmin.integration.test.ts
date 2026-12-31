import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { saveHomeSelection, getHomeFamilies, getSitemapCatalog, getFamilyBySlug, search, suggest } from "./queries";
import { sql } from "./index";
import { pick } from "@/lib/locale";
import type { HomeSelection } from "@/lib/homeTiles";
import {
  createCategory,
  createFamily,
  createFamilyForCategory,
  getAdminTaxonomyNodes,
  saveAdminTaxonomyChanges,
  updateCatalogCategory,
  updateCatalogFamily,
} from "./familyQueries";

function assertLocalDatabase(): void {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is required for the taxonomy integration test");
  const { hostname } = new URL(raw);
  if (hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error(`Refusing to run taxonomy integration tests against non-local host: ${hostname}`);
  }
}

/** Saves as an editor that has just loaded the page would. */
async function saveFresh(root: number, selection: HomeSelection): Promise<boolean> {
  const [row] = await sql<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${"home-tiles:" + root}`;
  const seen = row?.value ?? null;
  return (await saveHomeSelection(root, selection, seen)) !== null;
}

test("taxonomy creation rules and page-level save are enforced transactionally", async () => {
  assertLocalDatabase();
  const suffix = randomUUID().slice(0, 8);
  let rootId: number | null = null;

  try {
    const root = await createCategory(null, `Taxonomy Test ${suffix}`, `Taxonomy Test ${suffix}`);
    assert.equal(root.ok, true);
    if (!root.ok) return;
    rootId = root.id;

    const [storedRoot] = await sql<{ isVisible: boolean }[]>`
      SELECT is_visible AS "isVisible" FROM categories WHERE id = ${root.id}
    `;
    assert.equal(storedRoot.isVisible, false, "new empty categories must not become public dead ends");

    const child = await createCategory(root.id, "Child", "Child");
    assert.equal(child.ok, true);
    if (!child.ok) return;

    assert.deepEqual(await createFamily(root.id, "Blocked Family", "Blocked Family"), {
      ok: false,
      reason: "has-subcategories",
    });

    await sql`DELETE FROM categories WHERE id = ${child.id}`;
    const first = await createFamily(root.id, "First Family", "First Family");
    const second = await createFamily(root.id, "Second Family", "Second Family");
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;

    assert.deepEqual(await createCategory(root.id, "Blocked Child", "Blocked Child"), {
      ok: false,
      reason: "has-families",
    });
    assert.deepEqual(await createFamily(root.id, "  FIRST   family ", "duplicate"), {
      ok: false,
      reason: "duplicate-name",
    });

    const nodes = await getAdminTaxonomyNodes();
    const rootNode = nodes.find((node) => node.kind === "category" && node.id === root.id);
    assert.equal(rootNode?.familyCount, 2);

    assert.equal(
      await saveAdminTaxonomyChanges(
        [{ kind: "family", parentId: root.id, orderedIds: [second.id, first.id] }],
        [{
          kind: "category",
          id: root.id,
          aboutEn: "Saved together",
          aboutFa: "",
        }],
        [
          { kind: "category", id: root.id, isVisible: true },
          { kind: "family", id: first.id, isVisible: false },
        ],
      ),
      true,
    );
    const ordered = await sql<{ id: number }[]>`
      SELECT id FROM product_families WHERE category_id = ${root.id} ORDER BY sort, id
    `;
    assert.deepEqual(ordered.map((row) => row.id), [second.id, first.id]);
    const [savedRoot] = await sql<{ isVisible: boolean }[]>`
      SELECT is_visible AS "isVisible" FROM categories WHERE id = ${root.id}
    `;
    const [savedFamily] = await sql<{ isVisible: boolean }[]>`
      SELECT is_visible AS "isVisible" FROM product_families WHERE id = ${first.id}
    `;
    assert.equal(savedRoot.isVisible, true);
    assert.equal(savedFamily.isVisible, false);

    // One missing sibling makes the whole transaction stale; the content and
    // visibility edits beside it must not land either.
    assert.equal(
      await saveAdminTaxonomyChanges(
        [{ kind: "family", parentId: root.id, orderedIds: [first.id] }],
        [{
          kind: "category",
          id: root.id,
          aboutEn: "MUST NOT LAND",
          aboutFa: "",
        }],
        [
          { kind: "category", id: root.id, isVisible: false },
          { kind: "family", id: first.id, isVisible: true },
        ],
      ),
      false,
    );
    const [afterStale] = await sql<{ aboutEn: string; isVisible: boolean }[]>`
      SELECT about_en AS "aboutEn", is_visible AS "isVisible"
      FROM categories WHERE id = ${root.id}
    `;
    const [familyAfterStale] = await sql<{ isVisible: boolean }[]>`
      SELECT is_visible AS "isVisible" FROM product_families WHERE id = ${first.id}
    `;
    assert.equal(afterStale.aboutEn, "Saved together");
    assert.equal(afterStale.isVisible, true);
    assert.equal(familyAfterStale.isVisible, false);

    // A category with only hidden stock must also disappear from the sitemap.
    await sql`UPDATE product_families SET product_count = 1 WHERE id = ${first.id}`;
    const [fixture] = await sql`SELECT c.path, f.slug FROM product_families f
      JOIN categories c ON c.id = f.category_id WHERE f.id = ${first.id}`;
    async function checkPublished(expected: boolean) {
      const catalog = await getSitemapCatalog();
      assert.equal(catalog.categoryPaths.includes(fixture.path), expected);
      assert.equal(catalog.familySlugs.includes(fixture.slug), expected);
      assert.equal((await getHomeFamilies()).some((f) => f.slug === fixture.slug), expected);
      assert.equal(Boolean(await getFamilyBySlug(fixture.slug)), expected);
    }
    await checkPublished(false);
    await sql`UPDATE product_families SET is_visible = true WHERE id = ${first.id}`;
    await checkPublished(true);
    await sql`UPDATE product_families SET product_count = 1, is_visible = true WHERE id = ${second.id}`;
    const home = async () => (await getHomeFamilies()).filter(row => row.rootPath === fixture.path);
    assert.deepEqual((await home()).map(row => row.id), [second.id, first.id]);
    assert.equal(await saveFresh(root.id, { count: 1, pins: [first.id] }), true);
    assert.deepEqual((await home()).map(row => [row.id, row.tileCount, row.pinned]),
      [[first.id, 1, true], [second.id, 1, false]]);
    await sql`UPDATE product_families SET is_visible = false WHERE id = ${first.id}`;
    assert.deepEqual((await home()).map(row => row.id), [second.id]);
    assert.equal(await saveFresh(root.id, { count: 1, pins: [first.id] }), false);
    await sql`UPDATE product_families SET is_visible = true WHERE id = ${first.id}`;
    assert.equal(await saveFresh(root.id, { count: 5, pins: [] }), true);
    assert.deepEqual((await home()).map(row => row.id), [second.id, first.id]);
    await sql`UPDATE categories SET is_visible = false WHERE id = ${root.id}`;
    await checkPublished(false);
  } finally {
    if (rootId !== null) {
      await sql`DELETE FROM app_settings WHERE key = ${"home-tiles:" + rootId}`;
      // Exact test-owned root; its empty families cascade with it.
      await sql`DELETE FROM categories WHERE id = ${rootId}`;
    }
  }
});

test("hidden ancestors override homepage selections, search and sitemap visibility", async () => {
  assertLocalDatabase();
  const name = `Discovery ${randomUUID().slice(0, 8)}`;
  // The seeded catalog publishes this very slug, which would hide a missing
  // guard: free it for the length of the test.
  const freed = `freed-${randomUUID().slice(0, 8)}`;
  await sql`UPDATE product_families SET slug = ${freed} WHERE slug = 'air-pressure-regulators'`;
  const root = await createCategory(null, name, name);
  assert.ok(root.ok);
  try {
    const child = await createCategory(root.id, name + " child", name);
    assert.ok(child.ok);
    const family = await createFamily(child.id, "Air Pressure Regulators", name);
    assert.ok(family.ok);
    assert.notEqual(family.slug, "air-pressure-regulators");
    await sql`UPDATE categories SET is_visible = true WHERE id IN (${root.id}, ${child.id})`;
    await sql`UPDATE product_families SET is_visible = true, product_count = 1 WHERE id = ${family.id}`;
    const selection = { count: 1, pins: [family.id] };
    assert.equal(await saveFresh(root.id, selection), true);
    assert.equal(await saveFresh(child.id, selection), false);
    const [leaf] = await sql`SELECT path FROM categories WHERE id = ${child.id}`;
    for (const visible of [true, false]) {
      await sql`UPDATE categories SET is_visible = ${visible} WHERE id = ${root.id}`;
      const catalog = await getSitemapCatalog();
      assert.equal(catalog.categoryPaths.includes(leaf.path), visible);
      assert.equal(catalog.familySlugs.includes(family.slug), visible);
      assert.equal((await getHomeFamilies()).some(f => f.id === family.id), visible);
      assert.equal((await search(name)).families.some(f => f.id === family.id), visible);
      assert.equal((await suggest(name)).some(f => f.type === "family" && f.slug === family.slug), visible);
      assert.equal(await saveFresh(root.id, selection), visible);
    }
  } finally {
    await sql`DELETE FROM app_settings WHERE key = ${"home-tiles:" + root.id}`;
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
    await sql`UPDATE product_families SET slug = 'air-pressure-regulators' WHERE slug = ${freed}`;
  }
});

test("a homepage selection saved from an outdated page is refused, not written over", async () => {
  assertLocalDatabase();
  const name = `Stale ${randomUUID().slice(0, 8)}`;
  const root = await createCategory(null, name, name);
  assert.ok(root.ok);
  try {
    const family = await createFamily(root.id, name, name);
    assert.ok(family.ok);
    await sql`UPDATE categories SET is_visible = true WHERE id = ${root.id}`;
    await sql`UPDATE product_families SET is_visible = true, product_count = 1 WHERE id = ${family.id}`;
    // Two people open the page before anything has been saved.
    const first = await saveHomeSelection(root.id, { count: 3, pins: [family.id] }, null);
    assert.ok(first);
    assert.equal(await saveHomeSelection(root.id, { count: 7, pins: [] }, null), null);
    // The first can go on saving without reloading.
    const second = await saveHomeSelection(root.id, { count: 4, pins: [] }, first);
    assert.ok(second);
    assert.equal(await saveHomeSelection(root.id, { count: 8, pins: [] }, first), null);
    assert.equal((await getHomeFamilies()).find((row) => row.id === family.id)?.saved, second);
  } finally {
    await sql`DELETE FROM app_settings WHERE key = ${"home-tiles:" + root.id}`;
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
  }
});

test("an editor always opens on an order and the version that order came from", async () => {
  assertLocalDatabase();
  const name = `Pair ${randomUUID().slice(0, 8)}`;
  const root = await createCategory(null, name, name);
  assert.ok(root.ok);
  try {
    const ids: number[] = [];
    for (const suffix of ["a", "b", "c"]) {
      const family = await createFamily(root.id, `${name} ${suffix}`, name);
      assert.ok(family.ok);
      ids.push(family.id);
    }
    await sql`UPDATE categories SET is_visible = true WHERE id = ${root.id}`;
    await sql`UPDATE product_families SET is_visible = true, product_count = 1 WHERE id = ANY(${ids})`;
    const [{ path }] = await sql<{ path: string }[]>`SELECT path FROM categories WHERE id = ${root.id}`;
    const open = async () => (await getHomeFamilies()).filter((row) => row.rootPath === path);
    assert.deepEqual((await open()).map((row) => row.saved), [null, null, null]);

    // One person saves again and again while others keep opening the page.
    const orders = [
      { count: 2, pins: [ids[2], ids[0]] },
      { count: 3, pins: [ids[1]] },
      { count: 4, pins: [ids[0], ids[1], ids[2]] },
    ];
    let saved = await saveHomeSelection(root.id, orders[0], null);
    let saving = true;
    const writer = (async () => {
      try {
        for (let i = 1; i <= 150; i++) {
          saved = await saveHomeSelection(root.id, orders[i % orders.length], saved);
          assert.ok(saved, "a person's own consecutive saves are accepted");
        }
      } finally {
        saving = false;
      }
    })();
    const versions = new Set<string>();
    const reader = async () => {
      while (saving) {
        const rows = await open();
        assert.ok(rows[0].saved);
        versions.add(rows[0].saved);
        assert.deepEqual(
          { count: rows[0].tileCount, pins: rows.filter((row) => row.pinned).map((row) => row.id) },
          JSON.parse(rows[0].saved),
        );
        assert.ok(rows.slice(1).every((row) => row.saved === null), "sent once per category");
      }
    };
    await Promise.all([writer, reader(), reader(), reader()]);
    assert.ok(versions.size > 1, "the readers saw the order change");
  } finally {
    await sql`DELETE FROM app_settings WHERE key = ${"home-tiles:" + root.id}`;
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
  }
});

test("a family named only in English is found by its Persian search word, and still shows English", async () => {
  assertLocalDatabase();
  const name = `Terms ${randomUUID().slice(0, 8)}`;
  const root = await createCategory(null, name, name);
  assert.ok(root.ok);
  try {
    const family = await createFamily(root.id, "Strainer", "");
    assert.ok(family.ok);
    await sql`UPDATE categories SET is_visible = true WHERE id = ${root.id}`;
    await sql`UPDATE product_families SET is_visible = true, product_count = 1 WHERE id = ${family.id}`;
    const found = async () => (await search("صافی صنعتی")).families.some((f) => f.id === family.id);
    const suggested = async () =>
      (await suggest("صافی")).some((s) => s.type === "family" && s.slug === family.slug);
    // Persian left empty, or the same as the English: found either way.
    for (const stored of ["", "Strainer"]) {
      await sql`UPDATE product_families SET name_fa = ${stored} WHERE id = ${family.id}`;
      assert.equal(await found(), true);
      assert.equal(await suggested(), true);
      // The word helped the search only. The result carries what staff entered.
      const hit: { nameEn: string; nameFa: string } | undefined = (await search("صافی صنعتی")).families.find((f) => f.id === family.id);
      assert.equal(hit?.nameFa, stored);
      assert.equal(pick(hit!, "name", "fa"), "Strainer");
    }
    // A name sales typed is searched as typed, so the search word stops applying.
    await sql`UPDATE product_families SET name_fa = 'فیلتر ویژه' WHERE id = ${family.id}`;
    assert.equal(await found(), false);
    assert.equal(await suggested(), false);

    // The search word is written with a half-space; most people type a space.
    await sql`UPDATE categories SET name_en = 'Industrial Pumps', name_fa = 'Industrial Pumps' WHERE id = ${root.id}`;
    for (const typed of ["پمپ\u200cهای صنعتی", "پمپ های صنعتی"]) {
      assert.equal((await search(typed)).categories.some((c) => c.id === root.id), true, typed);
    }
  } finally {
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
  }
});

test("Persian search ignores half-spaces, extra spaces and Arabic letters, and still hides what is hidden", async () => {
  assertLocalDatabase();
  const tag = randomUUID().slice(0, 8);
  const half = "\u200c";
  const root = await createCategory(null, `Folding ${tag}`, `Folding ${tag}`);
  assert.ok(root.ok);
  try {
    const family = await createFamily(root.id, `Widget ${tag}`, `قطعه${half}های نمونه`);
    assert.ok(family.ok);
    await sql`UPDATE categories SET is_visible = true WHERE id = ${root.id}`;
    await sql`UPDATE product_families SET is_visible = true, product_count = 2 WHERE id = ${family.id}`;
    // Neither product repeats the family's name, so only their own text finds them.
    const parts = [`FOLD-${tag}-1`, `FOLD-${tag}-2`];
    const texts = [`یک${half}بارمصرف${half}شده زردآلویی`, "كيفيت زردآلويي ۷۷۳۱"];
    for (const [i, part] of parts.entries()) {
      await sql`INSERT INTO products (part_number, family_id, specs, price_cents, pack_qty, in_stock, search_text, sort)
        VALUES (${part}, ${family.id}, '{}', 0, 1, true, ${texts[i]}, ${i})`;
    }
    const spellings = [
      `قطعه${half}های نمونه`, "قطعه های نمونه", "  قطعه   های  نمونه ", `قطعه${half}هاي نمونه`, "قطعه هاي نمونه",
    ];
    const names = async (typed: string) => {
      const [results, suggestions] = [await search(typed), await suggest(typed)];
      return {
        families: results.families.map((f) => f.id),
        products: results.products.map((p) => p.partNumber),
        suggested: suggestions.map((s) => (s.type === "product" ? s.partNumber : s.type === "family" ? s.slug : s.path)),
      };
    };
    const expected = await names(spellings[0]);
    assert.equal(expected.families[0], family.id, "the exact name leads");
    assert.ok(expected.suggested.includes(family.slug));
    assert.deepEqual(expected.products.slice(0, 2).sort(), parts);
    for (const typed of spellings.slice(1)) assert.deepEqual(await names(typed), expected, typed);
    // Run together, it is one long word: the same family leads, with looser matches after it.
    assert.equal((await names("قطعههای نمونه")).families[0], family.id);

    // Words found only in a product's own text, stored either way.
    // Only this test's own: a number can also resemble a seeded part number.
    const products = async (typed: string) =>
      (await search(typed)).products.map((p) => p.partNumber).filter((part) => parts.includes(part));
    assert.deepEqual(await products("یک بارمصرف شده زردآلویی"), [parts[0]]);
    assert.deepEqual(await products(`يك${half}بارمصرف${half}شده زردآلويي`), [parts[0]]);
    assert.deepEqual(await products("کیفیت زردآلویی ۷۷۳۱"), [parts[1]]);
    assert.deepEqual(await products("کیفیت زردآلویی 7731"), [parts[1]]);
    // Every word still has to match.
    assert.deepEqual(await products("یک بارمصرف شده ناموجودواژه"), []);

    // What sales typed is stored as typed.
    const [stored] = await sql<{ name: string }[]>`SELECT name_fa AS name FROM product_families WHERE id = ${family.id}`;
    assert.equal(stored.name, `قطعه${half}های نمونه`);

    // Hidden by itself, then by its category.
    for (const hide of [
      () => sql`UPDATE product_families SET is_visible = false WHERE id = ${family.id}`,
      () => sql`UPDATE categories SET is_visible = false WHERE id = ${root.id}`,
    ]) {
      await hide();
      for (const typed of [...spellings, "یک بارمصرف شده زردآلویی", parts[0]]) {
        const seen = await names(typed);
        assert.equal(seen.families.includes(family.id), false, typed);
        assert.equal(seen.products.some((part) => parts.includes(part)), false, typed);
        assert.equal(seen.suggested.some((s) => s === family.slug || parts.includes(s)), false, typed);
      }
      await sql`UPDATE product_families SET is_visible = true WHERE id = ${family.id}`;
    }
  } finally {
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
    await sql`DELETE FROM retired_part_numbers WHERE part_number LIKE ${`FOLD-${tag}-%`}`;
  }
});

test("English and part-number searches rank as before, whichever keyboard typed the number", async () => {
  assertLocalDatabase();
  const tag = randomUUID().replace(/\D/g, "").slice(0, 5).padEnd(5, "7");
  const root = await createCategory(null, `Ranking ${tag}`, `Ranking ${tag}`);
  assert.ok(root.ok);
  try {
    const exact = await createFamily(root.id, `Quillback Valve ${tag}`, "شیر نمونه");
    const loose = await createFamily(root.id, `Large Quillback Valves ${tag} Kit`, "کیت نمونه");
    assert.ok(exact.ok && loose.ok);
    await sql`UPDATE categories SET is_visible = true WHERE id = ${root.id}`;
    await sql`UPDATE product_families SET is_visible = true, product_count = 1 WHERE id IN (${exact.id}, ${loose.id})`;
    const part = `QB${tag}-M8`;
    await sql`INSERT INTO products (part_number, family_id, specs, price_cents, pack_qty, in_stock, search_text, sort)
      VALUES (${part}, ${exact.id}, '{}', 0, 1, true, ${`${part} ASTM A105 1/2-13 -20 to 250`}, 0)`;
    const families = async (typed: string) =>
      (await search(typed)).families.map((f) => f.id).filter((id) => id === exact.id || id === loose.id);
    for (const typed of [`Quillback Valve ${tag}`, `  quillback   valve ${tag} `, `QUILLBACK-VALVE ${tag}`]) {
      assert.deepEqual(await families(typed), [exact.id, loose.id], typed);
    }
    const persianDigits = part.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
    for (const typed of [part, part.toLowerCase(), persianDigits, `\u200e${part}`]) {
      assert.equal((await search(typed)).products[0]?.partNumber, part, typed);
      const [first] = await suggest(typed);
      assert.ok(first?.type === "product" && first.partNumber === part, typed);
    }
    assert.ok((await search(`${part} A105 1/2-13`)).products.some((p) => p.partNumber === part));
  } finally {
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
    await sql`DELETE FROM retired_part_numbers WHERE part_number = ${`QB${tag}-M8`}`;
  }
});

after(async () => {
  await sql.end({ timeout: 5 });
});

test("a Persian name can be created empty, cleared and kept through unrelated saves", async () => {
  assertLocalDatabase();
  const name = `Optional ${randomUUID().slice(0, 8)}`;
  const root = await createCategory(null, name, "");
  assert.ok(root.ok);
  try {
    const family = await createFamily(root.id, "Gate Valve", "");
    assert.ok(family.ok);
    const stored = async () => {
      const [f] = await sql<{ nameEn: string; nameFa: string }[]>`
        SELECT name_en AS "nameEn", name_fa AS "nameFa" FROM product_families WHERE id = ${family.id}`;
      const [c] = await sql<{ nameFa: string }[]>`SELECT name_fa AS "nameFa" FROM categories WHERE id = ${root.id}`;
      return { family: f, category: c.nameFa };
    };
    assert.deepEqual(await stored(), { family: { nameEn: "Gate Valve", nameFa: "" }, category: "" });

    const edit = (names?: { nameEn: string; nameFa: string }) =>
      saveAdminTaxonomyChanges(
        [],
        [
          { kind: "family", id: family.id, aboutEn: "About", aboutFa: "", names },
          { kind: "category", id: root.id, aboutEn: "About", aboutFa: "", names: names && { ...names, nameEn: name } },
        ],
        [],
      );
    // Typed, then cleared, then an English correction with Persian still empty.
    for (const names of [
      { nameEn: "Gate Valve", nameFa: "شیر دروازه‌ای" },
      { nameEn: "Gate Valve", nameFa: "" },
      { nameEn: "Forged Gate Valve", nameFa: "" },
    ]) {
      assert.equal(await edit(names), true);
      assert.deepEqual(await stored(), { family: names, category: names.nameFa });
      assert.equal(pick((await stored()).family, "name", "fa"), names.nameFa || names.nameEn);
    }

    // Stored text is never cleared or refreshed because it matches the English.
    const same = { nameEn: "Forged Gate Valve", nameFa: "Forged Gate Valve" };
    assert.equal(await edit(same), true);
    assert.equal(await edit(), true);
    assert.deepEqual((await stored()).family, same);

    // The category editor's own writers, clearing both.
    const rest = { aboutEn: "", aboutFa: "", isVisible: false, imageUrl: undefined, diagramUrl: undefined };
    assert.equal(await updateCatalogFamily({ id: family.id, nameEn: "Gate Valve", nameFa: "", ...rest }), true);
    assert.equal(await updateCatalogCategory({ id: root.id, nameEn: name, nameFa: "", ...rest }), true);
    assert.deepEqual(await stored(), { family: { nameEn: "Gate Valve", nameFa: "" }, category: "" });
  } finally {
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
  }
});

test("a subcategory's own table takes its stored names, once, and only where families may go", async () => {
  assertLocalDatabase();
  const suffix = randomUUID().slice(0, 8);
  const root = await createCategory(null, `Start Test ${suffix}`, "");
  assert.ok(root.ok);
  try {
    assert.deepEqual(await createFamilyForCategory(root.id), { ok: false, reason: "no-category" });
    const named = await createCategory(root.id, `Gas ${suffix}`, `گاز ${suffix}`);
    const english = await createCategory(root.id, `Liquid ${suffix}`, "");
    assert.ok(named.ok && english.ok);

    for (const [category, nameEn, nameFa] of [
      [named.id, `Gas ${suffix}`, `گاز ${suffix}`],
      // Empty Persian means "show the English one"; a copy would go stale.
      [english.id, `Liquid ${suffix}`, ""],
    ] as const) {
      assert.ok((await createFamilyForCategory(category)).ok);
      assert.deepEqual(await createFamilyForCategory(category), { ok: false, reason: "has-families" });
      const rows = await sql<{ nameEn: string; nameFa: string }[]>`
        SELECT name_en AS "nameEn", name_fa AS "nameFa" FROM product_families WHERE category_id = ${category}`;
      assert.deepEqual(rows.map((row) => ({ ...row })), [{ nameEn, nameFa }]);
    }

    const branch = await createCategory(root.id, `Filters ${suffix}`, "");
    assert.ok(branch.ok);
    const leaf = await createCategory(branch.id, `Water ${suffix}`, "");
    assert.ok(leaf.ok);
    assert.ok((await createFamily(leaf.id, `Strainers ${suffix}`, "")).ok);
    assert.deepEqual(await createFamilyForCategory(leaf.id), { ok: false, reason: "has-families" });
    assert.deepEqual(await createFamilyForCategory(branch.id), { ok: false, reason: "has-subcategories" });
    assert.deepEqual(await createFamilyForCategory(root.id), { ok: false, reason: "no-category" });
    assert.deepEqual(await createFamilyForCategory(2147483647), { ok: false, reason: "no-category" });
  } finally {
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
  }
});
