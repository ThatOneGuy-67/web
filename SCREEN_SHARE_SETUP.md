# Screen Share in TOG's Web

Screen Share is integrated into the existing TOG's Web Firebase project. It reuses the existing `VITE_SCREEN_MIRROR_FIREBASE_*` configuration and Firebase auth session; it does not need a second Firebase project or another Realtime Database.

## Where to open it

- Open **Tools** in the hub sidebar, then select **Screen Share**.
- Or open `/screenshare` directly.
- The feature contains PC/iPhone capture, invite-code and invite-link joining, public lives (opt-in), room chat with a profanity mask, a custom video player, 720p/24–30 FPS capture targets, and a 30-person room limit including the host.

## Firebase data isolation

The feature uses new paths so it does not collide with Web Chat's existing `chats`, `roomsMeta`, `admin`, `online`, or `chatProfiles` data:

- `screenShareRooms/{roomCode}` — room, claimed seats, participants and Screen Share chat.
- `screenShareSignals/{roomCode}` — WebRTC offers, answers and ICE candidates.
- `screenSharePublicRooms/{roomCode}` — opt-in public directory entries.

## Add the Realtime Database rules

The repository's existing Firebase rules are managed in Firebase Console and are not stored in this repository. Do **not** replace the current rules with this fragment. Merge the three top-level keys from `screen-share-database-rules.fragment.json` into the existing root `rules` object, preserving all current Web Chat rules, then click **Publish**.

For example, if the current rules have a shape like:

```json
{
  "rules": {
    "chats": { "...": "keep the existing chat rules" },
    "roomsMeta": { "...": "keep the existing room metadata rules" }
  }
}
```

add `screenShareRooms`, `screenShareSignals` and `screenSharePublicRooms` as sibling keys inside `rules`. Keep existing root-level `.read` and `.write` settings exactly as they are.

The rules fragment:
- requires Firebase authentication for room membership, signaling, public lives and chat;
- lets each viewer atomically claim one of 29 viewer seats, while the host occupies seat 00;
- checks the seat claim when a participant record is created, so the room cannot exceed 30 connected participants by racing two join requests;
- restricts signaling and room chat to the appropriate room participants;
- permits public listings to be created/updated/deleted only by the stream host.

The seats are claimed with Realtime Database transactions. No `numChildren()` rules expression is used.

## Host and viewer steps

1. Open Screen Share. On a restrictive network such as school Wi-Fi, enable **Prefer TURN relay** before you start or join (the option is available after TURN has been configured).
2. Tap **Start sharing**.
3. Select your screen or app and approve the browser prompt.
4. Copy the invite link or code, or optionally check **Show my stream in Public Lives** before starting.
5. Viewers open the link or enter the code and select **Join room**. They can also choose a live from Public Lives.
6. Chat is shown beside the stream. Stop sharing to close the room.

## Important behavior

- Public Lives is private by default. A host must opt in for a room to appear in the directory.
- Chat profanity masking is a basic client-side filter, not full moderation; keep your existing moderation tools and database rules in place.
- Screen capture uses a 720p / 24–30 FPS target where the browser allows it. A viewer still gets a separate WebRTC connection, so the host's upload bandwidth can become the bottleneck with many viewers.
- This is browser-to-browser sharing, not an AirPlay receiver. iPhone system audio is not captured by the browser screen-capture path.
- Each viewer still receives a separate host-to-viewer WebRTC stream. The sender now adapts bitrate, frame rate and resolution to measured network conditions, but the host upload remains the limit when many people watch at once.
- Direct ICE/STUN is tried by default. For school or restrictive Wi-Fi, configure the Metered TURN relay below. TURN improves the chance of connecting through firewalls; it cannot make a slow school internet connection fast, and relaying may add some latency.

## Enable TURN relay for restrictive networks

The app can fetch TURN ICE servers at connection time from Metered. Metered currently documents a free Open Relay allowance of 20 GB of relayed traffic per month and support for TURN over UDP, TCP and TLS on ports 80/443. TURN is most useful when school Wi-Fi blocks direct peer-to-peer media or UDP. It does not guarantee lower ping; its primary benefit is providing a media route through restrictive networks.

1. Create a free Metered account at https://dashboard.metered.ca/.
2. Open TURN Server & SFU → Credentials and create a TURN credential.
3. On that credential, choose Get credential → Show API Key.
4. Copy your Metered app domain from Developers (for example, yourappname.metered.live) and the API key for that one credential.
5. In GitHub, open Settings → Secrets and variables → Actions and add these as **repository secrets** (recommended) or repository variables:
   - VITE_SCREEN_MIRROR_TURN_DOMAIN = your Metered app domain, without a path.
   - VITE_SCREEN_MIRROR_TURN_API_KEY = the per-credential API key.
6. Redeploy from Actions → Deploy Vite site to GitHub Pages → Run workflow, or push a new commit.

Metered documents the per-credential API key as safe for browser-side use because it only accesses that single TURN credential. Do not put a Metered account-wide Secret key in a VITE_ variable. If the TURN API cannot be reached, Screen Share falls back to direct STUN and logs a warning in the browser console.

To verify the credential, use https://www.metered.ca/turn-server-testing and test it on the same school network that was causing problems.


Screen Share uses its own Firebase project, separate from Web Chat. Add these GitHub Actions repository variables: `VITE_SCREEN_MIRROR_FIREBASE_API_KEY`, `VITE_SCREEN_MIRROR_FIREBASE_AUTH_DOMAIN`, `VITE_SCREEN_MIRROR_FIREBASE_DATABASE_URL`, `VITE_SCREEN_MIRROR_FIREBASE_PROJECT_ID`, and `VITE_SCREEN_MIRROR_FIREBASE_APP_ID`. The Pages workflow passes these values into the production build.
