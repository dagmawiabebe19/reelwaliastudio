import { ANGLE_IMAGE_USD, OPENAI_IMAGE_BASE_USD_PER_IMAGE, usdToCredits } from "@/lib/credits/pricing";
import { CHEAP_ANGLE_PEOPLE } from "@/lib/episode-plan/plan";
import { SHEET_ANGLES } from "@/lib/production/prompts";

/** The provider cost, and the credits charged for it: the main picture and the angles each round up. */
export function picturesPrice(needs: Array<{ busy: boolean; main: 0 | 1; angles: number }>): { usd: number; credits: number } {
  let cheap = CHEAP_ANGLE_PEOPLE * SHEET_ANGLES.length;
  let usd = 0;
  let credits = 0;
  for (const need of needs) {
    if (need.busy) continue;
    const angles = Math.min(need.angles, cheap);
    cheap -= angles;
    const main = need.main * OPENAI_IMAGE_BASE_USD_PER_IMAGE;
    const others = (need.angles - angles) * OPENAI_IMAGE_BASE_USD_PER_IMAGE + angles * ANGLE_IMAGE_USD;
    usd += main + others;
    credits += (main ? usdToCredits(main) : 0) + (others ? usdToCredits(others) : 0);
  }
  return { usd, credits };
}
