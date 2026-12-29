# Synapse on your phone

Capture one item per line. Review the titles, dates and links, then save them together. Your phone has its own library. There is no automatic desktop or cloud sync. Export Markdown from Settings to take a copy elsewhere.

<p>
  <img src="../docs/phone-welcome.png" width="30%" alt="Synapse welcome with the blue mountains">
  <img src="../docs/phone-today.png" width="30%" alt="Today with a capture button, ranked tasks and schedule">
  <img src="../docs/phone-review.png" width="30%" alt="Reviewing the due date and priority of a task">
</p>

## Try it on your phone

1. Install [Expo Go](https://expo.dev/go) on your phone. Put it and the Mac on the same trusted Wi-Fi. This project uses Expo SDK 58. Use Node.js 24 LTS on the Mac.
2. In Finder, double-click **Start Synapse on Phone.command** at the repository root. Press Return for iPhone or enter **a** for Android. It installs any missing project setup on first launch and starts the mobile development server.
3. On iPhone, [sign in to the same Expo account](https://docs.expo.dev/get-started/start-developing/) on the Mac and in Expo Go. Only enter your login in Expo’s own tools. Scan the displayed QR with Camera. On Android use Expo Go’s scanner.
4. Choose **Try sample workspace** to explore. Or tap **Get started**, skip all connections, and choose **Continue to Today**. The first launch needs the development server. Keep the terminal open for the preview. Stop it with Control-C.

If macOS opens the file in an editor, run `zsh "./Start Synapse on Phone.command"` from the repository root. The equivalent manual setup is `cd mobile`, `npm ci --ignore-scripts`, `npx expo login` for an iPhone, then `npm start`. Allow local network access for Expo Go if asked. Use a private network that permits devices to reach one another. Keep the development server off the public internet.

**Browser preview** — Open `mobile/dist/Synapse.html` in Chrome on your Mac. To recreate it, run `npm --prefix mobile run preview:offline` at the repository root after installing the mobile dependencies. It runs locally in one file. It uses browser storage and omits the native integrations. Use sample data for both previews. Expo Go, a standalone installation and the browser each use their own storage.

## First minute

Press **+**, leave the type on **Auto**, and paste these lines.

```text
Thought: Keep a travel sketchbook. #travel [[Kyoto itinerary]]
Task: Book train tickets by Friday
Event: Dinner with Jules tomorrow
```

Tap **Review**. Pick a start time for dinner and check all three entries. Saving keeps the original text. If suggestions look wrong, change the type, title or schedule first. Only the original capture draft autosaves. Finish editing with **Save** before quitting.

- **Today** shows up to three active tasks, today’s events and recent ideas. The sun icon opens the daily brief. Tap a task circle to finish it. Find completed tasks under **Library → Task → Done**.
- **Plan** lets you change weeks, check deadlines and create an event for the selected day. Events with overlapping times show a warning in Review. Date and time values follow the phone’s local clock.
- **Library** searches titles, original text, notes, locations, links and tags. Pin, edit or delete from an entry’s detail screen. Linked titles match regardless of capitalization.
- **Settings** changes your name and appearance. You can remove just the sample entries or erase this workspace. Export before deleting the app, resetting data or switching installations. The Markdown export is a readable copy and has no automatic restore feature.

## Optional connections

| Connection | What happens |
| --- | --- |
| Calendar | Choose **Allow calendar access**. Synapse reads events from calendars connected to the phone, including a Google account already added there. Appointments are displayed in memory. To copy a Synapse event, open it and choose **Add to Calendar**, then save or cancel in the system editor. Each save makes a separate copy. Android may return the same result after save and cancel. Check Calendar before trying again. |
| Daily reminder | Choose **Enable daily reminder** to schedule one quiet local alert at 9 AM. Notification permission is requested only here. System notification settings can affect delivery. |
| GPT | Follow the [private gateway guide](../docs/mobile-gateway.md). Enter the HTTPS address and **Synapse access token** on the phone. Keep the OpenAI API key on the server. Turn GPT on separately for each capture. Verify the sharing notice before sending it. A gateway check verifies the connection and token. It does not check the OpenAI key or your balance. |

Keep development builds free of real personal content and production keys. Native entries are stored in the app’s SQLite database. System protections and backups apply. The local database has no additional app-level encryption. The access token uses SecureStore. Calendar permissions and notification access can be revoked in system settings. See [Privacy](../docs/mobile-privacy.md).

## Install a standalone build

An installed build has its own icon and can launch and file captures without Metro or the Mac. GPT still needs a reachable gateway. The iOS and Android application identifiers currently use `com.cfharles.synapse`. Confirm or change those identifiers before linking a project. A JavaScript export alone cannot be installed on a phone.

From `mobile/`, sign into your own Expo account with `npx eas-cli@latest login` and link the intended EAS project with `npx eas-cli@latest init`. The following commands upload build inputs to Expo. Inspect the root and mobile `.easignore` rules before authorizing a build. Keep all credentials and private content outside the upload.

| Target | Build command |
| --- | --- |
| iPhone, internal install | With Apple Developer signing set up, run `npx eas-cli@latest device:create`, register the iPhone, then `npx eas-cli@latest build --platform ios --profile preview`. Open the resulting internal install link on that device. |
| Android, internal APK | `npx eas-cli@latest build --platform android --profile preview` |
| iOS Simulator on a Mac with Xcode | `npx eas-cli@latest build --platform ios --profile simulator` |
| TestFlight candidate | `npx eas-cli@latest build --platform ios --profile production` creates a signed build. Review it before any separate upload to App Store Connect. |

See the [EAS build setup](https://docs.expo.dev/build/setup/) and [device registration instructions](https://docs.expo.dev/build/internal-distribution/). No uploads are part of local testing.

## Reproduce the checks

From the repository root, after `npm --prefix mobile ci --ignore-scripts`, run the following. Chrome is required for the browser checks. Set `BROWSER_CHANNEL` to another available Playwright channel if needed.

```sh
npm test
npm run test:phone
npm run test:preview
npm --prefix mobile run preview:offline
PHONE_OFFLINE=1 node scripts/phone-check.cjs
npm --prefix mobile run bundle
npm --prefix mobile run bundle:android
npm --prefix mobile run test:package
npm --prefix mobile audit
(cd mobile && npx expo-doctor)
```

The [release review prompts](../docs/mobile-review-prompts.md) and [verification record](../docs/mobile-verification.md) cover the remaining device and distribution work.
