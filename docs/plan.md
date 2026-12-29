# Product direction

Synapse helps one person turn a quick capture into a useful plan and a searchable Markdown library. The main design constraint is that the vault should remain useful in a plain text editor.

## Available today

- Capture a thought, task, note or event from Today or the terminal. Use GPT for flexible language or use prefixes such as `Task:` and `Event:` offline.
- Answer a question when details are missing, or leave the capture in Inbox for later.
- Review ranked tasks, change a due date or priority, and restore completed work. See open deadlines alongside appointments in a seven-day agenda.
- Browse linked thoughts and notes, open a daily brief and review corrections from the CLI.
- Use an optional [Google Calendar connection](gcal-setup.md) with a confirmation before each external write.
- Run `npm run demo` to explore a sample workspace without opening a personal vault.

## Current limits

Local parsing works best with one item per line and explicit dates and times. GPT can still misinterpret intent. Check the filing receipt and use undo for the latest eligible vault change. Google Calendar changes must be managed separately.

The app runs on the local computer. Questions survive a browser refresh while the server is running. Scheduled reviews require an external scheduler.

## Future possibilities

These ideas are open for evaluation.

- Resume an unfinished clarification after a server restart.
- Preview changes from a review before adding learned patterns.
- Link a task to its Google event so that rescheduling can offer a confirmed update.
- Explore phone capture with authentication and an explicit privacy model.

For implementation details, see [How Synapse works](architecture.md).
