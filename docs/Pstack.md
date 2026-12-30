# Pstack project integration

Selected project-local skills adapted from the MIT-licensed [Pstack mirror](https://github.com/backnotprop/pstack/tree/dc8edf6e5e0dcff3bfd5ab6e4390916df0ad0c44), pinned at commit `dc8edf6e5e0dcff3bfd5ab6e4390916df0ad0c44` (see `.agents/skills/PSTACK-LICENSE.txt`). Both Codex and Cursor/Grok Build discover project-local skills under `.agents/skills/`.

- `tdd`: focused failing-before/passing-after regression checks, where practical; unchanged upstream text.
- `benchmark-checklist`: controlled repeated measurement, actual verified work and error counts; unchanged upstream text.
- `pstack-vgc-audit`: a project-specific adaptation of the upstream decision trail and TSV template, with evidence-first reporting and no mandatory cross-model panel.

These are deliberately opt-in, text-only skills, with no installer, executable hooks, network access or new dependencies. Use them in bounded tasks when relevant. Do not enable Pstack's default expensive multi-model panels, autonomous merge/shipping loops, broad worktree cleanup, or paid services by default. Preserve the existing AGENTS.md rules, the original forest UI design and the frozen prospective model evaluation. Start one focused task at a time; verify the actual subscription allowance before new agent requests and pause if the included-use budget is reached.

The first cloud QA task completed before integration: [PR #1](https://github.com/AaravKenchiah/vgc-strategist/pull/1) contains a one-line mobile outcome-tag CSS fix and a targeted regression. Its 75 frontend tests were independently rerun; the PR remains separate from the integration branch. The cloud agent reported a synthetic real-browser test pass; this does not establish actual Mac playback frame rates.
