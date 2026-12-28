# Break my trading bot

A page where anyone can cut the price feed, shock the price, crash the bot or lose its trade reports, and see what a safety guard is worth. Two copies of one bot trade the same simulated market with play money: one behind the guard, one without it. Claude agents wrote the code.

Open `index.html`. There is nothing to install or build.

- `engine.js`: the market, the bot, the guard and the failures. No page code, no clock, no randomness beyond a seed, so every session can be replayed.
- `page.js`: draws a session and runs the 1,000-market comparison in the browser.
- `tests/engine.test.js`: what must always hold, checked over hundreds of markets. Run `npm test` (Node 20 or later).

## Choices

- **The guard sits outside the bot.** The bot can be wrong, silent or gone, and the guard still pulls its orders.
- **The exchange's record wins.** The bot's own count is corrected against it every five seconds.
- **A loss stop ends the run.** Only a person can start it again.
- **The comparison includes the cost.** On quiet days the guard earns less than no guard, and the page says so.
- **A price shock always goes against what the bots hold.** Otherwise many of them would make the bots money.
- **The opening market is picked, the 1,000 are not.** The page opens on a market that shows the difference well and says so. The comparison runs seeds 1 to 1,000.

## Limits

The market is made up: a random walk with occasional jumps, small traders who take the better price, and fast traders who punish a stale one. The strategy is the textbook one. Nothing here is the strategy, the limits or the results of the real system.
