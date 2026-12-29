# Synapse mobile verification

**Decision on 29 December 2026 — ready for personal preview. Hold App Store distribution.** The working tree includes local changes on top of `3cd19af`. These results cover version 1.0.0 of the mobile project as tested locally. Repeat them on the exact signed candidate. No build was uploaded.

Local environment used macOS 15.3.2, Node 26.5.0, npm 11.17.0, Expo 58.1.5, React Native 0.88.2 and Chrome. This Mac had Apple Command Line Tools only. No Xcode, iOS SDK, physical phone, signing identity, live provider request or real calendar was used. Tests used temporary workspaces and synthetic data.

## Completed checks

| Area | Result | Evidence |
| --- | --- | --- |
| Server and desktop | Pass | `npm test` passed 70 tests. Six desktop Chrome walkthrough groups passed, including calendar conflicts, stale undo, persistence, keyboard access and five viewport sizes. |
| Mobile | Pass | Strict TypeScript and 43 Node tests passed with no skips. Tests cover 14 filing and scheduling cases, 8 device adapters, 11 GPT adapter cases and 10 workspace and transport cases. All 14 domain cases also passed separately in Los Angeles, Tokyo, Paris, Lord Howe and Kiritimati. |
| Connection failures | Pass with doubles | Permission denial and revocation, interrupted and repeated actions, notification cancellation, editor save and cancel results, failed sharing and cleanup, invalid credentials, delayed replies after disconnect, malformed data and oversized responses. See [device](../mobile/tests/device.test.ts) and [GPT](../mobile/tests/gpt.test.ts) tests. |
| Private gateway | Pass with simulated upstream | [Local server tests](../test/mobileGateway.test.js) check authorization, input limits, rate limits, privacy and time zones. A loopback check exercised the client, server, simulated model, decode, save and reload. The service is single-owner and has no vault routes. Multi-user isolation is outside this design. |
| Browser | Pass | The [phone walkthrough](../scripts/phone-check.cjs) passed on both the exported web app and the self-contained HTML. Touch-sized 390 × 844 and 320 × 650 views covered setup, skip, sample data, capture, missing time, overlap, completion and reopening, links, search, Unicode, draft recovery, a failed write and retry, edit, pin, delete, export, erasure and corrupt storage. No external HTTP requests were observed. |
| Bundles | Pass | Expo generated Hermes bytecode for iOS and Android plus the web production bundle. The local Expo Go server served both manifests, development bundles, icon, landscape and font with HTTP 200 after retrieving Expo’s public asset schema. The offline CLI attempt alone had warned about manifest assets. Both launcher branches were checked with a simulated login and CLI. |
| Dependencies | Pass at time of check | Lockfile dry run succeeded. Expo Doctor passed 20 of 20 checks. Full npm audit reported zero known vulnerabilities after updating the build tool’s minimatch version. Fingerprint generation succeeded. Recheck advisories and the scoped override on Expo updates. |
| Packaging | Pass locally | [Package checks](../scripts/phone-package-check.cjs) accepted 30 mobile inputs and rejected synthetic desktop and credential paths. The 1024-pixel icon has no alpha channel. Bundle checks found no matching server secrets or private path markers. Expo config inspection showed arbitrary transport loads disabled, event calendar descriptions and no push entitlement. Pattern checks cannot prove the absence of all private data. |

The reusable [review prompts](mobile-review-prompts.md) include source links and acceptance criteria. [Mobile setup and test commands](../mobile/README.md) reproduce the automated checks. The screenshots are browser renders with sample data. They are unsuitable as evidence of native dialogs or store screenshots.

## Security and eligibility follow-up, 29 December 2026

The checks below used the mobile lockfile with SHA-256 `5b76fe909ec3419f2ddac05ef5ecb1673f78319e06a268e5fb3829c81f5290ab`. The desktop and private gateway package declares no third-party runtime dependencies. This was a defensive review with synthetic fixtures. It did not include penetration testing, the operating system, a live gateway deployment, native binary dependencies or a signed Apple archive.

