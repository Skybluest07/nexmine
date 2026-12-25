import { Router } from "express";
import { z } from "zod";
import { validateInitData } from "../auth/telegram.js";
import { signUserJwt } from "../auth/jwt.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { requireAuth } from "../middleware/auth.js";
import { registerOrSyncTelegramUser } from "../services/userRegistration.js";

export const authRouter = Router();

const Body = z.object({
  initData: z.string().min(1),
  startParam: z.string().nullish(),
});

authRouter.post("/telegram", async (req, res, next) => {
  try {
    const { initData, startParam } = Body.parse(req.body);
    const validated = validateInitData(initData);
    const tg = validated.user;
    const ref = startParam ?? validated.startParam ?? null;

    const reg = await registerOrSyncTelegramUser(tg, ref, "miniapp");

    if (reg.status && reg.status !== "active") {
      return res.status(403).json({
        error:
          reg.status === "banned"
            ? "This account has been permanently restricted."
            : "This account is temporarily suspended.",
        reason: reg.restrictionReason,
      });
    }

    const accessToken = signUserJwt({
      id: reg.userId,
      telegramId: tg.id,
      username: tg.username,
    });

    res.json({
      accessToken,
      refreshToken: accessToken,
      isNewUser: reg.isNewUser,
      welcomeTon: reg.welcomeTon,
      giftClaimed: reg.giftClaimed,
      user: {
        id: reg.userId,
        telegramId: tg.id,
        username: tg.username ?? null,
        firstName: tg.first_name ?? null,
        lastName: tg.last_name ?? null,
        photoUrl: tg.photo_url ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/claim-gift", requireAuth, async (req: any, res, next) => {
  try {
    const userId = req.auth!.sub;
    const { data: userRow, error: selErr } = await supabaseAdmin
      .from("users")
      .select("gift_claimed, ton_balance")
      .eq("id", userId)
      .maybeSingle();
    if (selErr) throw selErr;
    if (!userRow) return res.status(404).json({ error: "User not found" });

    const { getPlatformConfig } = await import("../services/configService.js");
    const cfg = await getPlatformConfig();
    const welcomeTon = Number(cfg.welcome_ton ?? 1.5);
    const alreadyClaimed = Boolean(userRow.gift_claimed);

    if (!alreadyClaimed) {
      await supabaseAdmin
        .from("users")
        .update({ gift_claimed: true })
        .eq("id", userId)
        .eq("gift_claimed", false);
    }

    res.json({
      ok: true,
      alreadyClaimed,
      welcomeTon,
      tonBalance: Number(userRow.ton_balance ?? 0),
    });
  } catch (err) {
    next(err);
  }
});
