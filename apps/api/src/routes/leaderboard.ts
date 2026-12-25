import { Router } from "express";

export const leaderboardRouter = Router();

// Public leaderboard and global user activity feeds are permanently disabled
// for customer privacy. Authenticated personal metrics are served at GET /me/stats.
leaderboardRouter.get("/", (_req, res) => {
  res.status(410).json({
    error: "Public leaderboard has been removed. View your private analytics at /me/stats.",
    code: "LEADERBOARD_REMOVED",
  });
});

leaderboardRouter.get("/activity", (_req, res) => {
  res.status(410).json({
    error: "Public activity feed has been removed for customer privacy. View your private history at /me/stats.",
    code: "PUBLIC_ACTIVITY_REMOVED",
  });
});
