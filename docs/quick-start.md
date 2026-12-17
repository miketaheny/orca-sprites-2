# Moonpool

**Create or fork a Fly Sprite in Orca.**

Use Moonpool 0.6.0 with a Fly account that can create Sprites in the selected organization. Make sure your local Fly CLI is signed in and supports `fly sprites`. Confirm the organization and the cost before creating anything. Use [local Orca](../README.md) on macOS or Linux. Sprite names take 3–55 lowercase letters, digits or internal hyphens. The names here are examples.

## Create a new Sprite

1. Open Moonpool and choose **Create a Sprite**.
2. Enter your **Fly organization** slug. For example, use `example` if that is your organization.
3. Leave **Image (optional)** blank to use the Fly default, or supply an image Fly can pull without extra credentials. Use an explicit tag other than `latest` or a SHA-256 digest.
4. Enter a unique **New Sprite name**, such as `tide-lab`.
5. Review the name and organization. Choose **Create Sprite** once and wait for the result.

## Fork an existing Sprite

1. Choose **Fork an existing Sprite**. Enter the **Fly organization** slug and **Source Sprite** name. Use a source Fly supports for forks in that same organization.
2. Review the contents of the source. A fork can carry over files, services and settings, including saved credentials and device identities.
3. Choose **Existing checkpoint** and enter the **Checkpoint ID** to reuse a saved point. Choose **Current state** to add a new checkpoint to the source first. That checkpoint can remain even if the fork fails.
4. Enter a unique **New Sprite name**. Review the details. For a saved checkpoint click **Fork Sprite**. For **Current state** click **Checkpoint and fork**. Submit once and wait for the result.

## After either choice

Moonpool checks the identity of the new Sprite and verifies its Fly auto-idle setting. If needed, it enables auto-idle on the new Sprite. You choose how to connect and set up your tools separately.

If the result is uncertain, check the exact organization, destination name and ID in Fly. Check the source checkpoints, fork lineage and child auto-idle setting. Avoid creating a duplicate. Resolve any pending operation before retrying and check [local reservations](../README.md#uncertain-outcomes). Closing a panel cannot undo a request Fly already accepted.

## Let it sleep

Finish active work first. A quiet agent may still be running or waiting for input. When jobs and traffic are done, close your own unused forwards and disconnect open SSH sessions. An external Orca SSH connection can keep the Sprite awake. Turning off reconnect on launch leaves the current session open. Explicitly disconnect it when safe. Fly controls when an idle Sprite suspends.

## Further reading

See [Fly Sprites](https://fly.io/sprites/) for checkpoints and [Orca SSH settings](https://orca.dev/docs/ssh) for optional remote access. Use the editor, network and agent of your choice.
