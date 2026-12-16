<img src="assets/Moonpool-logo.png" alt="An orca swims below a full moon as two sprites fly up and a third lands on the moon" width="112">

# Moonpool for Orca

Plan a GitHub project on a private Fly Sprite from your Mac. Review the workspace, commit, base and destination before you approve any guest work.

[**Make your first plan**](docs/first-plan.md) · [Full guide](docs/user-guide.md) · [Bot workflow](workflows/moonpool/SKILL.md)

![Moonpool for Orca. Give each bot job its own connection to a Fly Sprite. Sprites leap from the waves beside an orca and land on the moon.](assets/Moonpool-cover.png)

Install from the public repository with `orca plugin install miketaheny/orca-sprites-2@v0.5.0`. Review the trusted worker prompt before accepting. Keep a separate matching checkout for the Mac setup commands.

**Start without spending.** The release ships with no paired bot, approved base, trusted verifier or model credentials. The default planner shows the selected template and stops before source access when proof is missing. Use the [planning-only workflow](docs/planning-only.md) for a non-executable estimate or [link an existing Sprite](docs/user-guide.md#link-an-existing-project). [Headscale OAuth](docs/headscale-device.md) is optional and separate from hosted Tailscale.

1. Open the reviewed checkout and check the trusted worker permissions.
2. Pair one private Orca item with your owner comment. Choose a GitHub.com repository and an audited Sprites 2 checkpoint.
3. In a local workspace choose **Start project onboarding**, ask for a source-only plan and stop there.

The first plan reads GitHub metadata and private item history. It starts no guest. Bot and API usage may still cost money. Later approved operations can incur disk, compute, network and model charges. The operation limit cannot enforce a dollar ceiling.

Moonpool records jobs locally and releases its own Fly exec connection. Other clients, services and traffic may keep the guest awake. There is no idle kill. Tailscale and private HTTPS are optional per project.

## Before you install

Use a trusted Mac with Orca 1.4.310+, Python 3.9+, Git 2.31+, curl, GitHub CLI and Fly CLI 0.5.34+ with Sprites 2. Guest work assumes a trusted Linux Sprite. The worker runs under your account and reads workspace and agent context, local process arguments and private state. Protect the source and controller from untrusted writers. Installation alone grants no bot access.

**0.5.0** · Existing plugin ID `sprites-two` · MIT. [Return to a reviewed project](docs/user-guide.md#return-to-a-reviewed-project). [Upgrade safely](docs/user-guide.md#upgrade-disable-or-roll-back) before replacing an existing installation. See [existing guests](docs/user-guide.md#link-an-existing-project), [registration](docs/user-guide.md#give-one-bot-access), [private networking](docs/user-guide.md#private-previews-with-tailscale), [recovery](docs/user-guide.md#quiet-work-and-recovery) and [support](docs/user-guide.md#troubleshooting).
