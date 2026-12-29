# Synapse mobile privacy

This description covers the standalone personal version of Synapse. The browser preview and Expo Go are separate testing environments. Before public distribution, the publisher must verify this notice against the signed build, add its identity and privacy contact, and publish the reviewed policy at a working URL.

## Data on the device

Your name, settings, unfinished capture, original text, notes, tags, links, tasks and events stay in the app’s local database. No Synapse account is required. The app does not run an advertising or analytics service. The phone library does not automatically sync to the desktop vault.

Protect your device with a passcode. The database has no separate app password or independent encryption layer. Device backups and their retention depend on the operating system and your settings.

## Services you choose

- **Calendar** reads device appointments for the days you view and to warn about scheduling conflicts. Synapse keeps these results in memory. Saving an event in the system calendar editor creates a separate copy. That calendar account may sync the copy to its provider. On older iPhones the system editor can use Contacts to display names and photos. Synapse does not read your address book.
- **Local network** access may be requested if the private GPT gateway you choose is on your local network. You can leave this connection off and file captures on the device.
- **Daily reminder** schedules a generic 9 AM message on the device. It contains no note or appointment details.
- **GPT** uses a private HTTPS gateway that you configure. Connecting sends your Synapse token to that gateway for verification. The phone stores the token in secure storage. The OpenAI API key stays on the server. Each time you choose to send a capture, the gateway receives the text, mode and time zone. OpenAI processes the text with filing instructions and local date context to suggest entries. Captures can contain personal details. Review them before sending. The app does not attach your library or device calendar. The gateway requests `store: false`. See [OpenAI’s data controls](https://developers.openai.com/api/docs/guides/your-data) for possible retention. Your own network and gateway logging settings also matter.
- **Export Markdown** sends a readable copy of all saved entries, including original text, to the destination you choose. Drafts, connected calendar appointments and credentials are excluded. The destination controls its own copy.

## Your choices

You can skip, disconnect or revoke optional permissions. To remove an entry, open it and confirm deletion. **Settings → Erase data** resets the workspace, removes the stored gateway token and cancels its scheduled reminder. This is a logical reset. Backups, previous exports, events saved to another calendar and already transmitted requests are unaffected.

If a phone is lost, revoke its access to your private network and replace the gateway token. See the [gateway guide](mobile-gateway.md) for revocation steps.
