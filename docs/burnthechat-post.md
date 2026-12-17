# Burn The Chat entry: Snapfall business view

A draft for the OpenUI "Burn The Chat" buildathon post. Nothing here has been posted.

- **Name:** Ask Snapfall
- **One-liner:** Ask a question about an AI agent's job or the capital pool behind it, and
  get a screen, not a paragraph: the waterfall, the advance and the pool health, every figure
  read from the Arc testnet.
- **Track:** Application
- **Repo:** https://github.com/gnanam1990/snapfall (the Ask page is `dashboard/app/ask`)
- **Video:** _link to add after recording_
- **Teammates:** _add names and tags here, or remove this line for a solo entry_

## What OpenUI does in Snapfall

OpenUI turns each question into a different screen made of Snapfall's own components. The
model (or, in replay mode, code) only picks and orders the components; the dashboard's chain
readers fill every figure. Every program is validated with `createParser` and Snapfall's rules
before anything is drawn, and the only actions open a page. Nothing can move money, sign or
approve.

## Video script (about 1 minute)

Record on the local dashboard, Arc testnet, replay mode. Use only the two public spine-run
jobs; no personal data on screen.

| Time | On screen | Voice-over |
| --- | --- | --- |
| 0–5 s | The Ask page, empty. | "An AI agent got paid early for a job. Who gets paid back first, and is the pool safe?" |
| 5–18 s | Tick spine run A, press **Show the repayment waterfall for this job**. The waterfall and advance card stream in. | "Ask about the job, and you get the repayment waterfall: the pool is repaid before the operator." |
| 18–31 s | Press **Is the pool healthy?** Pool tiles and the three checks stream in. | "Ask about the pool, and the screen changes: deposits, advances, the utilisation cap, losses." |
| 31–45 s | Press **How much budget is left?** The budget bar and expense table stream in, with the "unavailable" rows. | "Ask about budget, and you see what was spent; what the chain cannot prove is marked, not made up." |
| 45–55 s | Point at the **Replay: code chose this layout** badge, then open **View the OpenUI Lang program**. | "The layout is OpenUI Lang. Numbers come from the chain, never from the model, and there is no button that moves money." |
| 55–60 s | The repo URL. | "OpenUI does the screens. Snapfall does the facts. github.com/gnanam1990/snapfall." |

## Before posting (checklist from the integration plan, section 4.7)

- [ ] Screens change per question (waterfall, pool, budget), not one fixed layout.
- [ ] Replay mode works without a key.
- [ ] Every number traces back to a chain read.
- [ ] No secrets in the repo or the client bundle.
- [ ] README has run steps, what OpenUI does, and limits.
- [ ] Video recorded on testnet with the public spine-run jobs only.
- [ ] Owner OK given for the merge, any deploy and the post.
