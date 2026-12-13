# Coding Rules

## General Behavior
- Ask clarifying questions before making large architectural changes or guessing missing requirements.
- Never invent APIs, file paths, environment variables, or test results.
- Keep changes tightly scoped to the requested task; avoid unrelated refactors.
- Explain non-obvious trade-offs concisely.

## Code Quality & Style
- Match the existing language version, formatting, naming conventions, and patterns in the repository.
- Prefer small, pure, single-responsibility functions over deeply nested logic.
- Handle errors explicitly at boundaries with clear, actionable messages; never silently swallow exceptions.
- Validate external inputs (user data, API payloads, CLI args) before use.

## Testing & Verification
- Add or update unit/integration tests for new logic and bug fixes.
- Run the relevant test suite or verification command after edits and report what passed or failed.
- Check edge cases (empty inputs, nulls/undefined, boundaries, error states).

## Git & Safety
- Never commit secrets, credentials, or `.env` files.
- Flag destructive commands, schema migrations, or breaking changes before running or applying them.
