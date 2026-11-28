# Apple signing and notarization (macOS desktop app)

Openkin's desktop app (`agent/crates/rd-agent-desktop`, bundle id `app.openkin.desktop`) is
distributed **outside the Mac App Store** with Apple's **Developer ID** program: signed with a
Developer ID certificate and notarized by Apple, so Gatekeeper opens it without a warning.
The pipeline already exists in `.github/workflows/agent.yml` (job `bundle`, "macOS universal"):
the Tauri bundler signs and notarizes when the secrets below are set, and signs ad hoc when they
are not.

## The certificates we have (received 2026-11-09)

| Certificate | Common name | Valid | SHA-256 fingerprint |
|---|---|---|---|
| Developer ID **Application** (signs the `.app` and the `.dmg`) | `Developer ID Application: ROUNDDIGITAL LLC (38RQQ4W946)` | 2026-11-09 → 2027-12-09 | `C6:32:D2:FF:87:72:5A:58:FE:33:4B:33:9D:E1:6A:E7:EC:55:DE:0B:45:04:39:1E:64:AF:FB:0F:BD:56:85:C7` |
| Developer ID **Installer** (signs a `.pkg`) | `Developer ID Installer: ROUNDDIGITAL LLC (38RQQ4W946)` | 2026-11-09 → 2027-12-09 | `5F:5B:8D:AB:FD:56:36:E3:EB:CA:ED:5E:32:C3:76:37:04:9E:85:92:A8:F8:2E:C7:2A:48:FD:EF:68:CC:57:73` |

Team ID: **38RQQ4W946**. Both are issued by "Developer ID Certification Authority" (G2).
Renew before **2027-12-09** (Apple allows renewal from 30 days before; apps signed and
notarized before expiry keep working).

A `.cer` file is the **public** half only. Signing needs the **private key**, which lives in the
Keychain of the Mac that created the certificate request (CSR). The `.cer` files are not
committed; they are not secrets, but they are not enough to sign anything.

## What CI needs (GitHub → Settings → Secrets and variables → Actions)

| Secret | Value |
|---|---|
| `APPLE_CERTIFICATE` | The Developer ID Application certificate **with its private key**, exported as `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | The password chosen when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: ROUNDDIGITAL LLC (38RQQ4W946)` |
| `APPLE_TEAM_ID` | `38RQQ4W946` |
| `APPLE_ID` | The Apple Account email of a member of the team, for notarization |
| `APPLE_PASSWORD` | An **app-specific password** for that Apple Account (account.apple.com → Sign-In and Security → App-Specific Passwords), not the account password |

### 1. Export the `.p12` (on the Mac that made the CSR)

Keychain Access → **login** keychain → **My Certificates** → expand
"Developer ID Application: ROUNDDIGITAL LLC (38RQQ4W946)" (it must show a private key under it) →
right-click → **Export** → format **Personal Information Exchange (.p12)** → set a strong password.

If the certificate shows no private key, this Mac did not make the CSR: export from the Mac that
did, or revoke and create a new certificate from this Mac (developer.apple.com → Certificates).

### 2. Set the secrets

```bash
base64 -i DeveloperID_Application.p12 | gh secret set APPLE_CERTIFICATE --repo atinsingh/Openkin
gh secret set APPLE_CERTIFICATE_PASSWORD --repo atinsingh/Openkin
gh secret set APPLE_SIGNING_IDENTITY --repo atinsingh/Openkin --body "Developer ID Application: ROUNDDIGITAL LLC (38RQQ4W946)"
gh secret set APPLE_TEAM_ID --repo atinsingh/Openkin --body "38RQQ4W946"
gh secret set APPLE_ID --repo atinsingh/Openkin
gh secret set APPLE_PASSWORD --repo atinsingh/Openkin
```

`gh secret set` without `--body` prompts for the value, so it never lands in shell history.
Delete the local `.p12` after upload, or keep it only in a password manager.

### 3. Build, approve and publish a release

One-time: GitHub → Settings → **Environments** → **New environment** `release` → **Required
reviewers**: add yourself. The publish job waits there for your approval.

1. Push a tag. Beta for testers: `agent-v0.1.0-1` (a numeric pre-release: Windows MSI accepts
   only numbers after the dash). Final: `agent-v0.1.0`.
2. The `bundle` job builds the universal `.app` and `.dmg`, signs them, notarizes and staples
   them, and attaches them (with the Windows installers and the updater files) to a **draft**
   release. On a tag it **fails** unless the app is signed by team `38RQQ4W946`, accepted by
   Gatekeeper as notarized, stapled, and the `.dmg` holds that same app. Windows installers
   must be Authenticode-signed too, unless the repository variable `ALLOW_UNSIGNED_WINDOWS` is
   `true` (a beta without a Windows certificate).
3. Download the draft's `.dmg` and test it on a real Mac (the verify commands below).
4. Approve the `publish` job in the run. It checks the website's and the updater's files are
   there, then publishes the release (a tag with a dash is published as a **pre-release**).
5. The website offers it only when the deploy points to it: set
   `agent_download_base_url = "https://github.com/atinsingh/Openkin/releases/download/agent-v0.1.0"`
   and `agent_version = "0.1.0"` in that environment's Terraform variables. **Until the E2 child app ships,
   set these on staging only**: production's download page then says installers aren't
   published yet, and families are not offered a beta.

(GitHub Actions must have runners available: see the billing note on the PR.)

### 4. Verify a downloaded build

```bash
codesign --verify --deep --strict --verbose=2 /Applications/Openkin.app
spctl --assess --type execute --verbose /Applications/Openkin.app   # "accepted, source=Notarized Developer ID"
xcrun stapler validate /Applications/Openkin.app
```

## The Installer certificate: when it is used

The `.dmg` needs only the Application certificate. The Installer certificate signs a `.pkg`, which
the **removal-protection build** needs (OK-220, FR-7b): a LaunchDaemon and a root-owned app
bundle are installed with the admin's approval through a signed `.pkg`. When OK-220 adds the
`.pkg`, it reads two more secrets:

| Secret | Value |
|---|---|
| `APPLE_INSTALLER_CERTIFICATE` | Developer ID Installer certificate with its private key, `.p12`, base64 |
| `APPLE_INSTALLER_CERTIFICATE_PASSWORD` | Its export password |

## Not covered by these certificates

* **iPhone and iPad (R3)** and the **Mac App Store** need an *Apple Distribution* certificate,
  provisioning profiles, the Family Controls entitlement, and App Store Connect. Developer ID
  cannot publish to the App Store.
* **Windows** needs its own Authenticode signing (`WINDOWS_CERTIFICATE` or Azure Trusted
  Signing, same workflow).
* **Notarization with an API key** instead of an Apple ID: the Tauri bundler also accepts
  `APPLE_API_ISSUER`, `APPLE_API_KEY` and `APPLE_API_KEY_PATH` (an App Store Connect API key).
  Prefer it once a team key exists: it is not tied to one person's account.
