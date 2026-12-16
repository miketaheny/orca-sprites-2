# Your first Moonpool plan

Use a trusted Mac with Orca 1.4.310+, Python 3.9+, Git 2.31+, curl and the GitHub and Fly (0.5.34+) CLIs. Sign in privately. Have an approved, clean Fly Sprites 2 checkpoint ready. Keep billing, Tailscale and login details out of chat.

## 1. Install the reviewed folder

Install the tagged plugin and keep the matching owner tools in a trusted directory. Confirm the tag points to the same commit in both places.

```sh
orca plugin install miketaheny/orca-sprites-2@v0.5.0
git clone --branch v0.5.0 --depth 1 https://github.com/miketaheny/orca-sprites-2.git moonpool
cd moonpool
```

Check the publisher, source folder and permissions in Orca before accepting the build. The plugin runs code with your account permissions. If you have the older Sprites 2 plugin, first follow [the upgrade instructions](user-guide.md#upgrade-disable-or-roll-back).

## 2. Pair one bot

- Ask the bot in Orca to make a private item for Moonpool approvals. Add a comment yourself. Record the item number and the event ID of your own comment, for example `e27`. You can find it in the item activity or by running `orca bot item show N` locally with your item number in place of N.
- In the same folder, start the setup wizard.

```sh
python3 -IB onboarding.py controller
```

- Match the event to your own text and owner account. Check the bot ID, item number, chat and UID. Skip additional bots. Type `list` for optional read-only discovery or enter the exact GitHub.com owner/repo and Fly organization manually. Compare the [audited Linux base](user-guide.md#start-from-a-clean-base) name, immutable ID, current checkpoint and marker with your private records. Leave optional networking off. Type `read`, `pair`, `clean`, `save` and `register` only at the matching prompts after each check. Verify the controller in the bot’s tool list. Give the bot the instructions in `workflows/moonpool/SKILL.md`.

## 3. Request just a plan

In a local Orca workspace, open Moonpool and choose **Start project onboarding**. Check the displayed slot against the focused workspace. If there are several slots include the exact one in your request. In your private item, use the following prompt with your own repository name and an unused Sprite name.

> Plan example/garden for the reserved workspace. Name the Sprite garden-dev. Use the default base and this bot. Source only. Show the plan and stop. Do not create anything or request approval.

**Stop here.** A stock installation returns a blocked selection because no independent template verifier is bundled. No approval or source read follows that result. See [the verification requirements](../TEN-TOOLS.md) and [planning without spend](planning-only.md).

With valid independent proof, expect a plan with a slot, repo, full revision, organization, base ID, checkpoint, destination and bot. Check these against your records and independently verify which Fly account is signed in. Creating a Sprite later requires separate approval and may incur charges. If anything is missing or different, stop before approving it. A plan does not launch a Sprite. Normal bot and API costs may still apply.



## Defaults and overrides

The first reviewed base saved in the controller wizard becomes the default. Add allowed alternatives during setup and request one by name for a particular plan. Saving a policy and registering a bot are separate decisions. Never approve a clean template by name alone.

For optional local preselection before first pairing, store a private 0600 planning-base.json under the same profile as config.json. Supply org, volume, reference and a base object containing name, id, checkpoint and marker. The reference must be cp: followed by the unpadded URL-safe base64 volume, another colon and the checkpoint name. Review all fields against the provider. Remove this suggestion to return to manual first pairing. It never overrides a saved policy.
