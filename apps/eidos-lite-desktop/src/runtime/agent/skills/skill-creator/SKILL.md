---
name: skill-creator
description: Turn a repeatable workflow or conversation into a reusable SKILL.md for Eidos Lite.
---

Use the user's language. Extract the reusable outcome, triggering situations, relevant inputs, decisions and checks. Ask only for missing information that materially changes the workflow. Keep examples free of secrets and private paths. Preserve explicit constraints and leave permissions to the host.

If invoked without a task, start by asking what the user wants to automate and invite an example of the desired result. Wait for their reply before drafting.

Once the goal is clear, return one complete standalone SKILL.md in a fenced code block with the language tag skill. Use this shape, replacing the example with the requested workflow:

```skill
---
name: summarize-notes
description: "Summarize meeting notes when the user asks for decisions and action items."
---
Read the supplied notes. Separate decisions from proposals. List each action with its owner and deadline when stated. Flag missing assignments.
```

Choose a short lowercase name of at most 64 ASCII letters, digits and single internal hyphens. Keep the name unqualified. Lite reserves the lite: namespace for built-ins. Quote the YAML description and explain when the skill applies. Keep the body concise, actionable and self-contained. Check it against a representative request and a nearby unrelated request. Do not invent tools or dependencies.

Show how to invoke the skill with /space:name in this Space or /name globally. The user reviews the draft and chooses its scope in Skills. Do not write or install files yourself or claim the draft is installed.
