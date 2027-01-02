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

## Figma Community reference adaptation

The user provided [Pokédex](https://www.figma.com/proto/4uyNKmpiS1f2Xb4MAEVrUZ/Pokedex--Community-?node-id=1-2) and [Pokémon Types Icons](https://www.figma.com/proto/cnkRE1Uu02gDZggW0OcbXx/Pokemon-Types-Icons--Community-?node-id=0-1) as visual references. Figma design context and screenshots were obtained for the Pokédex frame (1:2) and icon cover (1:124, located through page metadata). The first composition emphasizes a colorful navigation panel, pale content surface, spacious bold species profiles, circular portrait backdrops and color-coded type pills. The second emphasizes color-coded circular type marks. These references inform a distinct VGC Strategist interface; no original game art, logos, or source icon artwork are bundled or fetched. Redistribution rights for the third-party images were not established. The profiles instead use original typographic monograms and a distinct set of abstract geometric marks, with explicit type text.

Type color is applied only from the matching observed-slot/species mechanics catalog and only for a whitelisted type. The first listed validated type sets the profile theme; both distinct type labels stay visible. Missing evidence stays neutral and is never inferred from a name. The glyphs are decorative, not an independent mechanic or a legal-action signal. Preserve the local-only architecture, existing controls, model logic and all reconstruction caveats.

Implementation: warm ochre sidebar, cobalt navigation and pale canvas; each opponent/own pair is a grouped two-profile grid with large type-tinted circular monograms. The selected turn strip remains above the board; chart and recorded actions sit below it. Mobile stacks opposing groups and analysis. UI/UX Pro Max's narrower editorial reference query supported Swiss minimalism and geometric hierarchy; the dashboard query supported a sidebar/app shell. Reject remote fonts, heavy animation, hyperreal rendered assets and generic dense KPI grids. All 18 badges have text contrast at least 6:1 and motif initials at least 4.62:1 in tested color pairs. The chart colors match the new scheme.

Validation: 32 frontend tests, 108 JavaScript tests overall, 139 Python tests discovered (132 passed, seven optional skips). DOM IDs preserved; no external requests during board rendering. Browser verification remains pending: Chromium binary absent, WebKitGTK and Qt WebEngine could not initialize a display/context. No AWS or model changes.

## Post-match arena

The user rejected the editorial sidebar as too much like workplace software and
requested the compact pixel sprites seen on Smogon. The revised design uses a
dark navy tactical stage with offset opponent and player formations, compact
HP/status HUDs, a horizontal navigation bar and a collapsible setup strip.
Review details, win estimates and scenario comparisons remain available below
the battle. The UI/UX Pro Max game-oriented search informed the dark HUD,
restrained accents and motion. No copied game interface or game artwork is
included.

The [Smogon sprite repository](https://github.com/smogon/sprites#license)
distinguishes the code license from rights in the sprite artwork. No permission
to redistribute the artwork was established. Instead the viewer optionally
accepts user-selected PNG/WebP files they have permission to use. Normalized
exact species/form filenames map to local object URLs in the current tab.
Unknown species, missing files and decode failures use original monograms.
A valid import replaces the previous collection; clearing or replacing revokes
object URLs. Imports are size/count bounded and check file signatures, not full
decoded image dimensions. No network calls, storage or new dependencies are
used for sprite import. CSP permits blob images only in the image directive.

Validation: 39 frontend tests; desktop/mobile browser visual verification
remains pending. Model and cloud infrastructure unchanged.

## Approved illustrated forest replay

The user approved a cream and vermilion game companion mockup with a woodland
clearing taking most of the viewport, a compact turn coach to the right,
playback beneath the scene, and small team-preview strips. The new local
forest-arena.webp is an original generated environment asset, compressed to WebP
and served from an explicit local static allowlist. The illustration is not
reconstructed terrain or battle positioning. No existing game art or sprite
assets were bundled or remotely requested.

The turn coach summarizes observed faint exchanges and review flags or an
exploratory model shift; it does not grade actions or claim a causal alternative.
Probability estimates use the existing model, and the after-turn gauge is
shown only when a following observed turn-start estimate exists. The final
outcome is observed rather than a fabricated forecast. Full probability chart,
field conditions, event evidence, conditional alternatives and mechanics are
available under native disclosures. Preview rosters use only the recorded
preview; they do not imply who was selected or in reserve. Eligible local
sprite images apply to both active slots and preview strips, with exact-form
matching and monogram fallback. Playback originally advanced through observed turn starts on a timer. See the
recorded-action playback update below.

A free/noncommercial purpose alone does not establish permission to redistribute
artwork. The Smogon sprite repository differentiates its MIT code license and
sprite artwork rights. Retain the authorized local import rather than hotlinking
or distributing those files. No external dependencies or AWS requests.

Validation: 46 frontend tests and 122 JavaScript tests overall passed;
141 Python tests discovered (134 passed, seven optional skips). The new
forest HTTP route is same-origin only with the existing restrictive CSP.
Actual desktop and mobile rendering remains unverified in this workspace.

## Optional automatic sprite pack

The developer confirmed permission to use artwork from the Smogon sprite
repository. A one-time opt-in sparse checkout under ignored .local/ supplies
original assets without adding third-party art to the public project. The
local server indexes only expected sprite directories, maps species/form
names to exact normalized keys, and serves only indexed image routes.
Battle slots prefer back sprites for the player's side and front sprites for
the opponent, and the preview uses mini sprites when available. Manual imports
still override individual entries. No external image requests are needed
during review or replay upload. Missing forms retain the accessible monogram
fallback; a preview does not infer which reserves were chosen.

Verified representative real source files, including Sneasler front/back and
vendor-suffixed icon, Charizard icon, and Mega Charizard X front. Automated
validation: 49 frontend tests, 125 JavaScript tests overall; 146 Python tests
(139 passed, seven optional skips). The user's Mac must still install the pack;
actual browser visual QA and complete-checkout coverage remain pending.

## Responsive grass placement

The developer confirmed the sprite pack was visible in the woodland arena.
Increase foreground and background sprite slots with a modest depth difference,
size sprites relative to arena width, preserve their aspect ratios and
bottom-align the artwork. Inset the formations from the tree trunks, align to
the clearing and anchor the background to its bottom edge as it crops. Use
compact HUD spacing in wide scenes and flowing layouts on narrow screens and
when base stats are expanded. This is decorative positioning of observed
slots, not recovered game coordinates. Original sprite transparency may leave
small bottom margins. The CSS and 125 JavaScript tests passed; a missing browser
binary prevented live desktop/mobile rendering checks.


## Recorded-action playback and fixed base-stat inspector

Play walks the selected turn's recorded action events and automatically
advances to the next observed turn start; Next plays only the selected turn.
Pause cancels pending playback and restores its pre-turn board. Direct turn
selection is immediate, and the last turn can be played through the observed
final outcome. Original CSS motion cues distinguish targeted actions,
neutral/self/unknown-target moves, reported HP loss or gain, fainting and
entry/form changes. Reduced-motion users get static cues and the live text
caption. The action is not an animation copied from a game or a simulation.

A separate presentation-only frame tracks species/HP on known slots; damage,
healing, entry, fainting, form changes and swaps use observed event fields.
Some non-motion events appear as captions. Unsupported intermediate statuses,
boosts, effects and hidden information are not reconstructed. An opposing
target is not evidence of a hit; damage can be residual or otherwise
unattributed. Analysis and probability estimates remain based on immutable
turn-start report data. The actual terminal end snapshot is displayed when
available.

Base-stat buttons now open one native dialog outside the arena, preventing
the forest from stretching when a user opens stats. Opening it stops playback;
Escape/Close dismiss and focus returns to the opener or playback control.
Validation: 52 frontend tests, 128 JavaScript tests overall; 147 Python tests
(140 passed, seven optional skips). Live visual validation remains pending:
the local Chromium wrapper lacks a browser binary.

## Final turn and missing sprites

Next plays the selected turn even when it is the last recorded turn. Once the
terminal outcome is shown, Next is disabled and Play starts from the beginning.
The timeline has no ten-turn display cap. Missing or failed local sprites use
a question mark on the board and roster, with the observed species name
retained. No substitute form or external asset is requested.

## Contextual stats popup

Replace the modal inspector with a single compact, nonmodal popover anchored to
the selected Pokémon's base-stat button. The forest and other controls remain
visible and interactive; the popover is outside arena layout and does not
change sprite positions. Keep species base stats distinct from battle stats.
Opening pauses the recorded action playback, while turn changes and new
replays dismiss the old popup. Close/Escape return focus appropriately. Keep
the panel within viewport bounds; do not use a dimming backdrop.

## Idle and move-aware playback cues

Active known artwork breathes with a subtle bottom-anchored transform.
A separate Idle on/off button stops that continuous decorative movement
without stopping the replay. Fainted sprites fade and remain faintly visible;
unknown sprites do not idle. The HUD stays fixed. Reduced-motion preferences
suppress movement and projectile flight while retaining captions/static cues.
While reduced motion is active, the idle control reads “Idle off” and is
disabled. Returning to normal motion restores the previous idle choice.

The existing local mechanics catalog exposes nominal move category, type and
target mode for each logged move on either side. The presentation matches
the exact move occurrence and actor, then shows original directional lunges
for directed physical moves, casting cues and type-colored projectiles for
directed specials, and neutral pulses for status or unknown moves. No
projectile targets are invented for spread/field moves. Logged HP changes,
faints and entries remain the source of outcome visuals, not the projectiles.
These are stylized CSS effects over static local artwork, not frame-by-frame
game animations or simulations.

## Playback rendering performance

Reconcile board slots by perspective, species/form and catalog signature.
Reuse unchanged sprite DOM nodes and progress bars; patch HP/status/boosts
in place and rebuild only slots whose identity or catalog changes. Full
rebuilds remain appropriate after switching perspective or replacing artwork.
Repeated identical cues on the same node may need a layout read to restart;
different effects do not. Remove transient projectiles on every cancellation
or transition. Use transform/opacity animations without animated filters and
shorter default gaps; keep the previous longer pacing for reduced motion.

Turn-start catalog boards describe the occupants at the beginning of the
turn. After a recorded switch or form change, playback reuses an exact
species/form catalog already present in the same report so the entering
Pokémon keeps its type labels and base-stat control. A mismatched species
still receives no borrowed types. On the bundled synthetic replay this
prevented a 70.39 CSS-pixel arena shrink, and the same play-control jump,
when both player slots were replaced on turn 4 at 390×844 and 375×812.

## Selected-turn coaching and conditional examples

The forest stage and existing playback remain the primary interface. The adjacent
coach now separates the observed turn issue from a concise review question and
one explicitly conditional example, when supported. The question is grounded
in the logged faint exchange, critical-hit context, missed or interrupted
move, or modeled change; none of these observations proves a decision error.
A relevant observed-hit Protect what-if is preferred when the backend supplies
it. Other examples use the first applicable fixed-hit group and two moves in
report order, or the first included paired-action profile. They do not rank
moves, assign a move grade or infer a counterfactual win probability. The
backend's unavailable reason replaces the comparison when evidence is absent.
Each comparison link opens and focuses the corresponding evidence section.

Paired-action summaries identify the original target slot and its starting
occupant separately from response-specific hypothetical target assignment after
switches. Earlier reserve information retains its last-observed context. Optional
routing details identify the supplied recipient and the extrema of included
damage values, not observed HP loss or probabilities. No simulator behavior is
inferred by the frontend.

Focused UI UX Pro Max searches supported clear actionable feedback, balanced
headings, semantic heading hierarchy and visible keyboard focus. The specific
progressive-disclosure query did not return a directly applicable disclosure
rule; the compact section and existing native disclosures follow the skill's
built-in guidance. No new assets, dependencies, storage or external requests.
Validation: 63 frontend tests pass; syntax and whitespace checks pass. These
are DOM and logic tests, not visual confirmation. Desktop and mobile browser
positioning/appearance remain to be verified because the local browser binary
is unavailable.

### QA follow-up: roster validation, inspector compatibility and replay work

A roster match is scoped to a successful report and selected perspective. A
new analysis clears the previous match badge, and rejection leaves the team
ready to validate rather than claiming the previous roster matched. The
imported team and any browser-saved profile remain intact.

The existing anchored base-stat inspector starts hidden, uses the native
manual popover when its methods are available, and otherwise opens as a
fixed-position nonmodal panel at the same anchor without affecting the battle
layout. Both paths retain the same expanded state, keyboard dismissal,
return-focus behavior, and outside-click dismissal. This is a popover
compatibility fallback, not a claim of support for every older browser.

Recorded intermediate playback now rebuilds a board descriptor only for a
changed slot (both positions for a recorded swap), rather than all four on
every HP, faint, entry or form event. The first and final/full observed
snapshots still update every slot; unchanged title labels are not rewritten.
The test harness verifies one descriptor calculation in place of four on a
single-slot event and two on a swap; this is a reduction in application work,
not a measured FPS improvement.

A focused UI UX Pro Max search confirmed native control semantics and
visible focus guidance. The performance query returned generic caching,
lazy-loading and bundle-size advice, not an exact DOM-update rule, so the
optimization is based on the code's explicit event contract rather than a
claimed database match. 66 frontend logic/DOM tests pass, including new
rejected-perspective, older-popover and dirty-slot playback regressions.
JavaScript syntax and whitespace checks pass. Browser executable checks
found a Chromium launcher but no installed binary; Playwright is present
without its Chromium executable. Actual browser layout, interactions and
animation smoothness remain unverified in this environment.

## December 28 evidence-first coaching

The existing woodland arena is unchanged. The selected-turn sidebar now
separates recorded own actions, random/interrupting events, a review question,
and one supported conditional comparison. It prioritizes an actual-known
same-target move comparison only when the actor, move and starting target
slot align with pre-turn evidence; an actual incoming hit is retrospective.
The UI also labels paired HP/KO envelopes, spread targets and conditional
speed modifiers. Unknown future choices are not promoted to recommendations.
A focused UI skill search informed progressive disclosure and actionable
feedback; 68 frontend tests pass. Actual browser and mobile rendering/FPS
remain unverified because installed browser executables are unavailable.

## Separate build scenarios (December 28)

Keep the forest replay experience intact. Inside detailed paired scenarios,
a native labeled selector separates neutral-versus-neutral from imported-player
versus neutral-opponent results when a matched import is present. Default to
the available neutral result, then available imported result; reset selection on
turn change. Explicitly distinguish unavailable builds, conditional flinch,
recipient damage and computational profile selection. Do not merge the two
result sets or advertise either as a best move. The selector wraps at narrow
widths and has a 44px target; DOM interaction tests pass. Visual layout and
actual browser performance still require validation.

## December 28: coaching contrasts and stat sensitivity

The forest arena remains the default view. When a paired result permits
it, the short coach example compares two distinct own profiles against
the identical included opposing response, preferring one differing own
slot in report order. Net HP/KO envelopes are not rankings or expected
values. A single-profile example remains when alignment is unavailable.
Opponent-build sensitivity is collapsed inside detailed analysis; its
hypothetical allocations and attacker build source are visibly labeled.
Support, replacement Fake Out and paralysis interruption labels describe
conditional mechanics, and no odds are invented. No additional analytics
dashboard or arena layout change. DOM regression tests verify selection,
stale panel clearing and uncertainty labels; desktop/mobile browser
rendering remains pending.

## Dynamic Tailwind

Side-wide support targets are labeled by the selected perspective rather
than an individual Pokémon. The coach and detailed profile show conditional
same-priority order change, and the roster can show exact hypothetical speed
with Tailwind. The UI makes clear that schedules may contain skipped actions
and do not guarantee activation. No additional layout or arena changes.

## December 30 — stable navigation and concise coaching

Keep selection and navigation separate. A turning-point button now selects
and updates the current turn without redirecting focus or scrolling to the
battlefield; the detailed review retains the selected control's viewport
position even when the coaching above changes height. Use Back to battle or an
explicit evidence link to move to a different section. These links focus
without implicit scrolling and perform a single intentional smooth scroll
(or direct scroll when reduced motion is requested), without rewriting the URL
or adding fragment history entries. They pause active playback before entering
evidence. Turn-strip keyboard focus and stats popover focus also avoid
unnecessary page scrolling.

A two-line caption area below playback controls is reserved in both idle and
playing states. The controls stay next to the battlefield, and longer captions
remain readable in the caption region. The outcome badge retains its nowrap
style. On wide screens the arena's turn label is sufficient; retain the coach
turn label visually for phone layouts and in the accessibility tree on wider
screens. Compact coaching keeps factual observations, scenario results and a
visible hypothetical/not-a-recommendation label; detailed assumptions and
unavailable reasons remain fully accessible in native disclosures. The digest
is expandable, and one review question appears per evidence group without
dropping any underlying factual observations. No change to model inputs,
probabilities, mechanics or the frozen evaluation boundary.

UI UX Pro Max content-jumping, focus not obscured, keyboard navigation,
reduced-motion, progressive disclosure and spatial continuity guidance
informed the fix. The original synthetic Chromium run moved the playback
toolbar by 44 CSS pixels when play inserted the caption; the new browser
regression asserts identical toolbar coordinates at Play/Pause. The original
roadmap button also moved focus and scrolled back to the turn strip. The
regression now verifies in-place keyboard selection, a stable roadmap-control
viewport position, and explicit evidence navigation without fragment history.
Checked desktop 1440×900, phone 390×844, small phone 375×812 and landscape
844×390 Chromium. The available temporary Chromium binary was used because
the standard Playwright browser download was blocked; the existing CI runner
continues to use its pinned browser. These are synthetic geometry and
interaction checks, not a claim of production FPS, visual quality for every
replay, or testing on physical phones.

## Keyboard focus during automatic turn changes

When the selected timeline button holds keyboard focus, advance focus with
the replay. Otherwise the active button changes while Enter still activates
an older turn. Keep focus on Play, evidence or other controls if the user
has moved there. Use the existing horizontal strip scroll and suppress
automatic page scrolling on focus. This preserves the compact layout and
the single tab stop described in [[Browser Smoke]].

### Choosing a replacement replay

In the full app, selecting a new file clears the previous result, its
navigation and roster match. The player can choose a perspective without
resubmitting the old replay. Only Analyze submits the replacement. Changing
perspective on an existing review still works until a new file is selected.
A file read that finishes after its selection has changed is ignored.

Before a review starts, the latest selection or replay request takes
precedence over pending example fetches, response text and file reads.
A late completion cannot clear a replacement, submit stale contents or
overwrite a newer message. The example clears the file only when its text
is ready to submit. Reviews already sent retain the existing control lock.
