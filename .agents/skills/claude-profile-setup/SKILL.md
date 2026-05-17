---
name: claude-profile-setup
description: Configure isolated Claude Code --settings profiles and shell aliases, especially local freebuff / any-reverse / cc-switch providers. Use when the user asks to create or update claude-local-freebuff, configure Claude Code profiles, set up --settings JSON files, add aliases like claude-glm or claude-mini, or separate Claude Code accounts/models/providers across multiple terminal agents.
---

# Claude Profile Setup

Create a local Claude Code profile file under `~/.claude/profiles/` and a shell alias that starts Claude Code with `--settings <profile>`.

Keep secrets on the local machine only. Never copy API keys or tokens into the project repository, command output, final answer, or logs. This skill intentionally uses only `SKILL.md`; do not add bundled scripts for this workflow unless the user explicitly asks.

## Default Target

For the local any-reverse/freebuff setup, use these defaults unless the user gives different names:

- Profile name: `claude-local-freebuff`
- Profile path: `~/.claude/profiles/claude-local-freebuff.json`
- Alias: `claude-local-freebuff`
- Base URL: `http://localhost:30080/`
- Model: reuse the current freebuff model, commonly `deepseek/deepseek-v4-pro`

## Workflow

1. Confirm scope.
   - Treat this as user-home configuration, not project code.
   - If the project uses Trellis and no task is active, ask whether to create a Trellis task only when required by local instructions. If the user declines, proceed without Trellis.
   - Do not run external web searches for this workflow unless the user explicitly asks for current Claude Code documentation.

2. Discover an existing source configuration.
   - Prefer a current `cc-switch` Claude provider when present:
     ```bash
     sqlite3 ~/.cc-switch/cc-switch.db \
       "select name,is_current,json_extract(settings_config,'$.env.ANTHROPIC_BASE_URL'),json_extract(settings_config,'$.env.ANTHROPIC_DEFAULT_SONNET_MODEL'),json_extract(settings_config,'$.env.ANTHROPIC_MODEL') from providers where app_type='claude' order by is_current desc,name;"
     ```
   - For `freebuff`, read the provider row from `~/.cc-switch/cc-switch.db` and extract the credential without printing it.
   - If `cc-switch` is unavailable, use `~/.claude/settings.json` as the source.
   - If the user provides explicit base URL, key/token, or model, prefer the user-provided values.

3. Build the profile JSON.
   - Create `~/.claude/profiles/` if needed.
   - Use the credential variable name already used by the source config:
     - Keep `ANTHROPIC_AUTH_TOKEN` when the current config uses it.
     - Use `ANTHROPIC_API_KEY` only when the user/source uses that name.
   - Set all model selectors to the same target model unless the user asks for split models:
     - `ANTHROPIC_MODEL`
     - `ANTHROPIC_DEFAULT_SONNET_MODEL`
     - `ANTHROPIC_DEFAULT_HAIKU_MODEL`
     - `ANTHROPIC_DEFAULT_OPUS_MODEL`
     - `ANTHROPIC_REASONING_MODEL`
   - Preserve useful local flags when already present, such as `ENABLE_TOOL_SEARCH` and `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`.
   - Prefer:
     ```json
     {
       "permissions": {
         "defaultMode": "bypassPermissions"
       },
       "auto-updater": false
     }
     ```
   - If the user's existing settings use top-level `"permission-mode"`, preserve that style instead of mixing both forms.

4. Write the profile safely.
   - Use a temporary file plus atomic move when possible.
   - Set file mode to `600`.
   - Validate with `jq empty`.
   - When showing the profile back to the user, redact keys, tokens, passwords, and secrets.

5. Configure the shell alias.
   - Detect the login shell:
     ```bash
     getent passwd "$USER" | cut -d: -f1,7
     printf '%s\n' "$SHELL"
     ```
   - For Bash, prefer `~/.bash_aliases` if `~/.bashrc` sources it. Otherwise append to `~/.bashrc`.
   - For Zsh, use `~/.zshrc`.
   - Avoid duplicate aliases. Replace an existing alias for the same name instead of appending another copy.
   - Alias format:
     ```bash
     alias claude-local-freebuff='claude --settings "$HOME/.claude/profiles/claude-local-freebuff.json"'
     ```

6. Verify the result.
   - Confirm the profile exists and has safe permissions:
     ```bash
     stat -c '%a %n' ~/.claude/profiles/claude-local-freebuff.json
     ```
   - Confirm Claude Code accepts the profile:
     ```bash
     claude --settings ~/.claude/profiles/claude-local-freebuff.json --version
     ```
   - Confirm the alias loads in a fresh shell:
     ```bash
     bash -ic 'type claude-local-freebuff'
     bash -ic 'claude-local-freebuff --version'
     ```
   - If the profile points at local any-reverse, check the local listener:
     ```bash
     ss -ltnp '( sport = :30080 )'
     ```

## Reporting

Report only:

- The created or updated profile path.
- The alias file that was modified.
- The exact command the user can run, such as `claude-local-freebuff`.
- Validation results, including JSON validity, file mode, alias expansion, and Claude Code version.
- A reminder to run `source ~/.bash_aliases` or open a new terminal if the current shell has not loaded the alias.

Never reveal credential values. If a credential must be discussed, say only which environment variable name was used.

## Common Variants

- `claude-glm`: use a GLM-compatible base URL and model mapping.
- `claude-mini`: use a Minimax-compatible base URL and model mapping.
- `claude-local-freebuff`: use local any-reverse/freebuff on `localhost:30080`.
- Conservative/aggressive variants can point to the same provider with different permission modes or CLI flags.
