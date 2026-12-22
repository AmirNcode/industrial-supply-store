import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { saveHomeSelection, getHomeFamilies, getSitemapCatalog, getFamilyBySlug, search, suggest } from "./queries";
import { sql } from "./index";
import {
  createCategory,
  createFamily,
  getAdminTaxonomyNodes,
  saveAdminTaxonomyChanges,
} from "./familyQueries";

function assertLocalDatabase(): void {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is required for the taxonomy integration test");
  const { hostname } = new URL(raw);
  if (hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error(`Refusing to run taxonomy integration tests against non-local host: ${hostname}`);
  }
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
    assert.equal(await saveHomeSelection(root.id, { count: 1, pins: [first.id] }), true);
    assert.deepEqual((await home()).map(row => [row.id, row.tileCount, row.pinned]),
      [[first.id, 1, true], [second.id, 1, false]]);
    await sql`UPDATE product_families SET is_visible = false WHERE id = ${first.id}`;
    assert.deepEqual((await home()).map(row => row.id), [second.id]);
    assert.equal(await saveHomeSelection(root.id, { count: 1, pins: [first.id] }), false);
    await sql`UPDATE product_families SET is_visible = true WHERE id = ${first.id}`;
    assert.equal(await saveHomeSelection(root.id, { count: 5, pins: [] }), true);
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
    assert.equal(await saveHomeSelection(root.id, selection), true);
    assert.equal(await saveHomeSelection(child.id, selection), false);
    const [leaf] = await sql`SELECT path FROM categories WHERE id = ${child.id}`;
    for (const visible of [true, false]) {
      await sql`UPDATE categories SET is_visible = ${visible} WHERE id = ${root.id}`;
      const catalog = await getSitemapCatalog();
      assert.equal(catalog.categoryPaths.includes(leaf.path), visible);
      assert.equal(catalog.familySlugs.includes(family.slug), visible);
      assert.equal((await getHomeFamilies()).some(f => f.id === family.id), visible);
      assert.equal((await search(name)).families.some(f => f.id === family.id), visible);
      assert.equal((await suggest(name)).some(f => f.type === "family" && f.slug === family.slug), visible);
      assert.equal(await saveHomeSelection(root.id, selection), visible);
    }
  } finally {
    await sql`DELETE FROM app_settings WHERE key = ${"home-tiles:" + root.id}`;
    await sql`DELETE FROM categories WHERE id = ${root.id}`;
  }
});

after(async () => {
  await sql.end({ timeout: 5 });
});
