# LarpersUnited: a software factory

## What this is

LarpersUnited is a **software factory**. You give it two things: a link to a code project on
GitHub (a **repo**, short for repository) and a request written in plain English, such as
"let users filter the item list by name". It then writes the code, writes tests for it, checks
the work, and puts the result on a separate **branch** (a named copy of the code that does not
touch the main version). Finally it opens a **pull request**, a GitHub page where a person can
review the change and decide whether to accept it.

The work is done by AI models (large language models from providers such as Google, NVIDIA,
OpenRouter or Groq, or a model the event organisers supply). Several models play different
roles, like a small team: one writes the spec, one plans, one codes, others review. No Claude
model is used while a run is going. You watch everything from a web page called the
**dashboard**, where you can also answer questions the factory asks you.

> The factory never merges anything into `main` by itself. A person always makes that call.

---

## What you need

| Tool | Why | How to check |
|---|---|---|
| **Node.js 22.12 or newer** (22 is pinned in `.nvmrc`; 24 also works) | Runs the factory | `node --version` |
| **git** (on Windows: Git for Windows, which includes Git Bash) | Copies and saves code | `git --version` |
| **GitHub CLI `gh`**, logged in | Pushes branches and opens pull requests | `gh auth status` (log in with `gh auth login`) |
| **gitleaks** | Scans every change for leaked passwords | `gitleaks version` |
| **semgrep** | Scans every change for unsafe code | `semgrep --version` |
| **An API key** for at least one AI model provider | The models do the work | see "Configuring models" |

gitleaks and semgrep are listed as optional extras in some places, but the factory's safety
checks use them, and the health check (the "doctor", below) reports a failure without them.
Install them like this:

- gitleaks: `winget install Gitleaks.Gitleaks` (Windows), or download it from its GitHub releases page.
- semgrep: `pip install semgrep` (needs Python 3.9 or newer).

**"On PATH"** means your terminal can find the program by name. If `gitleaks version` prints
"not recognized" or "command not found" right after installing, close and reopen the terminal.
If it still fails, add the program's install folder to the PATH environment variable.

---

## Setup, step by step

Open a terminal (on Windows, Git Bash or PowerShell) and run these commands one at a time.

1. **Copy the project to your computer** (the URL is the one shown on the repo's GitHub page):
   ```sh
   git clone <this repo's URL> LarpersUnited
   cd LarpersUnited
   ```
2. **Install the factory's building blocks** (`npm` comes with Node.js):
   ```sh
   npm ci
   ```
3. **Build the factory** (turns the source code into the program you run):
   ```sh
   npm run build
   ```
4. **Install and build the dashboard** (the web page):
   ```sh
   cd dashboard
   npm ci
   npm run build
   cd ..
   ```
5. **Install the browser the factory uses to look at web pages it builds:**
   ```sh
   npx playwright install chromium
   ```
6. **Create your settings file.** Copy `.env.example` to a new file called `.env`:
   ```sh
   cp .env.example .env
   ```
   Open `.env` in a text editor and fill in at least one model key (see the next section).
   `.env` holds your secrets. It is ignored by git and must never be shared or committed.
   The first blocks in the file are for optional services: leave them empty unless told otherwise.
7. **Run the health check** (the "doctor"):
   ```sh
   npm run doctor -- --probe
   ```
   `--probe` also sends one tiny message to every model you have a key for, to prove it answers.

### Reading the doctor's output

Each line is one check, marked **ok**, **warn**, **fail** or **info**. A warn or fail line
comes with a suggested fix, for example `fix: npm run build`. The last lines sum it up:

- `N ok, N warn, 0 fail` and **"Ready for a live run"**: you are good to go.
- Any **fail**: do the suggested fix, then run the doctor again.
- **warn** lines are worth reading but do not stop a run (for example, a model that did not
  answer the probe; the factory will skip it).

The doctor reads the built program, so after any change run `npm run build` first.

---

## Configuring models

The list of models, and which jobs each one does, lives in `models.yaml`. Your keys live in
`.env`. There are two modes, chosen in `.env`.

### Multi-model mode (the default)

```ini
FACTORY_MODEL_MODE=multi
```

The factory uses the whole roster in `models.yaml`. Models are grouped into **pools** (one per
kind of job: thinking, coding, reviewing, and so on). If a model fails, is slow or is out of
quota, the factory moves to the next one in the pool. A reviewer is never from the same model
family as the coder, so work is checked by a "second pair of eyes".

Fill in a key for each provider you have, for example `GEMINI_API_KEY=your-key-here`,
`GROQ_API_KEY=your-key-here`. A provider with no key is simply skipped.

### Single-model mode (new)

Use this when you only have one model, which is likely at a hackathon:

```ini
FACTORY_MODEL_MODE=single
FACTORY_SINGLE_MODEL=<model id>@<provider name>
FACTORY_SINGLE_BASE_URL=https://api.example.com/v1
FACTORY_SINGLE_API_KEY=your-key-here
FACTORY_SINGLE_FORMAT=openai
```

- `FACTORY_SINGLE_MODEL`: the model's name, then `@`, then a short provider name you choose.
- `FACTORY_SINGLE_FORMAT=openai`: the model speaks the common "OpenAI-compatible" format. The
  factory builds everything from these lines; you do not need to edit `models.yaml`.
- `FACTORY_SINGLE_FORMAT=custom`: the model uses its own request format. Describe it in that
  provider's `api` block in `models.yaml` (see `docs/MODELS.md`).
- If `FACTORY_SINGLE_API_KEY` is empty, `ORGANISER_API_KEY` is used.
- Two helper switches default to on in single mode: `FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW=1`
  (the one model may review its own work) and `FACTORY_SINGLE_NO_MARKDOWN=1`.
- In single mode the factory waits and retries the same model when it errors, instead of
  switching models.

**To switch back**, set `FACTORY_MODEL_MODE=multi` (the `FACTORY_SINGLE_*` lines are then
ignored). After any change to `.env`, restart the dashboard (see below) and run
`npm run doctor -- --probe` to confirm the models answer.

### Keys from the organisers

Put an organiser-supplied key in `ORGANISER_API_KEY` (`ORGANISER_API_KEY_2` and `_3` are spare
slots). If their API is not OpenAI-compatible, `docs/MODELS.md` walks you through describing it
in `models.yaml`, with no code changes. Then run `npm run build` and `npm run doctor -- --probe`.

---
