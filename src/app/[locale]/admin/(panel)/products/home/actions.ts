"use server";

import { revalidatePath } from "next/cache";
import { assertAdminWrite } from "@/lib/admin";
import { saveHomeSelection } from "@/db/queries";
import type { HomeSelection } from "@/lib/homeTiles";

/** The new saved value, which the editor hands back with its next save, or null if refused. */
export async function saveTiles(root: number, selection: HomeSelection, seen: string | null) {
  await assertAdminWrite();
  const saved = await saveHomeSelection(root, selection, seen);
  if (saved !== null) revalidatePath("/[locale]", "page");
  return saved;
}
