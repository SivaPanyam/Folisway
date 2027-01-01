# Folisway engineering rules

- Keep editable content, original source bytes, presentation, and persistence separate. Keep browser storage and UI out of pure document processing.
- Prefer types, runtime validation, and regression tests over cautionary comments. When correcting a recurring mistake, add a deterministic guardrail where practical.
- Keep content local. Bundle application dependencies and assets locally, forbid automatic external resource fetching, and keep document content out of logs and asset caches. All processing must be deterministic and AI-free.
- Treat every imported file as untrusted. Preserve unsupported content in the original and surface conversion limits. Keep user data out of fixtures and version control.
- Run the relevant checks and exercise normal entry points before claiming completion. Use synthetic fixtures with known ground truth. Record skipped checks and their blockers.
- Use [the feature map](docs/feature-map.md) for product vocabulary. Update the [execution ledger](IMPLEMENTATION_STATUS.md) and [feature matrix](docs/feature-matrix.json) after verified milestones.
- Keep review evidence concise. Describe the behavior change, exact verification results, and any new deterministic guardrails. Attach visual evidence for UI changes and state diagrams for complex flows.
