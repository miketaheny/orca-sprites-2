# Moonpool

**Create or fork a Fly Sprite in Orca.**

Use the Create and Fork preview of Moonpool with a Fly account that can create Sprites in the selected organization. Make sure your local Fly CLI is signed in and supports `fly sprites`. Confirm the organization and the cost before creating anything. Use [local Orca](../README.md) on macOS or Linux. Sprite names take 3–55 lowercase letters, digits or internal hyphens. The names here are examples.

## Create a Sprite

1. Open Moonpool and choose **Create a Sprite**.
2. Enter your **Fly organization** slug. For example, use `example` if that is your organization.
3. Keep **Image (optional)** blank for the Fly default. For a custom image, use an explicit tag other than `latest` or a SHA-256 digest. Fly must be able to pull it without extra credentials.
4. Enter a unique **New Sprite name**, such as `tide-lab`.
5. Review the name and organization. Choose **Create Sprite** once and wait for the result.

## Fork an existing Sprite

1. Choose **Fork an existing Sprite**. Enter the **Fly organization** slug and **Source Sprite** name. Use a source Fly supports for forks in that same organization.
2. Review the contents of the source. A fork can carry over files, services and settings, including saved credentials and device identities.
3. Choose **Existing checkpoint** and enter **Checkpoint ID** to reuse a saved point, or **Current state** to add a new checkpoint to the source first. That checkpoint can remain even if the fork fails.
4. Enter an unused **New Sprite name** different from the source. Review both names and the organization. Choose **Fork Sprite** once for an existing checkpoint or **Checkpoint and fork** once for current state.

## After either choice

Wait for **Working…** to finish. Moonpool checks the identity of the new Sprite and verifies its Fly auto-idle setting. If needed, it enables auto-idle on the new Sprite. You choose how to connect and set up your tools separately.

If the result is uncertain, pause. Closing the panel cannot undo an accepted request.

1. In Fly, check the exact organization, destination name and Sprite ID. For a fork, check the source checkpoints and which checkpoint the child came from.
2. If the new Sprite exists, check its auto-idle setting. Avoid creating a duplicate. If only a new checkpoint exists, consider reusing its ID.
3. Resolve any pending operation before retrying. See [local reservations](../README.md#uncertain-outcomes) if the destination stays locked.

## Let it sleep

Finish active work first. A quiet agent may still be running or waiting for input. When jobs and traffic are done, close your own unused forwards and disconnect open SSH sessions. An external Orca SSH connection can keep the Sprite awake. Turning off reconnect on launch leaves it open. Explicitly disconnect it when safe. Moonpool never disconnects it for you. Fly controls when an idle Sprite suspends.
