# Open Copilot

An open-source desktop copilot for meetings, sales calls and interview practice. It sits in a small always-on-top window, transcribes both sides of a call, and suggests what to say next using the AI provider you choose. You can also ask it to read your screen.

![Open Copilot next to a pricing page](docs/screenshots/00-desktop.png)

## What this is for

Open Copilot is for **meetings, sales calls, note-taking and interview practice**.

It is **not** for cheating on assessments. Don't use it in live job interviews, exams, tests or anywhere outside help isn't allowed. The window is deliberately honest:

- It is always visible. It shows up on screen shares and recordings like any other window, and there is no setting to hide it from screen capture, the taskbar or proctoring software.
- The title bar always says it's an AI assistant.
- The first time you open it, it reminds you to tell people on the call that you're transcribing with an AI assistant. Some places require everyone's consent to record.

Pull requests that add stealth or detection-evasion features won't be accepted. A unit test fails if the code calls `setContentProtection`, hides from the taskbar or dock, or similar.

## Features

- **Live transcript** of your microphone ("You") and the other side ("Them"), with speech detection so silence isn't sent anywhere.
- **One-tap actions** per mode:
  - Meeting: *What should I say?*, *Answer the question*, *Summary + action items*
  - Sales call: *What should I say?*, *Handle objection*, *Recap + next step*
  - Interview practice: *Ask me a question*, *Grade my answer*, *Answer outline*
- **Auto-suggest** when the other side asks a question (optional).
- **Read screen**: sends one screenshot with your question, only when you press it.
- **Ask anything** about the call in the text box.
- **Your own keys and models**: Claude (default, `claude-opus-5-5`), OpenAI, OpenRouter, Ollama or any OpenAI-compatible server. Speech-to-text through OpenAI Whisper, Groq, a local Whisper server or any compatible server.
- **Save transcript** to a Markdown file.
- Keys are stored encrypted with your system keychain (Electron `safeStorage`).

| Practice feedback | Read screen | Settings |
| --- | --- | --- |
| ![](docs/screenshots/02-practice-feedback.png) | ![](docs/screenshots/03-read-screen.png) | ![](docs/screenshots/04-settings.png) |

## Download

Get the Windows installer or the Mac app from the [Releases page](https://github.com/rishimaguluri/open-copilot/releases/latest). The installers aren't code-signed yet, so the first time you open one, Windows SmartScreen asks you to choose "More info" then "Run anyway", and on a Mac you right-click the app and choose Open.

Then open Settings (⚙) and add your keys, as below.

## Run from source

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone <this repo>
cd open-copilot
npm install
npm start
```

Then open Settings (⚙) and fill in:

1. **AI model.** Pick a provider and paste an API key.
   - Claude: get a key at [console.anthropic.com](https://console.anthropic.com). You can also start the app with `ANTHROPIC_API_KEY` set in your environment instead of pasting it.
   - Ollama: run `ollama serve`, pick "Ollama (local)" and type a model name, for example `llama3.2-vision`. No key needed.
2. **Speech to text.** Pick a service and paste its key.
   - For everything on your own machine, run a local Whisper server such as [speaches](https://github.com/speaches-ai/speaches) (faster-whisper with an OpenAI-compatible API) on `http://localhost:8000/v1` and pick "Local Whisper server".
3. **Audio.** Choose your microphone and where "Them" comes from (see below).
4. **Notes for the AI** (optional): agenda, your role, product facts, résumé. They're sent with every request.

### Hearing the other side

- **Windows:** "System audio" captures what your computer plays, so the other side of a Zoom, Meet or Teams call is picked up automatically.
- **macOS:** apps can't capture system audio directly. Install a loopback device such as [BlackHole](https://github.com/ExistentialAudio/BlackHole), send your call audio to it (a Multi-Output Device in Audio MIDI Setup lets you still hear it), and pick BlackHole as "Their audio". macOS will also ask for Microphone and Screen Recording permission the first time.
- **Linux:** pick a PulseAudio/PipeWire monitor source as "Their audio".
- Or choose "None" and use it with your mic only.

### Shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl/Cmd + Shift + Enter | Suggest what to say |
| Ctrl/Cmd + Shift + S | Read screen |
| Enter in the ask box | Send question (Shift + Enter for a new line) |

## What leaves your computer

- Audio clips (only ones with speech) go to the speech-to-text service you picked.
- The transcript, your notes and your question go to the AI provider you picked. A screenshot goes too, but only when you press Read screen.
- Nothing else is sent, there is no telemetry, and nothing goes to the authors of this project. With Ollama and a local Whisper server, nothing leaves your machine.

## Building installers

```bash
npm run dist:mac   # .dmg (run on a Mac)
npm run dist:win   # .exe installer (run on Windows)
```

Publishing a release on GitHub runs `.github/workflows/release.yml`, which builds both and attaches them to the release.

Installers are unsigned, so macOS and Windows will warn the first time you open them.

## Development

```
src/main/        Electron main process: window, IPC, settings, prompts
src/main/providers/  Claude and OpenAI-compatible streaming clients
src/main/stt.js  speech-to-text client
src/preload/     the small API the window is allowed to use
src/renderer/    the UI (plain HTML, CSS and JS)
src/shared/      helpers used by both sides
test/            unit tests and a local mock server
scripts/         screenshot script
```

```bash
npm test                         # unit and provider tests, no keys needed
node test/mock-server.js         # fake Claude, OpenAI and Whisper APIs on PORT (default 8787)
node scripts/screenshots.mjs     # regenerates docs/screenshots (needs a display, e.g. Xvfb)
```

To add a provider, write a `streamReply(cfg, request, onText, signal)` function and register it in `src/main/providers/index.js`.

## Known limitations

- The app has only been run on Linux against the mock server. The Windows and Mac installers build on GitHub, but real Claude and Whisper calls and macOS system audio haven't been tested yet.
- Speaker labels come from which device the audio came from, not from voice recognition. On a single shared device everything is "You".
- Transcription runs in short clips, so text appears a few seconds behind speech.

## License

MIT. See [LICENSE](LICENSE).
