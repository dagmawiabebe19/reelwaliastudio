"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/getUser";
import { getPriceUnit, saveSpendLimits } from "@/lib/credits/limits";
import { creditsToUsd } from "@/lib/credits/spend-math";

const MAX_USD = 10_000;

export async function saveLimitsAction(
  _previous: { ok: boolean; message: string } | null,
  form: FormData,
): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  const unit = await getPriceUnit(user.id);
  // Always saved in dollars, whichever unit the person types.
  const read = (name: string) => {
    const value = Number(form.get(name));
    return unit === "usd" ? value : creditsToUsd(value);
  };
  const perEpisodeUsd = read("episode");
  const perMonthUsd = read("month");
  const valid = (value: number) => Number.isFinite(value) && value > 0 && value <= MAX_USD;
  if (!valid(perEpisodeUsd) || !valid(perMonthUsd)) {
    return { ok: false, message: "Enter an amount above 0 that isn't too large." };
  }
  try {
    await saveSpendLimits(user.id, { perEpisodeUsd, perMonthUsd });
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not save." };
  }
  revalidatePath("/credits");
  return { ok: true, message: "Saved." };
}
