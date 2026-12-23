"use server";

import { testHappyWanConnection } from "@/lib/ai/video/providers/happywan";
import { getActiveUserId } from "@/lib/auth/getUser";
import { isAdmin } from "@/lib/auth/isAdmin";

export async function testHappyWanConnectionAction(): Promise<{ ok: boolean; message: string }> {
  try {
    if (!(await isAdmin(await getActiveUserId()))) {
      return { ok: false, message: "Only an admin can test the connection." };
    }
    return await testHappyWanConnection();
  } catch {
    return { ok: false, message: "Sign in again, then retry." };
  }
}
