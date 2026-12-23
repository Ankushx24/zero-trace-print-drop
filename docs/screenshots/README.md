# Screenshot Capture Guide

Capture these **3 screenshots** manually into `docs/screenshots/` before showcasing the repository or pinning it on your portfolio. Use sample/dummy documents only — **never capture real government IDs, phone numbers, or personal details**.

## Recommended Screenshots

### 1. `pairing-qr.png` — Room Pairing & QR Code
- **Setup**: Open the app on `http://localhost:5173` (or `http://localhost:8080` / deployed HTTPS URL) at a clean desktop viewport (`~1280×800`).
- **Action**: Stay on the **Receive (Shop PC)** tab and click **Create Room**.
- **What to show**:
  - Header status pills (`Signaling: Waiting for Peer`, `P2P Idle`)
  - 6-character room code, shareable join URL, expiry countdown, and rendered QR code
- **Capture**: Save as `docs/screenshots/pairing-qr.png`.

### 2. `transfer-verified.png` — Direct P2P Transfer & SHA-256 Verification
- **Setup**: Open two browser tabs side-by-side (Tab 1: **Receive (Shop PC)**, Tab 2: **Send (Phone)**). Pair them using the room code/QR link until both show **P2P Ready** with a candidate badge (`Same LAN`, `STUN Direct`, or `TURN Relay`).
- **Action**: Send a sample image or PDF from Tab 2 to Tab 1. Wait until the receiver shows **Verified** and the sender shows **SHA-256 Verified**.
- **What to show**:
  - `P2P Ready` badge with candidate type (`host` / `srflx` / `relay`)
  - Completed transfer list showing truncated SHA-256 fingerprint, **Verified** pill, **Preview**, **Print-Only**, and **Wipe from Memory** buttons
- **Capture**: Save the Receive tab (or clean side-by-side crop) as `docs/screenshots/transfer-verified.png`.

### 3. `a4-id-composer.png` — A4 ID-Card Sheet Composer
- **Setup**: On the **Receive (Shop PC)** tab, click **ID Card Sheet (A4)** (you can use dummy front/back card PNGs via received files or the built-in RAM-only local test picker).
- **Action**: Enable a sample **Purpose Watermark** (e.g., `For verification only — DD/MM/YYYY`), toggle **Grayscale / B&W** if desired, and keep dashed cut guides visible.
- **What to show**:
  - Physical ID-1 (`85.6 × 53.98 mm`) Front & Back cards centered on the A4 preview sheet with cut guides, controls, and **Print / Auto-Wipe** action
- **Capture**: Save as `docs/screenshots/a4-id-composer.png`.

## Ready-to-Uncomment README Snippet

Once all three PNGs exist in `docs/screenshots/`, paste this section into `README.md` (do not uncomment before adding the files):

```markdown
## Screenshots

| Room Pairing & QR | Verified P2P Transfer | A4 ID-Card Composer |
| --- | --- | --- |
| ![Room pairing QR screen](docs/screenshots/pairing-qr.png) | ![Verified P2P transfer](docs/screenshots/transfer-verified.png) | ![A4 ID-card sheet composer](docs/screenshots/a4-id-composer.png) |
```
