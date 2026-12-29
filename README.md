# Synapse

Write a thought, a task and an appointment in one place. Synapse keeps your original words, asks when details are missing and lets you review what gets saved.

## On your phone

[Try the iPhone and Android app](mobile/README.md) with Expo Go. On a Mac, double-click **Start Synapse on Phone.command** and scan the QR code. You can try the sample library without connecting anything. The mobile app uses local storage and exports Markdown. It has a separate library from the desktop vault.

<p>
  <img src="docs/phone-welcome.png" width="30%" alt="Synapse mobile welcome screen">
  <img src="docs/phone-today.png" width="30%" alt="Today in the mobile app">
  <img src="docs/phone-dark.png" width="30%" alt="Mobile workspace in dark mode">
</p>

Calendar access, a 9 AM local reminder and [GPT filing](docs/mobile-gateway.md) are optional. The OpenAI API key belongs on your private server. See the [app review prompts](docs/mobile-review-prompts.md) and [verification record](docs/mobile-verification.md) before considering distribution.

## On your computer

The desktop app files each item in a local Markdown vault. Open the same files in Obsidian or any text editor.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/today-dark.png">
  <img src="docs/today.png" alt="Synapse Today with a fictional workspace, ranked tasks, agenda, recent thoughts and knowledge graph">
</picture>

### Try the desktop demo

Install Node.js 18 or newer and Git. The desktop app has no runtime packages to install. From the project directory, run the demo.

```sh
npm run demo
```

Open [the demo](http://127.0.0.1:8378). It starts a temporary workspace with fictional data, local filing rules and a test calendar. It skips your personal vault and credentials. Stop it with Ctrl+C to discard the demo vault.

Try pasting all three lines into **Today** and pressing Enter.

```text
Thought: A short walk before writing makes the first paragraph easier. #habits [[daily-rituals]]
Task: Send the workshop outline by tomorrow
Event: Dinner with Jules on Friday
```

Synapse asks what time to schedule dinner. Answer with a time such as `7pm`, then check the receipt. Open the thought, follow the link or pin it in the sidebar. **Undo** reverts the latest eligible local change.

## Set up your own workspace

```sh
npm run init
npm run ui
```

Open [Synapse](http://127.0.0.1:8377). The default vault is `./my-vault`, a private Git repository ignored by this project. To choose another location, set `SYNAPSE_VAULT` to an empty directory or an existing Synapse vault in your project’s `.env` before initialization. Keep personal files out of the public app repository. Existing vaults keep their own rules and history.

- **Today** combines quick capture, priority tasks, a daily brief, appointments and recent thoughts. Choose a type to override auto-sort. Without a key, local rules work best with one item per line and the prefixes above or `Note:`.
- **Tasks** lets you edit titles, dates, priority and waiting status. Check a task to archive it or restore it under Completed.
- **Calendar** shows today and the next six days. Local deadlines follow task changes. With [Google Calendar](docs/gcal-setup.md) connected, review each proposed booking before sending it. Manage confirmed Google changes separately, including cancellations.
- **Library** brings together ideas, original captures, tags and topic notes. Explore the graph by dragging, zooming and selecting a node.
- **Inbox** holds unresolved captures and failed classifications. Edit and capture an item again, then mark the original resolved.
- **Workspace settings** controls your display name and appearance. These preferences and pinned note names are stored in the current browser.

Press **N** to capture, **Shift+Enter** for a new line and **⌘ K** or **Ctrl K** to search. **Escape** closes a dialog.

## Enable GPT filing

Create a private `.env` in the project root if needed. If you already have one, keep your vault and calendar settings and add the following lines. Replace the placeholder with your own [OpenAI API key](https://platform.openai.com/api-keys).

```dotenv
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=gpt-6.3-astra
```

Restart `npm run ui` and check **Workspace settings**. The app reads the key on the server. An old Anthropic key is ignored. You can select a different GPT model that supports the [Responses API and Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs). Model access depends on your API project.

GPT receives your capture, clarification answers, vault rules and the note index for linking. The optional CLI review also sends your correction log and recurring themes. Synapse requests `store: false`. API calls can incur charges. Leave the key blank for local mode. If an API request fails, check Inbox before retrying.

Keep the app on loopback. It has no user authentication. The vault contains original text and Git history, which can retain reverted material. Keep keys, tokens and sensitive data out of captures and screenshots.

## Terminal and development

| Command | Use |
| --- | --- |
| `npm start` | Interactive capture |
| `node src/index.js "Task: Order prints by Friday"` | File one message |
| `node src/index.js tasks` | See the ranked list |
| `node src/index.js agenda` | Check the next seven days |
| `node src/index.js brief` | Read today’s brief |
| `node src/index.js review` | Update learned rules from corrections |
| `node src/index.js cleanup` | Archive checked tasks and review stale ones |
| `node src/index.js undo` | Revert the latest eligible vault change |
| `npm test` | Run isolated Node tests, including HTTP and CLI workflows |
| `npm run test:ui` | Run the optional browser checks with Playwright and Chrome |

For browser checks, install Playwright locally with `npm install --no-save --package-lock=false playwright` and use an installed Google Chrome. The suite starts its own disposable demo. Run `npm run test:ui -- --screenshots` to refresh the light and dark screenshots in this README.

See [architecture and data boundaries](docs/architecture.md) and [product direction](docs/plan.md). The application is [MIT licensed](LICENSE). The bundled line icons are from [Lucide](ui/LICENSE-lucide).
