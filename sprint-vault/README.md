# Sprint Vault

A playable Roblox speed-obby simulator. The course, checkpoints, shop, pets, daily streak, rebirths, and leaderboard are created in Luau. There is no external art pipeline.

This folder is only the Roblox place. The site at the repository root is separate and is not part of the game.

Sprint Vault uses normal Roblox game passes and developer products. It does not promise visits, trending, or revenue.

## Play the loop

1. Run the course and touch the gold checkpoint to earn cash and save your stage.
2. Spend cash on walk speed. Wider gaps show up later in the course.
3. Rebirth resets cash and speed, keeps pets, and raises a permanent cash multiplier.
4. Buy eggs, hatch pets that boost cash or speed, and equip a few. Egg odds are listed in the pet panel.
5. Claim a 7-day streak. Miss a UTC day and the streak starts over.
6. A rebirth leaderboard uses an OrderedDataStore when Roblox save services are available, and this server's scores when they are not.

Auto Collect only widens the checkpoint pickup. Everyone still has to reach the pad. A small free radius exists so a fast jump that passes through the pad still counts if `Touched` misses.

Cash packs pay a flat amount. They are not multiplied by rebirth, pets, or the 2x Cash pass. Skipping a stage pays the same checkpoint reward a touch would pay.

## Open it in Roblox Studio

Install the [Rojo](https://rojo.space/docs/v7/getting-started/installation/) plugin in Studio and the Rojo 7 CLI on your computer.

From this folder:

```bash
cd sprint-vault
rojo serve
```

In Studio, open a new baseplate (or an empty place), click the Rojo plugin, and connect. Then press Play.

To build a place file instead:

```bash
cd sprint-vault
rojo build -o SprintVault.rbxlx
```

Open `SprintVault.rbxlx` in Studio and press Play. The map is generated when the server starts.

In Studio, progress stays in memory for that play session unless you publish the place and turn on **Game Settings > Security > Enable Studio Access to API Services**. With that off, the output will say DataStores are unavailable. That is the fallback, not a failed install.

Buy speed, hatch a pet, claim the daily reward, and reach stage 10 to try a rebirth. Passes and developer products stay on **Coming soon** until you paste real asset IDs.

## Create the passes and paste the IDs

All asset IDs live in one place: `src/shared/Config.lua`, in `Config.Ids`. Every ID starts at `0`, which disables that purchase. Do not reuse one ID for two keys.

In the [Creator Dashboard](https://create.roblox.com/) for this experience, create these **passes**:

| Config key | Name | Suggested price (R$) | What it does |
| --- | --- | --- | --- |
| `DoubleCash` | 2x Cash | 149 | Doubles checkpoint, skip, and daily cash |
| `DoubleSpeed` | 2x Speed | 149 | Doubles walk speed |
| `VIP` | VIP | 249 | Title, gold trail, +1 pet slot, +10% cash, one-time 2,000 cash |
| `AutoCollect` | Auto Collect | 199 | Wider checkpoint pickup |

Create these **developer products**:

| Config key | Name | Suggested price (R$) | What it does |
| --- | --- | --- | --- |
| `SkipStage` | Skip Stage | 29 | Clears the next checkpoint and pays that stage |
| `CashSmall` | Small Cash | 49 | 5,000 cash, not multiplied |
| `CashMedium` | Medium Cash | 149 | 25,000 cash, not multiplied |
| `CashLarge` | Large Cash | 399 | 100,000 cash, not multiplied |

Set each dashboard price to the suggested price if you want the shop text to match the prompt. Roblox charges the dashboard price. The shop tells players that the prompt shows the final price.

Paste the numeric IDs over the zeros:

```lua
Config.Ids = {
  Gamepasses = {
    DoubleCash = 0, -- paste the 2x Cash pass ID
    DoubleSpeed = 0,
    VIP = 0,
    AutoCollect = 0,
  },
  Products = {
    SkipStage = 0,
    CashSmall = 0,
    CashMedium = 0,
    CashLarge = 0,
  },
}
```

Sync with Rojo or rebuild the place, then publish again. `ProcessReceipt` records each `PurchaseId` in the player's save before it tells Roblox the grant succeeded. A retry of the same receipt does not pay twice. If the save fails, the grant is rolled back and Roblox is asked to retry.

## Publish

1. Create an experience in the Creator Dashboard if you do not have one yet.
2. In Studio, use **File > Publish to Roblox** and choose that experience.
3. Paste real IDs, sync, and publish again.
4. In Game Settings, allow the devices you want (including phone) and leave third-party sales off. These products belong to this experience.
5. Confirm a Studio play with API access, or a private server, can earn cash, rebirth, and see the leaderboard.

## First week

Do these because they are the usual setup steps, not because they guarantee reach.

1. **Icon.** Upload a 512×512 icon in the Creator Dashboard. A simple gold mark on a dark background fits the checkpoints.
2. **Thumbnail.** Upload at least one thumbnail that shows the course and the cash / speed / rebirth loop in one glance.
3. **Three small updates.**
   - Play the first 15 stages on a phone and on desktop. If a jump is unfair, edit the `gap`, `width`, and `depth` values in `Config.Difficulty`, then publish.
   - Add one pet to `src/shared/PetCatalog.lua` (a definition plus a weight on an egg). The pet panel shows the new odds. Keep egg sell value below the egg price; the server checks that on startup.
   - For a weekend bonus, set `Config.CashEventMultiplier` above `1` (it multiplies checkpoint and daily cash), publish, then set it back to `1` when the weekend ends. Bump `Config.Version` when you publish so you can tell builds apart.

Leave `CashEventMultiplier` at `1` until you mean to run that bonus.
