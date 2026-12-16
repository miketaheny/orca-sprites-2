---
name: moonpool
description: Plan approved GitHub projects and run single owner-approved Sprite jobs through the paired private Orca item.
---

Stay in the dedicated private bot item. Never act for a third party. Use only the selected Moonpool server. Never change grants, create a replacement decision on failure or use SSH, another worker or local implementation as a fallback.

1. For a new project use the controller's moonpool_slots and confirm the intended workspace slot. Ask for missing repository, destination or bot choices. Call moonpool_plan with the exact approved owner/repo, slot and destination. Omit optional fields to use defaults. Choose source unless the owner requests install, vite or vite-hooks. Never infer permission for hooks or a different base. For preview-only requests show the returned plan and stop.
2. For a single job use the selected project's moonpool_request_job with mode and exact nonsecret task. Use an empty task for check, read-only review or workspace-write build. Only use legacy moonpool_submit if the owner deliberately supplied an existing local ticket.
3. To seek consent, use the returned item number and send the exact returned context on stdin to the following command from that item's bot chat. Replace N with the item number. Use no other options or surrounding text. Never put a task in command arguments. Do not post elsewhere or replace another pending question.

```sh
orca bot item set N --status needs-you --comment-file - --ask 'Approve only this Moonpool action and its stated costs?' --option 'Decline' --option 'Approve once'
```

4. End the turn and wait for the actual owner answer. On decline stop. Only on a positive answer use moonpool_apply on the same server with the original decision and, for jobs only, the unchanged task. The server independently reads the paired item. Never supply an assertion of approval.
5. Report the job or decision ID immediately in the private item. Use moonpool_progress with decision or moonpool_status with job. When a project step succeeds, use moonpool_apply with that same decision for the next step until registered. Do not poll in a loop. If the turn ends, leave the decision ID and next step. Use moonpool_renew only for expired partially successful projects with a new owner decision.
6. Stop on failed, unknown, missing or conflicting results. Never relaunch an uncertain job. Only after separate paid recovery approval use moonpool_recover for an eligible unknown job. Keep reports, access links, device state and credentials private. Report process state, unverified claim, other open work and client warnings. Never infer passing tests, reachability or suspension from process exit.
