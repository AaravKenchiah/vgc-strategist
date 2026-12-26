# UI design: local replay review

The UI UX Pro Max design-system search for dark analytics dashboards suggested an OLED-inspired compact app shell, subtle motion, neutral backgrounds, and a green accent. This implementation retains the existing dark navy/mint visual identity and uses the OS system font rather than downloading fonts, in order to preserve offline operation and the strict content policy. The first broad query favored a light palette; the narrower dark query was the better fit.

The main task is retrospective review of evidence and possible decisions, not live play. The replay upload and perspective come first, with optional team profile editing in a disclosure. The result summary highlights turning points, the turn navigation sits above the before/after estimates, and the board, observed events and review opportunities are immediately visible. Model factors and detailed mechanics are progressively disclosed, with conditional alternatives in a separate region that does not imply causal win estimates or legal-action rankings.

Accessibility decisions: keyboard operated turn strip (arrows and Home/End), visible focus and selected turn, labeled controls and chart table, text descriptions of health and probability changes, 44 px targets, touch-friendly layout, and reduced motion. Chart guidance favored a line chart with accessible data-table fallback. Progressive disclosure follows the skill's built-in UX guidance; the two narrow database searches did not provide a directly applicable match.

No third-party visual assets, scripts, fonts, or network calls were introduced. Real browser visual verification is still pending: the available Chromium launcher lacks its actual executable and no Playwright browser binary was installed. Frontend tests cover the DOM rendering behavior; an on-device responsive check is still needed.

## Retrospective coaching roadmap

A compact review overview now surfaces turns with recorded review flags and, separately, the largest available modeled probability drop. It presents the largest drop first (when available), then other flagged turns chronologically; the first three are immediately visible and the rest available through a native disclosure. This avoids ranking decision quality. Counts represent distinct turns in each recorded category and can overlap. Each card is a real button that selects the corresponding turn, focuses its turn control, and keeps the selected state accessible.

The selected-turn evidence now has explicit text labels and review questions: decision review for unfavorable faint exchanges, critical-hit context for recorded critical hits (which may be guaranteed rather than random), uncertain outcome for misses/interrupted actions and unrecognized flags, and estimated shift for modeled drops. The questions are not inferred causes or move grades; the original parser explanation is retained. A conditional comparison link appears only when that result exists. Empty states never claim mistake-free play. The supplied-scenario joint-action simulator is not exposed as an actual replay comparison.

Targeted UI UX Pro Max searches for dashboard hierarchy, focus visibility, and color-independent status cues reinforced heading structure, visible focus and text labels. Category foreground/background contrast across the standard, hover and selected dark surfaces ranges from 6.8:1 to 10.93:1 (calculated sRGB ratios); the colors supplement explicit labels. Existing design system, keyboard controls, reduced-motion treatment and local-only workflow are preserved.

Validation: 16 frontend JavaScript tests passed, including new roadmap grouping, category counts, turn selection, stale-state reset, original evidence and retrospective prompts. JavaScript syntax, HTML ID uniqueness, and whitespace checks passed. Browser rendering is not verified: the Chromium wrapper still lacks its executable, and no alternative local browser binary is available. No new dependencies or remote assets.

### Conditional priority and speed evidence

The mechanics view retains base priority, adds a separate conditional effective-priority bracket with modifiers, state basis and ability-evidence source, and displays unresolved brackets instead of treating missing values as zero. Directed target prevention uses explicit labels for a conditionally indicated block, unresolved interaction, or no prevention identified by the supported checks. The latter is not a legal-action or hit guarantee. Duplicate target warnings are suppressed when the same directed damage result and priority target are present. The observed order remains retrospective, with both base and conditional comparisons; weather/terrain speed multipliers retain their explanatory conditions.

The additive renderer tolerates older reports without these fields. Test coverage verifies modifier and prevention text, uncertain brackets, target deduplication, weather speed explanations and legacy rendering. 17 frontend tests passed. Browser verification remains pending.

### Replay joint-action scenarios

