# VGC Strategist project guidance

At the start of each new development session, read `docs/Home.md`, `docs/project-plan.md`, the relevant notes and the latest entry in `docs/Session Log.md`. Inspect the current repository before assuming earlier decisions still apply.

Explain significant technical decisions and their alternatives, tradeoffs, implementation and tests. Collaborate with the developer on major design decisions rather than silently adding complex dependencies or changing scope.

Keep the Obsidian-compatible vault in `docs/` up to date after substantive work. Add durable design decisions to `docs/engineering-decisions.md`, record verified outcomes and next steps in `docs/Session Log.md`, and update checklist/status in the project plan and Home when appropriate. Distinguish proposed features from completed work.

Do not commit credentials, raw/processed datasets, personal information or private context. The repository is public. Do not add paid services without discussing costs. Use recommendations only for practice or settings that permit assistance.

## Development roles and pre-publication checks

The technical lead coordinates mechanics, machine learning, alternative simulation, and UI/UX workstreams. Delegate independent tasks within available concurrency; stage later tasks when necessary. Review contracts, integrate tests, and make separate focused commits. Keep probability estimates distinct from conditional calculations and never infer legal actions or grade decisions from incomplete replay evidence.

For frontend design or UX changes use the installed `ui-ux-pro-max` skill; detect the actual stack, run relevant design-system or component searches, and review accessibility and responsive behavior. Keep this local replay application free of external asset requests and dependencies unless explicitly approved. Treat search output as guidance rather than automatic design decisions.

Run `python -m src.audit_public_repo` before committing/pushing. Inspect its warnings without copying suspected secret values into logs. This is a limited index scan; continue reviewing private-file exclusions and history as needed.
