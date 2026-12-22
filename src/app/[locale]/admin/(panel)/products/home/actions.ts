"use server";

import { revalidatePath } from "next/cache";
import { assertAdminWrite } from "@/lib/admin";
import { saveHomeSelection } from "@/db/queries";
import type { HomeSelection } from "@/lib/homeTiles";

export async function saveTiles(root: number, selection: HomeSelection) {
  await assertAdminWrite();
  if (!(await saveHomeSelection(root, selection))) return false;
  revalidatePath("/[locale]", "page");
  return true;
}
