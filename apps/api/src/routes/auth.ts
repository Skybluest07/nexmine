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
    await supabaseAdmin.from("users").update({ gift_claimed: true }).eq("id", userId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
