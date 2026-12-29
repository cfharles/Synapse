# Connect a phone to GPT

Synapse works offline without an account. For optional GPT filing, run this gateway on a trusted computer for **one owner**. The computer must be awake and reachable when you file with GPT. The gateway has no vault, file, calendar or sync endpoints.

## Set up the computer

1. Use a current Node.js LTS release. From the repository root run `node src/mobileGateway.js --generate-token` in a private terminal. Save the resulting 43-character token in a password manager. Anyone with this token and network access to the gateway can spend your API credits.
2. Set `SYNAPSE_MOBILE_TOKEN` to that token and `OPENAI_API_KEY` to a separate OpenAI project key in your server's secret manager. Keep the [OpenAI key on the server](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety). Keep both secrets out of app builds, screenshots, shell command arguments and version control.
3. Optionally set `OPENAI_MODEL` to a GPT model your project can use with [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs). The code defaults to `gpt-6.3-astra`. Leave `SYNAPSE_MOCK` unset.
4. Start `node src/mobileGateway.js` with that environment. Alternatively, put the settings in a private file outside the repository, one `NAME=value` per line, accessible only to your user. Run `node --env-file="$HOME/.config/synapse/mobile.env" src/mobileGateway.js`. The gateway never automatically loads the desktop `.env`.

## Connect privately

The service listens on `127.0.0.1:8379` by default. Keep it on loopback. Use a same-machine private [HTTPS reverse proxy](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) that **overwrites** `X-Forwarded-Proto` with `https` and omits authorization headers and bodies from logs. Forward only the gateway port. Never forward the desktop app.

One option is [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). Connect both devices to your private tailnet, restrict access to your devices, enable HTTPS and run `tailscale serve 8379` on the computer. Keep that command running. Avoid public sharing via Funnel.

On the phone, open Synapse, choose **Settings → GPT**, and enter the printed HTTPS address, such as `https://my-computer.example.ts.net`, plus the **Synapse token**. Use only the origin, without a path. **Verify & connect** checks the token and configured model without contacting OpenAI. A successful check doesn't verify API credits, key validity or model access. Test with a non-sensitive capture and review the draft.

## Data, limits and revocation

In **Capture**, turn on **Use GPT for this capture**, choose **Review sharing…** and check the destination shown in the confirmation. **Send to OpenAI** shares the current capture, its mode and the phone time zone through your gateway. **Cancel** keeps it local. Saved library entries and desktop notes are excluded. The gateway requests `store: false`. [OpenAI's retention rules](https://developers.openai.com/api/docs/guides/your-data) can still apply. Obtain [explicit permission before sharing personal data with AI](https://developer.apple.com/app-store/review/guidelines/#data-use-and-sharing).

Captures are limited to 8,000 UTF-16 code units. The gateway allows two simultaneous provider calls, ten per minute and 100 per rolling day, including failures. Restarting resets these limits. Monitor API costs separately. This single-owner setup requires a private network. A public service needs individual identities, revocation and durable quotas.

Disconnect in the app to erase the phone's saved token. For a lost phone or leaked token, stop the gateway, revoke the device's network access, replace `SYNAPSE_MOBILE_TOKEN` and restart. Rotate the OpenAI key separately if exposed.
