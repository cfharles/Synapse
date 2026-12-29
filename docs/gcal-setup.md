# Connect Google Calendar

Synapse has a local agenda by default. Connecting Google lets you read your calendar, check for overlaps and approve new bookings. You can keep using the local agenda without any account.

## Set up the connection

1. Run `npm run init` from the project directory if you have no vault yet. Set `OPENAI_API_KEY` in your local `.env` and leave `SYNAPSE_MOCK` unset. Synapse uses Google Calendar only in GPT mode.
2. In [Google Cloud](https://console.cloud.google.com/), select a project and enable the Google Calendar API. In Google Auth Platform, configure the app’s branding and audience. For an external app in testing, add your account as a test user. See [Google’s consent setup](https://developers.google.com/workspace/guides/configure-oauth-consent).
3. Under **Clients**, create a **Desktop app** OAuth client. Follow [Google’s Calendar quickstart](https://developers.google.com/workspace/calendar/api/quickstart/nodejs) for the console steps. Synapse handles the Node.js integration.
4. Add the client values to your existing `.env` at the project root. Keep the file private.

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

5. Run `node src/index.js auth-gcal`. Open the URL printed in your terminal on the same computer, sign in and review the permission request. The [calendar.events scope](https://developers.google.com/workspace/calendar/api/auth) allows viewing and editing events across your calendars. Synapse targets the primary calendar by default.
6. Restart `npm run ui` and open **Calendar**, or run `node src/index.js agenda` to check the next seven days. The OAuth token is stored in the ignored file `token-gcal.json` beside `.env`.

## What gets written

Try entering `Event: Coffee with Sam tomorrow at 10am`. Synapse checks for conflicts and asks before adding the event to Google. Check the date, local time, duration, location and any guest addresses. The default duration is 60 minutes. Guests may receive notifications.

A dated task appears in the local agenda automatically. When you capture one in GPT mode with Google connected, Synapse offers to create a separate all-day event. You can decline and keep the task. Direct edits and completion in Tasks affect the local list and agenda.

**Manage confirmed Google bookings in Google Calendar.** Editing a task, changing a local file or undoing a vault action cannot move or cancel the Google event. Connecting Google leaves existing local events in the vault.

If the connection expires, run `node src/index.js auth-gcal` again. The web agenda falls back to local entries and previously saved bookings when Google is unavailable. Check Google Calendar before retrying an uncertain booking to avoid duplicates.
