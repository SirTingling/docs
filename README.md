<p align="center">
  <img src="logo/favicon.svg" height="80" alt="Takumo" />
</p>

<h1 align="center">Takumo Docs</h1>

<p align="center">
  <strong>Your secrets stay on your machine.</strong>
</p>

<p align="center">
  <a href="https://docs.takumo.io">docs.takumo.io</a> |  <a href="https://cloud.takumo.io/dashboard">Dashboard</a> |  <a href="https://takumo.io">takumo.io</a>
</p>

---

This repo powers [docs.takumo.io](https://docs.takumo.io), built on [Mintlify](https://mintlify.com) (maple theme).

## What Takumo does

You paste code into an AI tool. That code has your database password, your API keys, your production credentials. Now the AI has them too.

Takumo fixes this. Detected secrets are replaced with tokens before the request reaches the AI provider. When the AI responds, tokens are swapped back.

**Aegis Shield**: Outbound protection. Scans your code, finds secrets, replaces detected secrets with tokens. Sends the tokenized code to AI. Restores real values in the response.

**Sentinel**: Inbound validation. Scans AI-generated code for injection patterns, detected secrets, license notices and deprecated patterns.

## Documentation sections

| Section | Pages | What you'll find |
|---------|-------|------------------|
| [Documentation](https://docs.takumo.io/introduction) | 22 | Introduction, quickstart, concepts, patterns, reference |
| [Studio](https://docs.takumo.io/studio/overview) | 13 | The VS Code extension and its daemon |
| [Dashboard](https://docs.takumo.io/dashboard/overview) | 29 | Policies, rules, members, audit log, billing, settings |
| [Integrations](https://docs.takumo.io/integrations/overview) | 21 | Source control, messaging, issue trackers, streaming destinations |
| [Deployment](https://docs.takumo.io/deployment/overview) | 11 | SaaS setup, on-prem Kubernetes, configuration, monitoring |
| [CLI](https://docs.takumo.io/cli/overview) | 4 | The `scan`, `tokenize` and `shield` commands |
| [AI Tools](https://docs.takumo.io/ai-tools/overview) | 7 | Cursor, Copilot, Continue, Windsurf, Claude Code |
| [API](https://docs.takumo.io/api/overview) | 24 | Authentication, scan, policies, rules, webhooks, errors, rate limits |

131 pages across 8 navigation tabs.

## Local preview

Requires Node LTS (22 or earlier):

```bash
npx mintlify dev
```

## Project structure

```
docs/
├── docs.json                  # Mintlify config (nav, theme, fonts, colors)
├── logo/                      # Wordmark SVGs (light + dark) and favicon
├── introduction.mdx           # Landing page
├── quickstart.mdx
├── installation.mdx
├── authentication.mdx
├── first-request.mdx
├── changelog.mdx
├── concepts/                  # How it works, Aegis Shield, Sentinel, security, policies
├── patterns/                  # Supported secret patterns
├── reference/                 # Plan comparison, error codes, FAQ, troubleshooting
├── dashboard/                 # Dashboard guide (8 pages)
├── deployment/                # SaaS, on-prem, configuration, monitoring
├── cli/                       # CLI command reference
├── ai-tools/                  # AI tool integrations (7 pages)
└── api/                       # API reference (8 pages)
```

## Tech

- **Platform:** [Mintlify](https://mintlify.com) (maple theme)
- **Font:** Geist Sans
- **Brand color:** `#6366F1` (indigo)
- **Dark mode:** Default, with light mode available

---

<p align="center">
  <sub>Copyright &copy; 2026 Takumo. All rights reserved.</sub>
</p>
