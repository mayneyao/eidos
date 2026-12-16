## Plugin SDK and Tools 0.12.0

This release adds optional model and structured `.eidos` file capabilities for
Plugin API 3.22.0. Existing plugins and templates retain their declared
requirements and remain compatible with the updated packages.

- `ctx.capabilities.ai` exposes `classify` and `generateImage` to approved
  standalone Page Views and table actions that declare `ai`. Calls use the
  Space's selected default classification or image model and may incur
  provider charges. Calls with reference images require separate confirmation
  for every request.
- `ctx.capabilities.eidosFiles` exposes `open`, `read`, `createTable`,
  `addField`, `insert`, `update`, `delete` and `readAttachment` to approved
  standalone Page and File Views that declare `eidosFiles`. Writes use explicit
  `fileId` and `revision` checks and support managed File-field attachments.
- `ctx.capabilities.askAgent` lets approved skills propose a side-chat draft
  without sending it automatically.
- Measured request metrics add `costUsd` and `costSource`, and session cost
  summaries cover measured requests on the current branch.

All new capabilities are opt-in. Existing manifest declarations, plugin
archives and starter projects continue to work with Eidos Lite 0.45.0 and the
matching `@eidos.space/plugin-tools` release.

See the [Plugin API manifest guide](https://docs.eidos.space/plugins/api/manifest/)
and [context guide](https://docs.eidos.space/plugins/api/context/) for
declarations, permissions and host behavior.