| Evidence | Observed result |
| --- | --- |
| [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) and `npm audit --omit=dev` | Both reported zero known advisories. The full mobile lockfile contains 532 package entries, including platform-specific optional packages. All specify SHA-512 integrity values and public npm registry URLs. The installed tree reported no dependency problems. |
| [OSV batch lookup](https://google.github.io/osv.dev/post-v1-querybatch/) | No advisory matches across 506 distinct npm package name and version pairs. Sent public package names and versions only. These databases can have overlapping coverage. |
| `npm audit signatures --json` | Empty missing and invalid lists for installed packages. A valid registry signature verifies package origin and integrity. It cannot certify code safety. |
| Consent regression tests | A simulated prompt rejects Cancel, dismissal and old confirmation after disconnect and reconnect. Only fresh approval triggers classification. The system prompt identifies the gateway, OpenAI, purpose, filing mode and time zone without putting a token or the capture text inside the prompt. Confirm on a device with VoiceOver and large text. |
| Native configuration | Expo introspection showed arbitrary transport loads disabled and four usage descriptions covering Calendar, older EventKit contact display and a user-selected LAN gateway. Synapse does not query Contacts. Test the iOS 16 calendar authorization flow, iOS 17+ event editor, local network denial and recovery on signed devices. See [EventKit guidance](https://developer.apple.com/documentation/eventkit/accessing-the-event-store) and [Apple TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy). |

### Public submission decision

The offline editor, planner, search, calendar integration and export give the app a plausible case under [Apple 4.2](https://developer.apple.com/app-store/review/guidelines/#minimum-functionality). Apple decides eligibility after reviewing the actual build. The following items are open.

1. **Privacy and support.** Publish the complete policy with the actual publisher and contact, link it within the app and in App Store Connect, and provide a working support URL and in-app contact method. Check [Apple 1.5](https://developer.apple.com/app-store/review/guidelines/#developer-information) and [5.1](https://developer.apple.com/app-store/review/guidelines/#privacy). Reconcile [privacy labels](https://developer.apple.com/app-store/app-privacy-details/) with the deployed proxy and provider. OpenAI's [data controls](https://developers.openai.com/api/docs/guides/your-data) describe default abuse monitoring that can retain content for up to 30 days, subject to exceptions. Do not infer zero retention from `store: false`.
2. **Access for review.** The personal gateway is private, with one credential and in-memory usage limits. Keep it private. For [Apple 2.1](https://developer.apple.com/app-store/review/guidelines/#app-completeness), prepare a separate accessible review service with a revocable test credential and synthetic captures if shipping GPT. Describe the optional user-controlled server in Review Notes. The current credential authenticates to that server. There is no sale or premium entitlement flow. Before monetizing, reassess [Apple 3.1](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase). Never give reviewers a personal gateway token or OpenAI key.
3. **Signed release evidence.** Verify the Apple toolchain and actual SDK at upload time using [Apple's requirements](https://developer.apple.com/support/upcoming-requirements/) and [submission guidance](https://developer.apple.com/app-store/submitting/). Inspect the Xcode privacy report and native dependencies including [Hermes](https://developer.apple.com/support/third-party-SDK-requirements/). Verify the binary signature and privacy manifest requirements, required-reason APIs, SQLite file protection, device backups and Keychain behavior. Device testing and a real staging request with a non-sensitive capture remain outstanding.

## Issues found and retested

- A delayed GPT connection could put a token back after disconnect. Generation checks, cancellation and ordered secure-store writes now discard stale completions. A second reviewer verified that the busy panel guard consumes Android Back during pending work by inspecting the listener order. Test that interaction on hardware.
- GPT excerpts could omit words or tags. Accepted results preserve complete source lines or reject the suggestion and retain the draft. The review also covers fabricated attendees, unknown types and malformed schedules.
- A full-disk simulation failed a save. The form retained edits, storage kept the previous version, and a retry succeeded.
- Calendar reads now avoid the legacy iOS event reader’s timestamp logging. Overnight events keep their original start and duration for matching with local copies. Android’s editor result cannot distinguish save from cancel, so the app asks the user to check Calendar.
- Explicit accessibility labels now identify each connection. In the browser, setup works at 320 pixels and the Review screen keeps the save action reachable. Native VoiceOver and keyboard behavior still require device evidence.

## Remaining release gates

| Matrix | Status | Owner and required next check |
| --- | --- | --- |
| A–B | Passed locally | Engineering should repeat the automated suites on the frozen candidate and keep the logs. |
| C–D | Blocked on signed device build | Device QA should test first install, an upgrade, an interrupted save, force quit and relaunch offline. Deny, grant and revoke Calendar, save and cancel events, verify one 9 AM alert, disconnect, share an export, erase data and reinstall. Check that the old token is unusable. |
| E–F | Blocked on hardware | Device QA should verify VoiceOver, large text, Reduce Motion, contrast, keyboard, notches, screen masking, cold launch and large-library responsiveness on small and large devices. Repeat Android Back during a pending connection, review and reset. |
| G | Blocked on signed archive | Release engineering should confirm identifiers, signing, SDK, entitlements, permission strings, final build inputs, privacy manifests, required reasons, backups and transport settings. Inspect the actual signed archive. |
| H | Blocked on staging | The gateway owner should configure dedicated test credentials and private HTTPS. Test a synthetic capture with real GPT, rejection, timeout, token revocation and budget limits. Check provider and proxy logs. Never share a production token with reviewers. |
| I | Pending publication and review | The publisher should complete and publish the [draft privacy policy](mobile-privacy.md), link the policy in-app, publish support details and supply working reviewer access. Reconcile disclosures, export compliance, age rating, screenshots and review notes against the actual build. Repeat the independent review after TestFlight feedback. |

A passing local result does not guarantee security, delivery of notifications, or App Store approval.
