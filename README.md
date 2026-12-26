# NEXMINE — Mine. Earn. Grow. (Android)

Native **Android (Kotlin + Jetpack Compose + Material 3)** rewrite of the NEXMINE Telegram mining platform (`Skybluest07/nexmine`), preserving the original cyber-obsidian visual identity, economy rules, and core user flows.

## Features Ported

- **NEX Mining Core (Home)**: Rotating 270dp Compose `Canvas` core orb with conic glowing ring, live wall-clock progress arc, orbiting particles, welcome starter gift (`+1.50 TON`), wallet balance strip (`TON`, `H`, `NXP`), verified mining power breakdown (`Base` / `Shop` / `Bonus`), tier progression (`Starter` through `Apex`), and quick shortcuts.
- **Mining Power Upgrades (Shop)**: TON wallet address binding (with full friendly/raw validation), all 6 exact power upgrade tiers (`1K`–`8.75M` Power), projected power/daily yield previews, and a 5-step order tracker with CRC32C-encoded single-cell TON BOC text comment payloads.
- **Private Mining Stats (Stats)**: Personal KPI overview grid, interactive Compose `Canvas` daily performance bar chart (`7D`, `30D`, `90D`, `ALL`), and paginated category-filtered ledger history.
- **Team & Referrals (Team)**: Shareable invite link via Android Share Sheet and clipboard, referral stats, withdrawal unlock checklist, next milestone card, and team member progress list.
- **Mini-Games, Tasks, Goals & History (Tasks)**:
  - **NEX Fruit Slots**: 3 animated reels with exact `SLOTS` payout table and cooldown.
  - **Daily Roll Dice**: Animated custom `Canvas` die face with exact once-per-UTC-day reward rules.
  - **Tasks**: Community, partner, and growth tasks launching external URLs and crediting NXP.
  - **Goals**: All 5 referral milestones (`1` to `100` active friends).
  - **History**: Account card and 5 sub-tabs (`Ledger`, `Mining`, `Games`, `Payouts`, `Orders`).
- **Popups & Sheets**: Welcome Gift box with confetti burst, 30-day Daily Check-In Streak calendar, Swap Hashes → TON sheet (`1 H = 11.5054 TON`), Withdraw TON sheet with gating checks, Notifications sheet, Settings sheet (sound effects toggle via `ToneGenerator`, haptics toggle, alert preferences).

## Persistence & Backend Notes

- State is persisted locally across restarts as JSON in app-private storage (`nexmine_state.json`) via `NexmineRepository`.
- **Stubbed / TODO integrations**: Live Render/Supabase API sync, Telegram WebApp authentication, TonConnect Android wallet signing, and server-side TON Center verification are stubbed locally (marked with `TODO` comments in `NexmineRepository.kt` and `NexmineViewModel.kt`) because no backend URL or secrets were provided.

## Build & Run

```bash
./gradlew :app:assembleDebug
```

Debug APK output: `app/build/outputs/apk/debug/app-debug.apk`.
