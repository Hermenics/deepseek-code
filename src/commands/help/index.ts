import type { Command } from '../types.js'

/** `/help`: shows the list of available commands. */
const command: Command = {
  name: 'help',
  aliases: [],
  description: 'Show available commands',
  parse() {
    return { type: 'help' }
  },
}

/** Static help text rendered by `/help`; keep it in sync when commands are added or renamed. */
export const HELP_TEXT = `Commands:
  /help                  show this help
  /model [name]          choose a model
  /config (or /settings) open settings
  /features [flag] [on|off]  manage experimental features
  /browser [show|hide|close]  agent browser status, watch it in a window, or close it
  /clear                  clear this chat
  /compact                summarize history
  /plan <task>           plan a task
  /review [file]         review the project or file
  /agent <name>          load a custom agent
  /agents                list custom agents
  /vim                   toggle Vim input mode
  /checkpoint [save [label]|list|restore <id>]
  /resume                search and reopen a saved chat
  /sessions [export <id> [json|md]]  list or export a sanitized session
  /pods                  open the Pods workspace in your browser
  /goal [objective]      view or set a persistent goal
  /undo [all|list]       restore agent file changes
  /retry                 rerun the last message
  /cost                  show estimated cost
  /ignore                create or update .deepseekignore after confirmation
  /diff                  review staged, unstaged and untracked Git changes
  /files                 list session file changes
  /tools                 list available tools
  /doctor                check runtime, workspace, credentials and MCP setup
  /verify (or /test)     run the detected project test command
  /catalog [mcp|plugin|skill]  show curated integrations
  /system                show the active mode and permissions
  /permissions           change mode or inspect risk and approval rules
  /btw <question>        ask a side question
  /steer <instruction>   interrupt current work and correct the task
  /revise <objective>    revise an unfinished persistent goal
  /stats                 show session statistics
  /memory (or /mem) [clear [agent|user]]
  /effort [low|high|max|auto]
  /skill (or /skills)    manage skills
  /plugin (or /plugins)  manage plugins
  /context (or /ctx)     show context usage
  /tasks                 show session tasks
  /task <id> <action>    inspect or control a task; reconcile <resolution> <evidence> records your effect review
  /workflows             monitor Dynamic Workflow runs
  /workflow <action>     run, pause, resume, stop, restart or save a workflow
  /branch [title]        create a derived session without changing this one
  /batch <a> -- <b>      run independent prompts in parallel
  /background <prompt>   run a prompt without blocking the TUI
  /add-dir [remove] <p>  approve or remove a session directory
  /cwd (or /cd) [path]   show or change directory
  /worktree (or /wt) [create|enter|exit|list|status]
  /mobile                show the mobile-app QR code
  /logout                clear stored credentials
  /quit (or /q)          exit

Default shortcuts:
  ?                      show shortcuts on an empty prompt
  Ctrl+D                 review the latest file edit
  Ctrl+G                 edit or remove queued prompts
  Ctrl+T                 save or swap a draft
  Ctrl+R                 search this transcript
  Ctrl+L                 return to latest in fullscreen
  v                      review full details during approval`

export default command
