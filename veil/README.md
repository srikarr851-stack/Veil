# Veil

<p align="center">
  <img src="docs/logo.svg" width="180" alt="Veil logo — an obsidian liquid droplet with an ice-to-violet hairline stroke and a surface-tension wave, drawn entirely in code"/>
</p>

**Veil** (`com.veil.vault`) is a stealth Android privacy vault with no decoy dialer and no fake UI. Tapping the icon drops you straight onto an ultra-light, barely-visible fluid gesture layer over a near-black canvas. Draw your saved secret pattern — *anywhere* on the screen, at *any* size — and the Veil Manager opens.

- Package ID: `com.veil.vault`
- Stack: Vite + vanilla JS UI, Capacitor 9, native Kotlin (`VeilPlugin`, `AdminReceiver`)
- Fonts: Space Grotesk (variable) + IBM Plex Mono, bundled locally in `public/fonts/`
- Permissions: `QUERY_ALL_PACKAGES`, `VIBRATE`, `USE_BIOMETRIC` — **no INTERNET permission, no analytics, no accessibility service**

---

## Screens

| Screen | Purpose |
| --- | --- |
| Fluid lock layer (default launch) | Zero buttons, grids, dots, labels or hints. A faint liquid ripple trail follows your finger; the correct stroke silently dissolves the layer into the vault. |
| First-time pattern setup | One minimal onboarding pass: record → confirm → permanent stealth mode. |
| Veil Manager | Hidden apps grid + sealed notes, private links, images (pin, search, quick-add, swipe-to-delete with undo). |
| App picker | Browse installed apps, tap to veil. |
| Settings | Re-record pattern (biometric-gated), match tolerance, trail opacity, effect intensity, haptics, panic shake, reduced motion, wipe. |

## How the unlock works

1. **Capture** — the lock canvas records pointer samples as one stroke.
2. **Normalize** — the stroke is resampled to 48 equidistant points (`$1`-style), scaled to a canonical box and translated to its own centroid ⇒ position- and scale-independent.
3. **Match** — a weighted blend of three signals, all pure math in `src/pattern.js`:
   - *path geometry*: golden-section-search rotated `$1` matching (±20° window),
   - *directional flow*: per-segment chord cosine similarity,
   - *radial silhouette*: distance-from-centroid Pearson correlation, which separates convex loops (circle vs square) that chord matching alone confuses.
4. **Decide** — score vs. `1 − tolerance` (default tolerance 0.36 ⇒ pass ≥ 0.64). Measured margins: same shape 0.92–0.999; different shapes ≤ 0.59.

Matched strokes drawn in either direction unlock (like standard pattern locks). The template is stored **encrypted on-device** (AES-256-GCM via WebCrypto, key material never leaves the sandbox) — never plaintext.

## Android reality check (read this)

Veil never fakes OS-level hiding. What Android actually allows:

- **Veil Work Profile (self-provisioned in-app — no PC, no root)** — Veil fires Android's native `ACTION_PROVISION_MANAGED_PROFILE` wizard with its own `AdminReceiver` as profile owner. Once set up (only when no work profile already exists), open Veil inside the work section of your launcher: apps you add there are **cloned into the profile and truly hidden** from the work launcher and work Settings via `DevicePolicyManager.setApplicationHidden`, and restored just as cleanly. Honest limits: Android does not let a profile owner hide apps in the *personal* user, so personal copies stay visible until you uninstall them; the vault profile runs its own independent pattern setup and encrypted storage.
- **Device Owner (via ADB, strongest)** — real launcher, app-list *and* Settings hiding in the primary user:
  ```
  adb shell dpm set-device-owner com.veil.vault/.AdminReceiver
  ```
  (run before adding a Google account to the device).
- **Root (best effort)** — `pm hide` / `pm unhide` via `su`; reported honestly as method `root`.
- **Unprivileged install** — Veil shows a clear in-app badge: *“Active Mode: Vault Shortcut Only”* with the exact ADB command. Apps get a Veil-only launch pad; nothing is hidden from Settings.
- **No app can block** Home/Recents/Force-Stop — the OS always permits force-closing via Recents or Settings, and Veil makes no claim otherwise.

### Why no custom-launcher mode

A HOME-category launcher that filters veiled apps would replace the user's home screen and only filter *Veil's own drawer* — Settings would still list every app, which crosses the line into faked hiding that this project explicitly forbids. The Work Profile path delivers real invisibility instead, so launcher mode stays out of scope.

## Build

```
npm install
npm run build          # Vite → dist/
npx cap sync android
cd android && ./gradlew assembleDebug
```

CI (`.github/workflows/build-apk.yml`) builds on push to `main` / `arena/**` and uploads the `app-debug` APK artifact. Requires Node ≥ 24 and Java 21 (Capacitor 9 pins both).

## Native architecture (`android/app/src/main/java/com/veil/vault/`)

- `MainActivity.kt` — registers the plugin; consumes the Back press while locked so the lock layer can’t be casually bypassed (Recents/force-stop remain OS-permitted, as documented).
- `VeilPlugin.kt` — the only JS⇄native bridge:
  - distinct haptic compositions (unlock snap, silent fail, menu pop, restore, panic, tick) via `VibrationEffect.createWaveform`;
  - hardware-accelerometer panic shake;
  - Device Owner / Profile Owner hide & restore (with `installExistingPackage` clone-into-profile path), root best-effort, honest `getMode` reporting;
  - in-app **work-profile self-provisioning** (`provisionWorkProfile` → `ACTION_PROVISION_MANAGED_PROFILE` with `EXTRA_PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME`, gated by `isProvisioningAllowed`, result surfaced via `@ActivityCallback`);
  - cross-profile routing (`openVaultProfile` over the `FLAG_PARENT_CAN_ACCESS_MANAGED_PROFILE` filter) into the vault profile instance;
  - app launching / uninstall / App Info intents, icon extraction to data-URLs;
  - `BiometricPrompt` gates for pattern re-record, reset and vault wipe;
  - instant re-lock signaling on pause/resume;
  - `FileProvider`-based sharing of vault images.
- `AdminReceiver.kt` — device admin receiver targeted by `dpm set-device-owner` *and* by self-provisioning: `onProfileProvisioningComplete` names the profile "Veil Vault", installs the cross-profile intent filter, and opens Veil inside the new profile. Requests no legacy policies.

## Design

Stealth “obsidian liquid” dark mode: `#09090B` canvas, `#141418` surfaces, `#26262E` hairlines, `#F2F2F5` text, accents ice `#5CF2FF`, violet `#A78BFA`, rose `#FF4D7D`. Spring physics on every transition, custom thin scrollbars, all art and icons drawn in code (`res/drawable/ic_veil_mark.xml`, `ic_veil_foreground.xml`, `docs/logo.svg`).
