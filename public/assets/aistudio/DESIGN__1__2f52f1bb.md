# Twiggy Genie: Design, "The Kitchen Pass"

## 1. Idea
The pass is the steel counter between a kitchen and the person eating. Orders hang on a rail as paper tickets, the cook stamps them, and food leaves in a stacked tiffin.

Genie is that pass, with its workings in view. **Everything the agent does leaves paper.**

**Never:** orange delivery-app styling, purple AI gradients, sparkle icons, chat bubbles for both sides, grids of identical food cards, stock food photos, fake ratings, emoji as icons. The Twiggy mark and name are original work.

## 2. Tokens
| Token | Value | Use |
| --- | --- | --- |
| `--steel` | `#D9DDDC` | Page, the counter |
| `--paper` | `#FCFCF7` | Tickets |
| `--ink` | `#1B1D1C` | Text, rules, primary buttons |
| `--chilli` | `#C22F1F` | Blocks and holds only |
| `--leaf` | `#2F6B3A` | Veg mark, confirmed |
| `--haldi` | `#F4B400` | Focus, live step |

## 3. Type
| Role | Face |
| --- | --- |
| Headings, totals | Bricolage Grotesque 800 |
| Body, chat | Instrument Sans 400 and 600 |
| Tickets, tool chits, timers | Spline Sans Mono |

All from Google Fonts. Devanagari falls back to Noto Sans Devanagari. Sentence case. Sizes 13, 16, 20, 28, 48.

## 4. Layout
```
Desktop
┌──────────────────────────────┬───────────────────┐
│ ▭ search ✓  ▭ menu ✓  ▭ add… │  ╥ rail ╥         │
│                              │ ┌───────────────┐ │
│ you: something spicy <₹300   │ │ TICKET  (cart)│ │
│                              │ │ 1 Paneer 65   │ │
│ Genie: three that fit        │ │ no peanuts ✓  │ │
│  1 ─────────── ₹240  26 min  │ │ total   ₹279  │ │
│  2 ─────────── ₹289  29 min  │ └┬┬┬┬┬┬┬┬┬┬┬┬┬┬─┘ │
│ [ Type or hold to talk     ] │                   │
└──────────────────────────────┴───────────────────┘
Mobile: chat full width; the ticket is a stub pinned at the bottom that pulls up.
```

Genie writes on the counter as plain text. The user's messages are right-aligned in bold, without a bubble. Options are ruled rows, numbered so "2" works.

## 5. Signature pieces

**Tool chits.** Each tool call clips onto a rail above the reply: name and a plain result ("search: 14 dishes, 3 fit"). Tap to flip and see input, output and time taken. Running chits sway once; failed ones carry a chilli stamp.

**The ticket.** The cart is a thermal ticket that prints line by line. Top lines state the rules in force: `VEG · NO PEANUTS · UNDER ₹300`, so the user can see what is being enforced.

**The hold stamp.** A blocked dish gets a tilted `HELD: CONTAINS PEANUT` stamp and never joins the ticket. It states the reason and offers the nearest safe swap.

**Tear to confirm.** The preview ticket has a perforation. The button reads "Confirm order, ₹279". On success the stub tears away and becomes the order. A countdown shows the 5-minute validity; on expiry the ticket greys with "Prices may have changed. Preview again." Above ₹2,000 the user types the amount before the button enables.

**The tiffin.** Tracking is a five-tier steel tiffin: placed, accepted, preparing, out for delivery, delivered. A tier clicks into place at each step, labelled with its time. Delivered closes the handle.

## 6. Motion
| Event | Motion | Time |
| --- | --- | --- |
| Chit added | Slides along the rail | 200 ms |
| Ticket line | Prints downward | 180 ms |
| Hold | Stamp presses once | 250 ms |
| Confirm | Tear and lift | 450 ms |
| Status | Tier drops and clicks | 300 ms |

Nothing loops while idle. Reduced motion swaps instantly. Animation never delays an action.

## 7. Screens
| Route | Content |
| --- | --- |
| `/` | A working pass: a sample request prints a ticket, labelled as a sample. One button: "Order something" |
| `/signup`, `/login` | Plain form |
| `/profile` | Diet, allergens, budget, address as a "house rules" ticket |
| `/chat` | The main screen |
| `/orders` | Past stubs on a spike, each with "Order again" |
| `/connect` | Create a token and copy client config |

## 8. States and copy
| Case | Copy |
| --- | --- |
| Empty chat | Four tappable example requests |
| Empty ticket | "Nothing on the ticket yet." |
| No match | "Nothing fits under ₹300 in 30 minutes. Raise the budget or wait longer?" |
| Closed | "They're closed. Here are two open places nearby." |
| Model unavailable | "Genie is busy. You can still browse and build your ticket." |
| Cold server | "Opening the kitchen. This can take about a minute." |

## 9. Accessibility
Text equivalents for stamps and tiffin tiers; a polite live region for replies and status; full keyboard use; 44 px targets; 3 px focus ring in `--ink` with a `--haldi` halo; AA contrast; meaning never by colour alone. Voice always has a text equivalent. Check at 320, 390, 768 and 1280 px.

## 10. Components
`Rail`, `ToolChit`, `Ticket`, `HoldStamp`, `ConfirmStub`, `Tiffin`, `OptionRow`, `Composer`, `HouseRules`.
