"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/getUser";
import { saveSpendLimits } from "@/lib/credits/limits";

const MAX_USD = 10_000;

export async function saveLimitsAction(
  _previous: { ok: boolean; message: string } | null,
  form: FormData,
): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  const perEpisodeUsd = Number(form.get("episode"));
  const perMonthUsd = Number(form.get("month"));
  const valid = (value: number) => Number.isFinite(value) && value > 0 && value <= MAX_USD;
  if (!valid(perEpisodeUsd) || !valid(perMonthUsd)) {
    return { ok: false, message: "Enter amounts above $0." };
  }
  try {
    await saveSpendLimits(user.id, { perEpisodeUsd, perMonthUsd });
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not save." };
  }
  revalidatePath("/credits");
  return { ok: true, message: "Saved." };
}
