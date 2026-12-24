"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { changeLesson } from "@/lib/review/lessons";
import { parseUuid } from "@/lib/validation/uuid";

export async function changeLessonAction(input: {
  lessonId: string;
  change: { rule: string } | "on" | "off" | "delete";
}) {
  try {
    const user = await requireUser();
    parseUuid(input.lessonId, "lessonId");
    const { change } = input;
    if (change === "delete") await changeLesson(user.id, input.lessonId, "delete");
    else if (change === "on" || change === "off") {
      await changeLesson(user.id, input.lessonId, { active: change === "on" });
    } else {
      const rule = typeof change?.rule === "string" ? change.rule.replace(/\s+/g, " ").trim().slice(0, 300) : "";
      if (!rule) return { error: "Type the lesson first." };
      // Marked as edited so later learning never overwrites your words.
      await changeLesson(user.id, input.lessonId, { rule, edited: true });
    }
    revalidatePath("/lessons");
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The lesson could not be changed.");
  }
}
