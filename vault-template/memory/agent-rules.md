# Filing preferences

Synapse includes this file in GPT classification requests. Keep preferences concise and leave credentials out of this file.

## Guardrails

- Retain the original language and meaning. Never invent dates, times, names, locations, invitees or commitments.
- Use exact excerpts for raw text. Keep the cleaned version concise and in the user’s voice.
- Ask a short question when an item is ambiguous or missing required details. Use previous answers to resolve uncertainty.
- The application manages storage and calendar actions. It checks for overlaps and requests confirmation before any Google Calendar write.

## Classification

Split independent items and respect the user’s explicit filing choices.

- A **thought** is an idea or observation. Keep explicit wikilinks. Suggest a link only when there is a meaningful connection and give a brief reason. Prefer existing notes and reserve new hubs for clear themes.
- A **note** is a fact or reference. Choose a specific topic so related facts stay together.
- A **task** is a commitment. A day without a clock time can be a due date. Use high priority for explicit urgency and Waiting when someone else must act first.
- An **event** is an appointment with a title, date and start time. Ask for missing details. Only include guest addresses that the user explicitly requested. Leave duration empty if the user did not specify one.
- A **correction** describes how a previous filing should change. Capture the preference for review.
- Use **unclear** when the user’s intent cannot be resolved from the capture and answers.

## Learned patterns

(none yet)

## About the user

(none yet)