A new turn-specific joint-action panel uses the same local dark visual system and native disclosures. It distinguishes an evaluated conditional scenario, an unavailable turn with a concrete reason, and an unsupported response schema. An older payload with no joint data hides the panel. Counts distinguish the included (or attempted) paired choices and opposing response profiles from omitted profiles. The neutral zero-SP level-50 input assumptions and scope are disclosed, with no assertion that the candidate sets are exhaustive, legal or optimal. The optional starting-state details expose scenario HP and speed values separately from rounded replay observations.

Own paired choices retain the backend order without sorting by outcome metrics. Each choice shows the extrema across included responses, with independent expandable response profiles, HP/KO exchange, each side's HP loss, faints and active survivors, and a three-column labeled remaining-HP table. A distinct HP-vector count is never treated as a probability. Numeric range colors are neutral; a positive exchange is not a recommendation. The first choice and response are open by default; all others remain accessible without forcing a wide matrix onto mobile.

Targeted UI UX Pro Max searches favored responsive table/card handling and readable numbers. The progressive-disclosure search failed to return a specific relevant match, so that decision follows the skill's built-in UX guideline instead. The existing visible focus style, 44px disclosure targets, and responsive layout are retained. No external dependencies or assets introduced.

The optional pre-turn candidate evidence disclosure keeps conditional, conditionally blocked and unsupported candidates distinct, preserving source and reason labels for each. Earlier reserve evidence is shown separately and never treated as a simulated switch.

Validation: 20 frontend tests pass, including synthetic paired choices, distinct response envelopes, omission and assumption labels, pre-turn action evidence, stale-state clearing and unavailable/unsupported/legacy payloads. JS syntax and diff whitespace checks passed. Real-browser visual verification remains pending.

## Light Pokédex-inspired battle dossier

The developer requested a modern, clean and spacious light interface inspired by a Pokédex reference. Using UI UX Pro Max design-system and component guidance, we chose original VGC Strategist coral/ink-blue branding, off-white canvas, white cards, restrained borders/shadows and system fonts. Retained local-only operation and all existing review evidence and controls. No official branding or proprietary game artwork is reproduced or bundled.

The public turn-start board now leads the review, beside turn selection and probability. Opposing and own active Pokémon are visually separated, with original initials emblems, clear slot labels, exact observed HP/status/boosts and distinct type labels only from a matching optional mechanics catalog record. Complete catalog base stats are disclosed as six labeled numeric progress bars with a fixed 255 scale, explicitly not battle stats. Unknown HP has no progress bar; unobserved slots never inherit species from a prior turn. Detailed turn-review opportunities, events, model factors and conditional simulations remain below. A compact responsive layout stacks the board and chart on narrower screens. Light chart colors match the CSS legend. The display does not change replay probabilities, mechanics assumptions or saved team storage.

Validation: 24 frontend tests, including perspective/slot alignment, type and base-stat provenance, HP unknown/faint/invalid cases, stale-state clearing and no new network/image requests. All HTML IDs retained; no duplicates. Text and type-label contrast samples 5.05–7.36:1; input outline contrast 3.38:1 against white. Actual visual browser verification remains pending because Chromium's launcher lacks its executable. The developer should verify on desktop and mobile.

## Editorial battle workspace

Developer feedback rejected the prior light dashboard as too generic. The installed [UI/UX Pro Max skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) was verified locally and its design-system generator run for an editorial knowledge explorer / analytical workspace, with variance 7, motion 2 and density 7. The result recommended an app shell, Swiss minimalism, strong typography and an ordered grid. A separate progressive-disclosure/navigation search reinforced keyboard order, visible focus and keeping sticky navigation out of the content.

This revision changes the hierarchy rather than recoloring the old card stack: a dedicated upload/team/navigation sidebar, compact match header, turn navigation immediately above a unified opposing-side battle arena, and an adjacent analysis rail. Recorded actions keep the turn view useful even without a model; missing probability results do not occupy a fake chart or empty metric. Detailed evidence and scenario assumptions remain available. The design uses original letter/type treatments, system fonts and no external artwork or dependencies. No model or mechanics behavior changes.

Visual approval is pending a real browser check; automated DOM tests do not establish visual quality.

Validation: all 30 frontend tests and all 106 JavaScript tests pass; 139 Python tests discovered, 132 passed with seven optional skips. The private prospective seal validates unchanged. No new dependencies, cloud access or model training.
