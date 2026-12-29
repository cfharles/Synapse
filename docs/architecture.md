# How Synapse works

The web app and CLI use the same Node.js modules and a directory of Markdown files. Each vault has its own Git history. Obsidian can open the same folder.

## From capture to confirmation

1. `src/server.js` accepts a capture on loopback. `src/index.js` accepts the same input from the terminal. Both call `processMessage` in `src/pipeline.js`.
2. `src/vault.js` creates a checkpoint for existing edits and appends the original message to `archive/capture.log` before classification.
3. `src/llm.js` splits and classifies the capture. In GPT mode it sends one request to the OpenAI Responses API per round and validates the [structured response](https://developers.openai.com/api/docs/guides/structured-outputs) before filing. Without a key, local rules process each nonempty line.
4. Missing details or low confidence trigger a question. The default threshold is 0.8 with up to two clarification rounds. A canceled or failed classification goes to `inbox.md`. The server allows one active capture and keeps questions available across page reloads for 15 minutes. A server restart clears the in-memory session.
5. The pipeline files each item, checks calendar conflicts, and asks before each Google write. Local changes are committed together and the app reports what happened.

| Item | Storage and behavior |
| --- | --- |
| Thought | `thoughts/` holds dated notes with the original excerpt, cleaned text, tags and links. |
| Note | `notes/` holds topics and hub notes. New facts append to a topic. |
| Task | `src/tasks.js` ranks open entries in `tasks.md` by due date, priority and age. Waiting tasks have their own section. Completing a task in Synapse moves it to `archive/done-tasks.md`. |
| Event | `src/gcal.js` reads local bookings from `calendar-mirror.md` and optionally reads Google Calendar. Open task deadlines appear as all-day entries. The agenda covers today and six more days in the server’s time zone. |
| Correction | `memory/corrections.log` records corrections and clarification answers. `node src/index.js review` adds patterns to `memory/agent-rules.md` and archives processed entries. |

`src/library.js` reads Markdown to build the library, graph and inbox. `src/memory.js` produces the daily brief and finds tags or links that recur across thoughts. Direct task edits, inbox resolution, search and the daily brief use these local records. The brief may also read Google Calendar.

## Data boundaries

- **Local mode** uses predictable prefixes and time expressions. It keeps captures on this machine and uses the local agenda.
- **GPT mode** starts when the server finds a configured `OPENAI_API_KEY`. It sends the capture, clarification answers, vault rules, note names and hub flags to OpenAI with `store: false`. Running review also sends the correction log and recurring themes. Choose a compatible model with `OPENAI_MODEL`. Requests can incur API charges.
- **Google Calendar** requires GPT mode, OAuth credentials and a saved token. Synapse reads events to display the agenda and check conflicts. It sends booking details only after confirmation. See [Google Calendar setup](gcal-setup.md).
- **Tests and demo** use temporary vaults. `SYNAPSE_MOCK=1` forces the local parser and a file-backed test calendar in the selected vault. Run `npm run demo` to keep sample data separate from personal files.

The HTTP server binds to `127.0.0.1` and checks host and origin. It has no user authentication. Keep the server local and credentials out of the vault.

## Undo and recovery

Synapse can revert the latest eligible local commit. It checks the commit ID and working state, preserves independent edits during a question, and disables undo when concurrent changes are mixed. Git history can still contain reverted text. **Undo does not cancel Google events or invitations.** Change those in Google Calendar.

Run `npm test` to exercise the parser, vault, task lifecycle, calendar, review and loopback API with isolated fixtures.
